import { providers, type Provider, type Outcome } from './model'
import { slots, type Slot } from './placement'

export const logLimit = 1000
const events = [
  'installed',
  'startup',
  'settings',
  'layout',
  'pair',
  'switch_tab',
  'submit_intent',
  'source_confirmed',
  'source_failed',
  'dispatch',
  'target_connected',
  'editor_wait',
  'modal_wait',
  'modal_cleared',
  'editor_found',
  'upload_started',
  'submit_click',
  'turn_pending',
  'candidate',
  'reconciled',
  'target_failed',
  'result',
  'recovered',
  'archive_write',
  'archive_retry',
  'archive_failure',
  'request_failed',
] as const
export type LogEvent = (typeof events)[number]
const reasons = {
  modal: '目标页弹窗',
  draft: '目标已有草稿',
  model_unavailable: '未确认模型已就绪',
  draft_retained: '发送后原文仍在输入框',
  pending_timeout: '目标仍在处理',
  editor: '未找到可用的编辑器',
  changed_editor: '编辑器已更换',
  upload_input: '未确认草稿',
  upload_preview: '附件未确认',
  attachment_mismatch: '附件与草稿',
  attachment_unknown: '无法确定当前附件',
  file_staging: '附件暂存失败',
  file_integrity: '附件校验',
  new_message: '会话出现新消息',
  target_busy: '目标正在接收',
  interrupted: '投递已暂停',
  target_unavailable: '目标不可用',
  tab_disconnected: '连接中断',
  no_handshake: '未连接目标页面',
  wrong_thread: '目标会话已改变',
  source_changed: '已离开原会话',
  timeout: '请在原页确认',
  source_unconfirmed: '未确认原页提交',
  not_ready: '未确认文字或发送按钮',
  network: '网络不可用',
  worker_restart: '任务中断',
  unknown: '',
} as const
export function reasonCode(reason: unknown): keyof typeof reasons {
  const text = typeof reason === 'string' ? reason : reason instanceof Error ? reason.message : ''
  return (
    (Object.keys(reasons) as (keyof typeof reasons)[]).find((code) => text.startsWith(reasons[code])) ??
    'unknown'
  )
}
export type Fields = {
  provider?: Provider
  targets?: Provider[]
  trace?: string
  files?: number
  capturedFiles?: number
  pastedFiles?: number
  ms?: number
  count?: number
  failed?: number
  http?: number
  attempt?: number
  outcome?: Outcome
  reason?: keyof typeof reasons
  hidden?: boolean
  enabled?: boolean
  existing?: boolean
  compact?: boolean
  avoided?: boolean
  slot?: Slot
  uploads?: number
  uploading?: boolean
  sendEnabled?: boolean
  editorReplaced?: boolean
  draftPresent?: boolean
  draftMatches?: boolean
  pendingTurn?: boolean
  hasThread?: boolean
  turnMatches?: boolean
  hasUploads?: boolean
  threadChanged?: boolean
}
export type Diagnostic = { event: LogEvent } & Fields
export type LogEntry = Diagnostic & { at: string; version: string }

// All diagnostic data crosses this whitelist before it can reach disk. In particular,
// don't spread a Packet, Result, URL, exception, or message from the page here.
export function sanitize(data: Diagnostic): Diagnostic | undefined {
  if (!data || !events.includes(data.event)) return
  const clean: Diagnostic = { event: data.event }
  if (data.provider && providers.includes(data.provider)) clean.provider = data.provider
  if (Array.isArray(data.targets)) clean.targets = providers.filter((p) => data.targets!.includes(p))
  if (typeof data.trace === 'string' && /^[a-f0-9]{8}-[a-f0-9-]{27}$/i.test(data.trace))
    clean.trace = data.trace.slice(0, 8)
  if (data.reason && typeof data.reason === 'string' && Object.hasOwn(reasons, data.reason))
    clean.reason = data.reason
  if (data.outcome && ['confirmed', 'unsent', 'uncertain'].includes(data.outcome))
    clean.outcome = data.outcome
  if (data.slot && slots.includes(data.slot)) clean.slot = data.slot
  for (const key of [
    'files',
    'capturedFiles',
    'pastedFiles',
    'ms',
    'count',
    'failed',
    'http',
    'attempt',
    'uploads',
  ] as const) {
    const n = data[key]
    if (typeof n === 'number' && Number.isFinite(n)) clean[key] = Math.min(1e8, Math.max(0, Math.round(n)))
  }
  for (const key of [
    'hidden',
    'enabled',
    'existing',
    'compact',
    'avoided',
    'uploading',
    'sendEnabled',
    'editorReplaced',
    'draftPresent',
    'draftMatches',
    'pendingTurn',
    'hasThread',
    'turnMatches',
    'hasUploads',
    'threadChanged',
  ] as const) {
    const value = data[key]
    if (typeof value === 'boolean') clean[key] = value
  }
  return clean
}
