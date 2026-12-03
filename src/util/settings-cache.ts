import { normalizeSettings, Settings } from './settings'

/**
 * Settings are read from storage on nearly every tab event, so keep them in
 * memory. The cache is dropped whenever the stored settings change, and a
 * restarted background worker simply starts with an empty cache.
 *
 * Importing this module registers the invalidation listener synchronously,
 * ahead of any other `storage.onChanged` listener that reads settings.
 */
let cached: Promise<Settings> | undefined

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.settings) cached = undefined
})

export function loadSettings(): Promise<Settings> {
  cached ??= chrome.storage.sync.get('settings').then(
    stored => normalizeSettings(stored.settings),
    error => {
      cached = undefined
      throw error
    },
  )
  return cached
}
