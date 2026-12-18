export const maxBytes = 6_000_000
export async function bounded(reader: ReadableStreamDefaultReader<Uint8Array>, frame: boolean) {
  let size = 0,
    cap = maxBytes
  const chunks: Uint8Array[] = []
  const header = new Uint8Array(5)
  try {
    while (size < cap) {
      const { done, value } = await reader.read()
      if (done) break
      if (size + value.length > maxBytes) return
      if (frame && size < 5) {
        header.set(value.subarray(0, 5 - size), size)
        if (size + value.length >= 5) cap = 5 + new DataView(header.buffer).getUint32(1)
        if (cap > maxBytes) return
      }
      chunks.push(value)
      size += value.length
    }
    const out = new Uint8Array(size)
    let pos = 0
    for (const part of chunks) {
      out.set(part, pos)
      pos += part.length
    }
    return out.subarray(0, cap)
  } finally {
    void reader.cancel().catch(() => {})
  }
}
