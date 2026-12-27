import type { Palette } from './palette'
import type { Diagnostic } from './log'
import type { Point, Position } from './placement'
import type {
  FileRef,
  Group,
  Intent,
  Outcome,
  Packet,
  Provider,
  Result,
  Settings,
  Thread,
  Turn,
} from './model'
export type RecentState = { enabled: boolean; limit: number; groups: RecentGroup[] }
export type RecentGroup = {
  id: string
  title: string
  primary: Provider
  at: number
  sites: { provider: Provider; status?: Outcome | 'sending' }[]
}
export type DeliveryView = {
  id: string
  provider: Provider
  result?: Result
  unavailable?: boolean
  blocked?: boolean
  checkAt?: number
}
export type SendCommand = {
  pageId: string
  started: number
  type: 'deliver'
  provider: Provider
  expected?: Thread
  payload: Packet
}
export type Notification = { type: 'notice'; id: string; target: Provider }
export type Evidence = {
  type: 'evidence'
  id: string
  pageId: string
  thread?: Thread
  turn?: string
  packet?: Packet
}
export type Obstruction = { type: 'obstruction'; id: string; target: Provider; blocked: boolean }
export type Request =
  | Obstruction
  | Evidence
  | { type: 'context'; thread?: Thread; submission?: string; recheck?: boolean }
  | { type: 'archiveProgress'; destination: string; thread: Thread; since: number; retry?: boolean }
  | { type: 'stage'; id: string; sha: string; offset: number; bytes: string }
  | { type: 'read'; id: string; sha: string; offset: number }
  | { type: 'submit'; intent: Intent }
  | {
      type: 'archiveInput'
      destination: string
      thread: Thread
      turn: string
      id: string
      file: FileRef
      text: string
      slot: number
      count: number
      preview: boolean
    }
  | {
      type: 'archiveMedia'
      destination: string
      thread: Thread
      turn: string
      id: string
      file: FileRef
      slot: string
      via: 'blob' | 'pixels' | 'download' | 'artifact'
      width?: number
      height?: number
    }
  | {
      type: 'observed'
      destination: string
      thread: Thread
      turn: Turn
      previous?: string
      source: 'page' | 'network'
    }
  | { type: 'enableArchive'; id: string }
  | { type: 'thumbnail'; destination: string; thread: Thread; id: string }
  | { type: 'settings'; settings: Settings }
  | { type: 'pin'; point: Point }
  | { type: 'pair'; origin: string; token: string }
  | { type: 'disconnect'; id: string; discard: boolean }
  | { type: 'archiveSettings' }
  | { type: 'switch'; thread: Thread; target: Provider; submitId?: string }
  | { type: 'recent' }
  | { type: 'setRecent'; enabled: boolean }
  | { type: 'setRecentLimit'; limit: number }
  | { type: 'removeRecent'; group: string }
  | { type: 'openRecent'; group: string; target: Provider }
  | { type: 'diagnostic'; entry: Diagnostic }
  | { type: 'status' | 'flush' | 'logs' | 'clearLogs' }
export type ThreadProgress = {
  pending: number
  pendingTurns: string[]
  failure?: string
  written: number
  inputs: { turn: string; missing: boolean }[]
}
export type ArchiveStatus = {
  automatic: boolean
  destination?: string
  paired: boolean
  pending: number
  failure?: string
}
export type Refresh =
  | { type: 'linked' }
  | { type: 'activated' }
  | { type: 'recheck'; id: string; pageId: string }
  | { type: 'archiveChanged' }
  | { type: 'paletteChanged'; palette: Palette }
  | { type: 'positionChanged'; position: Position }
export type Status = ArchiveStatus & {
  settings: Settings
  palette?: Palette
  position?: Position
  logCount?: number
  group?: Group
  deliveries?: DeliveryView[]
}
export async function ask<T = void>(r: Request): Promise<T> {
  const reply = await chrome.runtime.sendMessage(r)
  if (!reply?.ok) throw Error(reply?.error || '请刷新网页后重试')
  return reply.value
}
export const sendChunk = (id: string, file: FileRef, offset: number, bytes: string) =>
  ask({ type: 'stage', id, sha: file.sha, offset, bytes })
