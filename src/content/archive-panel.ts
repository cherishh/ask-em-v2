import { Cloud, CloudAlert, CloudCheck, CloudOff, CloudSync, CloudUpload, RefreshCw } from 'lucide'
import { issueText, t, type Key } from '../i18n'
import { button, el, icon } from '../ui/controls'
import type { ArchivePhase, ArchiveView } from './archive-status'

const phases = {
  off: [CloudOff, 'automaticOff'],
  blank: [Cloud, 'archiveBlank'],
  checking: [CloudSync, 'archiveChecking'],
  empty: [CloudAlert, 'archiveEmpty'],
  syncing: [CloudUpload, 'archiveSyncing'],
  streaming: [CloudSync, 'archiveStreaming'],
  partial: [CloudAlert, 'archivePartial'],
  limited: [CloudCheck, 'archiveLimited'],
  failed: [CloudAlert, 'archiveFailed'],
  synced: [CloudCheck, 'archiveSynced'],
} satisfies Record<ArchivePhase, [typeof Cloud, Key]>

export function archivePanel(control: HTMLButtonElement, view: ArchiveView, recheck: () => void) {
  const { phase, total, verified, written, pending, failure, inputs, media, missing, unmatched } = view
  const [shape, key] = phases[phase]
  const title = t(key)
  const count = phase === 'limited' ? view.records : verified
  const progress = total
    ? t(phase === 'limited' ? 'archiveRecords' : 'archiveTurns', (count ?? 0) + ' / ' + total)
    : ''
  control.hidden = phase === 'off'
  control.dataset.phase = phase
  control.setAttribute('aria-label', t('archive'))
  control.setAttribute('aria-description', [title, progress].filter(Boolean).join(' · '))
  if (control.dataset.icon !== phase) {
    control.dataset.icon = phase
    control.replaceChildren(icon(shape))
  }
  const section = el('section', 'archive')
  section.dataset.phase = phase
  section.setAttribute('aria-label', t('archive'))
  const heading = el('div', 'archive-heading')
  heading.append(icon(shape), el('span', '', title))
  section.append(heading)
  if (phase === 'off' || phase === 'blank') return section

  if (total) {
    const info = el('div', 'archive-info')
    info.append(el('span', '', progress))
    if (written) info.append(el('span', '', t('archiveWritten', written)))
    const meter = el('progress', 'archive-meter')
    meter.max = total
    meter.value = count ?? 0
    meter.setAttribute('aria-label', progress)
    section.append(info, meter)
    if (view.records && view.records > (count ?? 0))
      section.append(el('div', 'archive-records', t('archiveRecords', view.records + ' / ' + total)))
  }
  const details = [
    failure && t('retryQueue', issueText(failure)),
    phase === 'failed' && !failure && t('archiveReadError'),
    pending && t('queue', pending),
    missing && t('archiveMissing', missing),
    unmatched && t('archiveUnmatched', unmatched),
    media && t('archiveMedia', media),
    inputs && t('archiveInputs', inputs),
    view.previews && t('archivePreviews', view.previews),
  ].filter(Boolean)
  for (const detail of details) section.append(el('div', 'archive-note', String(detail)))
  if (phase !== 'checking' && phase !== 'syncing') {
    const hint =
      phase === 'empty' || unmatched || missing
        ? 'archiveScroll'
        : phase === 'limited' && (!view.previews || media)
          ? 'archiveExpand'
          : 'archiveScope'
    section.append(el('div', 'archive-scope', t(hint)))
  }
  if (phase !== 'streaming') {
    const label = t('archiveRecheck')
    const retry = button(label, recheck, 'archive-recheck')
    retry.append(icon(RefreshCw), label)
    retry.disabled = phase === 'checking' || phase === 'syncing'
    section.append(retry)
  }
  return section
}
