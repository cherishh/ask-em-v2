export async function showRewriteNote({ reason, previousVersion }: chrome.runtime.InstalledDetails) {
  if (reason !== 'update' || !previousVersion || previousVersion === chrome.runtime.getManifest().version)
    return

  const storage = chrome.storage.local
  if ((await storage.get('rewriteNoteShown')).rewriteNoteShown) return

  // v1 shipped as 0.1.x. Some users already moved to v2 before this note existed.
  // Check for the old key without loading its contents.
  if (!previousVersion.startsWith('0.1.') && !(await storage.getBytesInUse('ask-em-local-state'))) return

  await chrome.tabs.create({ url: chrome.runtime.getURL('/upgrade.html') })
  await storage.set({ rewriteNoteShown: true })
}
