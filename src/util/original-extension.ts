/**
 * Detecting and handing over from the original "Auto-Group Tabs" extension.
 *
 * Browsers isolate each extension's storage, so its configuration can't be
 * read directly. Instead, the original is detected via the `management` API
 * (an optional permission, requested on demand), its settings page is opened
 * for the user to export, and it can be disabled afterwards so that both
 * extensions don't fight over the same tab groups.
 */

const MANAGEMENT: chrome.permissions.Permissions = {
  permissions: ['management'],
}

/** Only Chromium allows disabling other extensions (and both can coexist) */
export const originalImportSupported =
  __TARGET__ !== 'gecko' && typeof globalThis.chrome?.permissions !== 'undefined'

export async function hasManagementPermission() {
  if (!originalImportSupported) return false
  return chrome.permissions.contains(MANAGEMENT)
}

/** Must be called from a user gesture (e.g. a click handler) */
export async function requestManagementPermission() {
  if (!originalImportSupported) return false
  return chrome.permissions.request(MANAGEMENT)
}

/**
 * Find the original extension (or other copies of it), excluding ourselves
 */
export async function findOriginalExtension(): Promise<
  chrome.management.ExtensionInfo | undefined
> {
  if (!(await hasManagementPermission())) return undefined

  const [self, all] = await Promise.all([
    chrome.management.getSelf(),
    chrome.management.getAll(),
  ])

  const candidates = all.filter(
    extension =>
      extension.id !== self.id &&
      extension.type === 'extension' &&
      (extension.name === self.name ||
        extension.homepageUrl?.startsWith('https://loilo.de')),
  )

  // Prefer an enabled copy, as that's the one actively grouping tabs
  return candidates.find(({ enabled }) => enabled) ?? candidates[0]
}

export async function openOriginalSettings(
  extension: chrome.management.ExtensionInfo,
) {
  const url =
    extension.optionsUrl ||
    `chrome-extension://${extension.id}/index.html?context=options`
  await chrome.tabs.create({ url })
}

export async function setOriginalEnabled(id: string, enabled: boolean) {
  await chrome.management.setEnabled(id, enabled)
}
