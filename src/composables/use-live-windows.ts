import { onScopeDispose, ref, shallowRef } from 'vue'

export type LiveWindow = {
  id: number
  focused: boolean
  incognito: boolean
  tabs: chrome.tabs.Tab[]
  groups: chrome.tabGroups.TabGroup[]
}

export const liveWindowsSupported =
  typeof globalThis.chrome?.windows !== 'undefined' &&
  typeof globalThis.chrome?.tabGroups !== 'undefined'

/**
 * A live, read-only snapshot of all normal browser windows with their
 * tabs and tab groups, for display in the manager page.
 *
 * Instead of patching state incrementally (which is easy to get subtly wrong
 * with moves between windows), every relevant browser event schedules a
 * debounced full refresh. Refreshing is skipped while the page is hidden.
 */
export function useLiveWindows({ debounce = 120 } = {}) {
  const windows = shallowRef<LiveWindow[]>([])
  const loaded = ref(!liveWindowsSupported)

  if (!liveWindowsSupported) {
    return { windows, loaded, refresh: async () => {} }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let pending = false

  async function refresh() {
    timer = undefined
    if (document.hidden) {
      pending = true
      return
    }
    pending = false

    try {
      const [allWindows, allGroups, lastFocused] = await Promise.all([
        chrome.windows.getAll({ populate: true, windowTypes: ['normal'] }),
        chrome.tabGroups.query({}),
        // More reliable than each window's `focused` flag, which can be set
        // on several windows (e.g. when the browser itself is in background)
        chrome.windows
          .getLastFocused({ windowTypes: ['normal'] })
          .catch(() => undefined),
      ])

      windows.value = allWindows
        .filter(window => typeof window.id === 'number')
        .map(window => ({
          id: window.id!,
          focused: lastFocused ? window.id === lastFocused.id : window.focused,
          incognito: window.incognito,
          tabs: window.tabs ?? [],
          groups: allGroups.filter(group => group.windowId === window.id),
        }))
      loaded.value = true
    } catch (error) {
      console.error('Could not query windows:', error)
    }
  }

  function schedule() {
    if (timer) clearTimeout(timer)
    timer = setTimeout(refresh, debounce)
  }

  const onTabUpdated = (
    _tabId: number,
    changeInfo: chrome.tabs.OnUpdatedInfo,
  ) => {
    // Ignore the noisy loading-progress updates
    if (
      'url' in changeInfo ||
      'title' in changeInfo ||
      'groupId' in changeInfo ||
      'pinned' in changeInfo ||
      'favIconUrl' in changeInfo
    ) {
      schedule()
    }
  }

  const events: chrome.events.Event<(...args: any[]) => void>[] = [
    chrome.tabs.onCreated,
    chrome.tabs.onRemoved,
    chrome.tabs.onMoved,
    chrome.tabs.onAttached,
    chrome.tabs.onDetached,
    chrome.tabs.onActivated,
    chrome.tabGroups.onCreated,
    chrome.tabGroups.onRemoved,
    chrome.tabGroups.onUpdated,
    chrome.windows.onCreated,
    chrome.windows.onRemoved,
    chrome.windows.onFocusChanged,
  ]
  if (chrome.tabGroups.onMoved) events.push(chrome.tabGroups.onMoved)

  for (const event of events) event.addListener(schedule)
  chrome.tabs.onUpdated.addListener(onTabUpdated)

  const onVisibilityChange = () => {
    if (!document.hidden && pending) schedule()
  }
  document.addEventListener('visibilitychange', onVisibilityChange)

  onScopeDispose(() => {
    for (const event of events) event.removeListener(schedule)
    chrome.tabs.onUpdated.removeListener(onTabUpdated)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    if (timer) clearTimeout(timer)
  })

  // oxlint-disable-next-line @typescript-eslint/no-floating-promises
  refresh()

  return { windows, loaded, refresh }
}

/**
 * Bring a tab to the front
 */
export async function focusTab(tab: chrome.tabs.Tab) {
  if (tab.id === undefined) return
  await chrome.tabs.update(tab.id, { active: true })
  await chrome.windows.update(tab.windowId, { focused: true })
}

/**
 * Move one or more tab groups into a newly created window.
 * Groups with the same title & color are merged into one group there.
 */
export async function moveTabGroupsToNewWindow(groupIds: number[]) {
  if (groupIds.length === 0) return

  // Windows cannot be created empty, so start with a placeholder tab
  const newWindow = await chrome.windows.create({ focused: true })
  const placeholderTabIds = (newWindow?.tabs ?? []).flatMap(tab =>
    tab.id === undefined ? [] : [tab.id],
  )

  await moveTabGroupsToWindow(groupIds, newWindow!.id!)

  if (placeholderTabIds.length > 0) {
    await chrome.tabs.remove(placeholderTabIds)
  }
}

/**
 * Move one or more tab groups into an existing window.
 * Groups with the same title & color are merged into one group there.
 */
export async function moveTabGroupsToWindow(
  groupIds: number[],
  windowId: number,
) {
  const [firstId, ...otherIds] = groupIds
  if (firstId === undefined) return

  await chrome.tabGroups.move(firstId, { windowId, index: -1 })

  // Merge additional groups into the first one
  for (const groupId of otherIds) {
    const tabs = await chrome.tabs.query({ groupId })
    const tabIds = tabs.flatMap(tab => (tab.id === undefined ? [] : [tab.id]))
    if (tabIds.length === 0) continue

    await chrome.tabs.group({
      groupId: firstId,
      tabIds: tabIds as [number, ...number[]],
    })
  }
}

/**
 * Collapse or expand a tab group
 */
export async function setTabGroupCollapsed(groupId: number, collapsed: boolean) {
  await chrome.tabGroups.update(groupId, { collapsed })
}

/**
 * Ungroup all tabs of a tab group
 */
export async function ungroupTabGroup(groupId: number) {
  const tabs = await chrome.tabs.query({ groupId })
  const tabIds = tabs.flatMap(tab => (tab.id === undefined ? [] : [tab.id]))
  if (tabIds.length > 0) {
    await chrome.tabs.ungroup(tabIds as [number, ...number[]])
  }
}
