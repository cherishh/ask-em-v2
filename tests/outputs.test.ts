import { expect, it } from 'vitest'
import { claudeHistory, deepseekHistory, downloads } from '../src/providers/outputs'
import { gptHistory } from '../src/providers/history'
const chat = (steps: unknown[]) => ({
  uuid: 't',
  chat_messages: [
    { uuid: 'user', sender: 'human', text: 'build' },
    {
      uuid: 'reply',
      parent_message_uuid: 'user',
      sender: 'assistant',
      content: [{ type: 'thinking', text: 'private' }, { type: 'text', text: 'done' }, ...steps],
    },
  ],
})
function pair(name: string, input: object, fail = false) {
  return [
    { type: 'tool_use', name, id: name, input },
    { type: 'tool_result', tool_use_id: name, is_error: fail },
  ]
}
it('extracts only confirmed Claude publications, including literal edits', () => {
  const write = pair('Write', { file_path: 'demo/index.html', content: 'Hello blue!' })
  const edit = pair('Edit', { file_path: 'demo/index.html', old_string: 'blue', new_string: '$& gold' })
  const publish = pair('mcp__claude-artifacts__publish_files', { files: [{ path: 'demo/index.html' }] })
  const data = chat([...write, ...edit, ...publish])
  expect(claudeHistory(data, 't')).toEqual([
    {
      key: 'user',
      question: 'build',
      answer: 'done',
      artifacts: [{ name: 'index.html', content: 'Hello $& gold!' }],
    },
  ])
  expect(claudeHistory(data, 'other')).toEqual([])
  const ambiguous = pair('Edit', { file_path: 'demo/index.html', old_string: 'l', new_string: 'a' })
  expect(claudeHistory(chat([...write, ...ambiguous, ...publish]), 't')[0]?.artifacts).toEqual([])
  const html = '<html>example</html>'
  for (const fail of [true, false]) {
    const direct = pair('mcp__claude-artifacts__publish_version', { content: html }, fail)
    expect(claudeHistory(chat(direct), 't')[0]?.artifacts).toEqual(
      fail ? [] : [{ name: 'index.html', content: html }],
    )
  }
})
it('keeps DeepSeek response fragments only for the right chat and finished parent pair', () => {
  const user = { role: 'USER', message_id: 1, fragments: [{ type: 'REQUEST', content: 'hello' }] }
  const answer = {
    role: 'ASSISTANT',
    message_id: 2,
    parent_id: 1,
    status: 'FINISHED',
    fragments: [
      { type: 'THINK', content: 'private' },
      { type: 'RESPONSE', content: '**OK**' },
      { type: 'RESPONSE', content: '!' },
    ],
  }
  const data = { data: { biz_data: { chat_session: { id: 't' }, chat_messages: [user, answer] } } }
  expect(deepseekHistory(data, 't')).toEqual([{ key: '2', question: 'hello', answer: '**OK**!' }])
  expect(deepseekHistory(data, 'wrong')).toEqual([])
  answer.status = 'STREAMING'
  expect(deepseekHistory(data, 't')).toEqual([])
})
it('preserves ChatGPT file references without unrelated metadata and bounds Manus files', () => {
  const raw = {
    conversation_id: 't',
    messages: [
      { id: 'u', author: { role: 'user' }, content: { parts: ['make a file'] } },
      {
        author: { role: 'assistant' },
        content: { content_type: 'text', parts: ['file'] },
        metadata: {
          content_references: [{ type: 'file', name: 'a.csv', id: 'file_abc', start_idx: 0, url: 'private' }],
        },
      },
    ],
  }
  expect(gptHistory(raw, 't')[0]?.files).toEqual([{ id: 'file_abc', name: 'a.csv', offset: 0 }])
  const f = {
    filename: 'a.csv',
    contentLength: 24,
    url: 'https://private-test.manuscdn.com/session-id/data.csv',
  }
  const files = {
    data: { files: [{ raw: [f, { ...f, contentLength: 40_000_000 }, { ...f, filename: '../unsafe' }] }] },
  }
  expect(downloads(files, 'session-id')).toHaveLength(1)
  expect(downloads(files, 'wrong')).toHaveLength(0)
})
