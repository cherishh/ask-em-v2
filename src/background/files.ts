import { db } from '../archive/store'
import { enqueue } from '../archive/cloud'
import { chunkSize, decode, encode, fileLimit, totalLimit, sha256, type Packet } from '../shared/model'

export async function stage(tab: number, id: string, sha: string, offset: number, bytes: string) {
  const store = await db
  const key = [tab, id, sha].join(':')
  if (bytes.length > chunkSize * 2 || offset < 0 || offset > fileLimit) throw Error('文件超限')
  const old = offset ? (await store.get('files', key))?.bytes : new Blob()
  if (!old || old.size !== offset) throw Error('文件传输中断')
  const blob = new Blob([old, decode(bytes)])
  if (blob.size > fileLimit) throw Error('单个文件不能超过 25 MB')
  await store.put('files', { bytes: blob, created: Date.now() }, key)
}
export async function acceptFiles(
  tab: number,
  packet: Packet,
  target?: { destination: string; root: string },
) {
  const store = await db
  if (packet.files.reduce((s, f) => s + f.size, 0) > totalLimit) throw Error('附件总量超过 50 MB')
  for (const file of packet.files) {
    const chunk = await store.get('files', [tab, packet.id, file.sha].join(':'))
    if (
      !chunk ||
      chunk.bytes.size !== file.size ||
      (await sha256(await chunk.bytes.arrayBuffer())) !== file.sha
    )
      throw Error('附件校验失败')
    if (target) await enqueue(target.destination, target.root + '/assets/' + file.sha, chunk.bytes, file.sha)
  }
}
export async function readChunk(tab: number, id: string, sha: string, offset: number) {
  const store = await db
  const attempts = await store.getAll('attempts')
  const a = attempts.find((x) => x.id === id && x.tab === tab && !x.result && x.files.includes(sha))
  if (!a) throw Error('附件任务已过期')
  const file = await store.get('files', [a.sourceTab, id, sha].join(':'))
  if (!file) throw Error('找不到附件')
  return encode(new Uint8Array(await file.bytes.slice(offset, offset + chunkSize).arrayBuffer()))
}
export async function cleanup() {
  const store = await db
  const before = Date.now() - 3600000
  const tx = store.transaction(['captures', 'members'], 'readwrite')
  for (const key of await tx
    .objectStore('captures')
    .index('expires')
    .getAllKeys(IDBKeyRange.upperBound(Date.now())))
    if (!(await tx.objectStore('members').get(key[0]))) await tx.objectStore('captures').delete(key)
  await tx.done
  for (const key of await store.getAllKeys('files')) {
    if ((await store.get('files', key))!.created < before) await store.delete('files', key)
  }
  for (const key of await store.getAllKeys('attempts')) {
    const a = await store.get('attempts', key)
    if (a && a.started < before) await store.delete('attempts', key)
  }
}
