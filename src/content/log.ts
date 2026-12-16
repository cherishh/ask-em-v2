import { ask } from '../shared/protocol'
import type { Diagnostic } from '../shared/log'

export function report(entry: Diagnostic) {
  if (chrome.runtime?.id)
    void ask({ type: 'diagnostic', entry: { ...entry, hidden: document.hidden } }).catch(() => {})
}
