/**
 * Optionally appends the number of tabs to the title of tab groups
 * that belong to a group configuration, e.g. "News (3)".
 *
 * The configuration keeps the plain title; matching tab groups to
 * configurations ignores the suffix (see createGroupConfigurationMatcher).
 */
import { createGroupConfigurationMatcher } from '@/util/group-configurations'
import { loadSettings } from '@/util/settings-cache'
import { stripTabCount, withTabCount } from '@/util/tab-count'
import { GroupConfiguration } from '@/util/types'

const DEBOUNCE_MS = 300

let getConfigurations: () => GroupConfiguration[] = () => []
let timer: ReturnType<typeof setTimeout> | undefined

async function applyCounts() {
  const { showTabCount: enabled, tabCountStyle } = await loadSettings()
  const configurations = getConfigurations()

  const tabGroups = await chrome.tabGroups.query({})

  // Counting needs all tabs, stripping stale counts does not
  const counts = new Map<number, number>()
  if (enabled) {
    for (const tab of await chrome.tabs.query({})) {
      counts.set(tab.groupId, (counts.get(tab.groupId) ?? 0) + 1)
    }
  }

  for (const tabGroup of tabGroups) {
    const title = tabGroup.title ?? ''
    if (!configurations.some(createGroupConfigurationMatcher(tabGroup)))
      continue

    const wanted = enabled
      ? withTabCount(title, counts.get(tabGroup.id) ?? 0, tabCountStyle)
      : stripTabCount(title)
    if (wanted === title) continue

    try {
      await chrome.tabGroups.update(tabGroup.id, { title: wanted })
    } catch (error) {
      // The group may be gone or the user may be dragging, both are harmless
      console.debug('Could not update tab count of %o:', tabGroup.id, error)
    }
  }
}

let running = false
let rerun = false

/** Runs never overlap, a run that overlapped with a change is repeated so stale counts can't win */
async function applyCountsSerialized() {
  if (running) {
    rerun = true
    return
  }
  running = true
  try {
    do {
      rerun = false
      await applyCounts()
    } while (rerun)
  } finally {
    running = false
  }
}

export function updateTabCounts() {
  clearTimeout(timer)
  timer = setTimeout(() => {
    applyCountsSerialized().catch(error =>
      console.error('Tab counts failed:', error),
    )
  }, DEBOUNCE_MS)
}

export function startTabCounts(configurations: () => GroupConfiguration[]) {
  getConfigurations = configurations

  // Listeners are registered synchronously, see organizer.ts
  const update = () => updateTabCounts()
  chrome.tabs.onCreated.addListener(update)
  chrome.tabs.onRemoved.addListener(update)
  chrome.tabs.onAttached.addListener(update)
  chrome.tabs.onDetached.addListener(update)
  chrome.tabs.onUpdated.addListener((_id, changes) => {
    if ('groupId' in changes) updateTabCounts()
  })
  chrome.tabGroups?.onCreated.addListener(update)
  // The extension titles a new group only after moving tabs into it. Our own
  // title updates re-trigger this, but then nothing is left to change.
  chrome.tabGroups?.onUpdated.addListener(update)
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && (changes.settings || changes.groups)) {
      updateTabCounts()
    }
  })
}
