import type { Diagnostic } from './log'
import type { FileRef, Group, Intent, Packet, Provider, Result, Settings, Thread, Turn } from './model'
export type SendCommand = { type: 'deliver'; provider: Provider; expected?: Thread; payload: Packet }
export type Notification = { type: 'notice'; id: string; target: Provider; result: Result }
export type Request =
  | { type: 'context'; thread?: Thread }
  | { type: 'stage'; id: string; sha: string; offset: number; bytes: string }
  | { type: 'read'; id: string; sha: string; offset: number }
  | { type: 'submit'; intent: Intent }
  | { type: 'observed'; thread: Thread; turn: Turn; source: 'page' | 'network' }
  | { type: 'settings'; settings: Settings }
  | { type: 'pair'; key: string }
  | { type: 'switch'; thread: Thread; target: Provider; submitId?: string }
  | { type: 'diagnostic'; entry: Diagnostic }
  | { type: 'status' | 'flush' | 'logs' | 'clearLogs' }
export type Status = {
  settings: Settings
  logCount?: number
  paired: boolean
  pending: number
  failure?: string
  group?: Group
  results?: Partial<Record<Provider, Result>>
}
export async function ask<T = void>(r: Request): Promise<T> {
  const reply = await chrome.runtime.sendMessage(r)
  if (!reply?.ok) throw Error(reply?.error || '请刷新网页后重试')
  return reply.value
}
export const sendChunk = (id: string, file: FileRef, offset: number, bytes: string) =>
  ask({ type: 'stage', id, sha: file.sha, offset, bytes })
