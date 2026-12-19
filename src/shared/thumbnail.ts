// Only this public Gemini search-thumbnail route may be fetched by the
// extension. Pass the opaque image ID across contexts, never a URL.
export const thumbnailOrigin = 'https://encrypted-tbn0.gstatic.com'
export const thumbnailPermission = { origins: [thumbnailOrigin + '/*'] }

export function thumbnailURL(id: string) {
  if (/^tbn:[a-zA-Z0-9:_-]{10,256}$/.test(id)) return thumbnailOrigin + '/images?q=' + id + '&s'
}

export function thumbnailId(src: string) {
  const id = src.match(/[?]q=([^&]+)/)?.[1]
  if (id && thumbnailURL(id) === src) return id
}
