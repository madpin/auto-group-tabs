/**
 * Window-level tab organization, driven by the user's settings:
 *
 * - keep all tab groups in front of all ungrouped tabs
 * - collapse groups after a while, when opening a new tab, or when
 *   switching to another group
 *
 * Event listeners are registered synchronously (a requirement for
 * background workers that get woken up by events). Settings are read from
 * storage whenever they're needed, so nothing depends on in-memory state
 * that a restarted worker would have lost.
 */
import { planGroupsFirst } from '@/util/group-order'
import { createGroupConfigurationMatcher } from '@/util/group-configurations'
import { planGroupSort } from '@/util/group-sort'
import { loadSettings } from '@/util/settings-cache'
import { GroupConfiguration } from '@/util/types'

const NONE = -1 // chrome.tabGroups.TAB_GROUP_ID_NONE
const SWEEP_ALARM = 'collapse-sweep'
const SORT_DEBOUNCE_MS = 250
const NEW_TAB_COLLAPSE_DELAY_MS = 300
const DRAG_RETRY_MS = 500

// ----- Keeping groups in front of single tabs -----

let getConfigurations: () => GroupConfiguration[] = () => []

const pendingSorts = new Set<number>()
/** Windows whose groups we're moving right now, their move events are ours */
const sortingWindows = new Set<number>()
/** How often a window's sort was retried after the layout changed under it */
const layoutRetries = new Map<number, number>()
const MAX_LAYOUT_RETRIES = 3
let sortTimer: ReturnType<typeof setTimeout> | undefined

function scheduleSort(windowId: number | undefined, delay = SORT_DEBOUNCE_MS) {
  if (windowId === undefined || windowId < 0) return
  pendingSorts.add(windowId)
  clearTimeout(sortTimer)
  sortTimer = setTimeout(runPendingSorts, delay)
}

async function runPendingSorts() {
  const windowIds = [...pendingSorts]
  pendingSorts.clear()

  const { groupsFirst } = await loadSettings()

  for (const windowId of windowIds) {
    sortingWindows.add(windowId)
    try {
      if (groupsFirst) await sortWindow(windowId)
      await sortGroupTabs(windowId)
      layoutRetries.delete(windowId)
    } catch (error) {
      if (String(error).includes('user may be dragging')) {
        // Try again once the drag is over
        scheduleSort(windowId, DRAG_RETRY_MS)
      } else if (
        /middle of another group|No (tab|group) with id/.test(String(error))
      ) {
        // The layout changed between reading it and moving things around.
        // Try again on a fresh layout, but not forever.
        const attempts = (layoutRetries.get(windowId) ?? 0) + 1
        layoutRetries.set(windowId, attempts)
        if (attempts <= MAX_LAYOUT_RETRIES) {
          scheduleSort(windowId, DRAG_RETRY_MS)
        } else {
          console.error('Could not order tab groups:', error)
        }
      } else if (!String(error).includes('No window with id')) {
        console.error('Could not order tab groups:', error)
      }
    } finally {
      sortingWindows.delete(windowId)
    }
  }
}

/** Move events caused by our own sorting must not trigger another sort */
function scheduleSortOnMove(windowId: number | undefined) {
  if (windowId !== undefined && sortingWindows.has(windowId)) return
  scheduleSort(windowId)
}

async function sortWindow(windowId: number) {
  const window = await chrome.windows.get(windowId)
  if (window.type !== 'normal') return

  const tabs = (await chrome.tabs.query({ windowId })).sort(
    (a, b) => a.index - b.index,
  )

  for (const { groupId, index } of planGroupsFirst(
    tabs.map(tab => ({ pinned: tab.pinned, groupId: tab.groupId })),
  )) {
    console.debug('Moving tab group %o to index %o', groupId, index)
    await chrome.tabGroups.move(groupId, { index })
  }
}

/** Keep the tabs inside each group in the order its configuration asks for */
async function sortGroupTabs(windowId: number) {
  const configurations = getConfigurations().filter(
    ({ options }) => options.sort !== 'none',
  )
  if (!configurations.length) return

  const window = await chrome.windows.get(windowId)
  if (window.type !== 'normal') return

  const tabGroups = await chrome.tabGroups.query({ windowId })
  for (const tabGroup of tabGroups) {
    const configuration = configurations.find(configuration =>
      createGroupConfigurationMatcher(configuration)(tabGroup),
    )
    if (!configuration) continue

    const tabs = (
      await chrome.tabs.query({ windowId, groupId: tabGroup.id })
    ).sort((a, b) => a.index - b.index)
    const order = planGroupSort(
      tabs.map(({ id, title, url, pendingUrl }) => ({
        id: id!,
        title,
        url: url || pendingUrl,
      })),
      configuration.options,
    )
    if (!order) continue

    // Place the tabs one by one, the group's first slot is where it starts
    const start = tabs[0].index
    for (const [offset, tabId] of order.entries()) {
      console.debug('Moving tab %o to index %o', tabId, start + offset)
      await chrome.tabs.move(tabId, { index: start + offset })
    }
  }
}

/** Put the groups of all windows in front of the single tabs */
export async function sortAllWindows() {
  for (const window of await chrome.windows.getAll({
    windowTypes: ['normal'],
  })) {
    scheduleSort(window.id)
  }
}

// ----- Collapsing groups -----

/**
 * When did each group last stop being the one in use?
 * (kept in session storage, as the background worker may be restarted)
 */
type CollapseState = {
  idleSince: Record<number, number>
  activeGroupByWindow: Record<number, number>
}

let collapseState: Promise<CollapseState> | undefined

function getCollapseState() {
  collapseState ??= (async () => {
    try {
      const stored = await chrome.storage.session.get('collapseState')
      return {
        idleSince: {},
        activeGroupByWindow: {},
        ...(stored.collapseState as Partial<CollapseState> | undefined),
      } as CollapseState
    } catch {
      return { idleSince: {}, activeGroupByWindow: {} }
    }
  })()
  return collapseState
}

async function saveCollapseState(state: CollapseState) {
  try {
    await chrome.storage.session.set({ collapseState: state })
  } catch {
    // Not persisting is acceptable, timers then restart with the worker
  }
}

/** IDs of the groups holding the active tab of any window */
async function getActiveGroupIds() {
  const activeTabs = await chrome.tabs.query({ active: true })
  return new Set(activeTabs.map(tab => tab.groupId))
}

async function collapse(groupId: number) {
  try {
    await chrome.tabGroups.update(groupId, { collapsed: true })
  } catch (error) {
    // The group may be gone or the user may be dragging, both are harmless
    console.debug('Could not collapse tab group %o:', groupId, error)
  }
}

/**
 * Collapse all expanded groups of a window, except the one that
 * contains its active tab (collapsing that would switch tabs)
 */
async function collapseOtherGroups(windowId: number) {
  const [groups, activeGroupIds] = await Promise.all([
    chrome.tabGroups.query({ windowId, collapsed: false }),
    getActiveGroupIds(),
  ])

  for (const group of groups) {
    if (!activeGroupIds.has(group.id)) await collapse(group.id)
  }
}

/** Collapse groups that have been unused for longer than the configured delay */
async function sweepIdleGroups() {
  const settings = await loadSettings()
  if (!settings.collapseAfterDelay) return

  const [state, groups, activeGroupIds] = await Promise.all([
    getCollapseState(),
    chrome.tabGroups.query({ collapsed: false }),
    getActiveGroupIds(),
  ])

  const now = Date.now()
  const open = new Set<number>()

  for (const group of groups) {
    open.add(group.id)

    if (activeGroupIds.has(group.id)) {
      delete state.idleSince[group.id]
      continue
    }

    // Groups seen idle for the first time start their countdown now
    state.idleSince[group.id] ??= now

    if (
      now - state.idleSince[group.id] >=
      settings.collapseDelaySeconds * 1000
    ) {
      await collapse(group.id)
      delete state.idleSince[group.id]
    }
  }

  // Forget groups that are gone or already collapsed
  for (const id of Object.keys(state.idleSince)) {
    if (!open.has(Number(id))) delete state.idleSince[Number(id)]
  }

  await saveCollapseState(state)
}

async function syncSweepAlarm() {
  const settings = await loadSettings()
  const existing = await chrome.alarms.get(SWEEP_ALARM)

  if (settings.collapseAfterDelay && !existing) {
    // Alarms can't fire more often than every 30 seconds
    await chrome.alarms.create(SWEEP_ALARM, { periodInMinutes: 0.5 })
  } else if (!settings.collapseAfterDelay && existing) {
    await chrome.alarms.clear(SWEEP_ALARM)
  }
}

async function onTabActivated({
  tabId,
  windowId,
}: {
  tabId: number
  windowId: number
}) {
  const settings = await loadSettings()
  if (!settings.collapseAfterDelay && !settings.collapseOthersOnSwitch) return

  const tab = await chrome.tabs.get(tabId)
  const state = await getCollapseState()

  // The group we left starts its countdown
  const previous = state.activeGroupByWindow[windowId]
  if (previous !== undefined && previous !== NONE && previous !== tab.groupId) {
    state.idleSince[previous] = Date.now()
  }
  state.activeGroupByWindow[windowId] = tab.groupId
  delete state.idleSince[tab.groupId]
  await saveCollapseState(state)

  if (settings.collapseOthersOnSwitch && tab.groupId !== NONE) {
    await collapseOtherGroups(windowId)
  }
}

async function onTabCreated(tab: chrome.tabs.Tab) {
  if (!(await loadSettings()).collapseOnNewTab) return

  // Give the browser (and the grouping by URL) a moment to place the tab
  setTimeout(() => {
    collapseOtherGroups(tab.windowId).catch(error => {
      console.error('Could not collapse tab groups:', error)
    })
  }, NEW_TAB_COLLAPSE_DELAY_MS)
}

async function onTabRemoved(
  _tabId: number,
  info: { windowId: number; isWindowClosing: boolean },
) {
  // Nothing to tidy when the whole window goes away
  if (info.isWindowClosing) return
  if (!(await loadSettings()).collapseOnTabClose) return

  // Let the browser pick the next active tab first
  setTimeout(() => {
    collapseOtherGroups(info.windowId).catch(error => {
      console.error('Could not collapse tab groups:', error)
    })
  }, NEW_TAB_COLLAPSE_DELAY_MS)
}

// ----- Wiring -----

function guarded<Args extends unknown[]>(
  handler: (...args: Args) => unknown,
): (...args: Args) => void {
  return (...args) => {
    Promise.resolve(handler(...args)).catch(error => {
      // The tab or group was closed while we were handling its event
      if (/No (tab|group|window) with id/.test(String(error))) {
        console.debug('Tab organizer: target is gone:', error)
        return
      }
      console.error('Tab organizer failed:', error)
    })
  }
}

export function startOrganizer(configurations: () => GroupConfiguration[]) {
  getConfigurations = configurations

  // Sorting: anything that can change the order of groups and tabs
  chrome.tabs.onCreated.addListener(tab => scheduleSort(tab.windowId))
  chrome.tabs.onMoved.addListener((_id, info) =>
    scheduleSortOnMove(info.windowId),
  )
  chrome.tabs.onAttached.addListener((_id, info) =>
    scheduleSort(info.newWindowId),
  )
  chrome.tabs.onUpdated.addListener((_id, changes, tab) => {
    const sortsTabs = () =>
      getConfigurations().some(({ options }) => options.sort !== 'none')
    if (
      'groupId' in changes ||
      'pinned' in changes ||
      (('title' in changes || 'url' in changes) && sortsTabs())
    )
      scheduleSort(tab.windowId)
  })
  chrome.tabGroups?.onCreated.addListener(group => scheduleSort(group.windowId))
  chrome.tabGroups?.onMoved.addListener(group =>
    scheduleSortOnMove(group.windowId),
  )

  // Collapsing
  chrome.tabs.onCreated.addListener(guarded(onTabCreated))
  chrome.tabs.onRemoved.addListener(guarded(onTabRemoved))
  chrome.tabs.onActivated.addListener(guarded(onTabActivated))
  chrome.tabGroups?.onUpdated.addListener(
    guarded(async group => {
      // A group that was just expanded gets a fresh countdown
      if (group.collapsed) return
      const state = await getCollapseState()
      state.idleSince[group.id] = Date.now()
      await saveCollapseState(state)
    }),
  )
  chrome.tabGroups?.onRemoved.addListener(
    guarded(async group => {
      const state = await getCollapseState()
      delete state.idleSince[group.id]
      await saveCollapseState(state)
    }),
  )
  chrome.alarms.onAlarm.addListener(
    guarded(async alarm => {
      if (alarm.name === SWEEP_ALARM) await sweepIdleGroups()
    }),
  )

  // React to changed settings
  chrome.storage.onChanged.addListener(
    guarded(async (changes, area) => {
      if (area !== 'sync') return
      // Group sort options live in the group configurations
      if (changes.groups && !changes.settings) await sortAllWindows()
      if (!changes.settings) return
      await syncSweepAlarm()
      await sortAllWindows()
    }),
  )

  // On start-up, align the alarm with the settings and tidy up
  syncSweepAlarm().catch(error => console.error(error))
  sortAllWindows().catch(error => console.error(error))
}
