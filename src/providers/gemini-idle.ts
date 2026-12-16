// Gemini caches the scheduling function during startup. In an inactive tab
// Chrome may never give it an idle period, even after ProcessFile succeeds.
// Pass the callback straight to Chrome, retaining its handle and cancellation.
const eventName = 'askem:gemini-delivery'
type Phase = 'start' | 'response' | 'stop'

export function signalGeminiDelivery(phase: Phase) {
  document.dispatchEvent(new CustomEvent(eventName, { detail: phase }))
}

// Main world only. The event carries no page data and grants no extension API.
// A lost stop signal (e.g. extension reload) cannot leave a permanent override.
export function installGeminiIdleDeadline() {
  const native = window.requestIdleCallback
  if (typeof native !== 'function') return
  let expires = 0
  document.addEventListener(eventName, (event) => {
    switch ((event as CustomEvent).detail) {
      case 'start':
        expires = performance.now() + 300_000
        break
      case 'response':
        // Let Gemini finish rendering the answer after its conversation URL appears.
        expires = performance.now() + 60_000
        break
      case 'stop':
        expires = 0
        break
    }
  })
  window.requestIdleCallback = function (callback, options) {
    const bounded = document.hidden && performance.now() < expires && options?.timeout == null
    return native.call(window, callback, bounded ? { timeout: 500 } : options)
  }
}
