import { useRefHistory } from '@vueuse/core'
import { computed, ref, watch } from 'vue'
import {
  TabUpdate,
  tickResetRef,
  useGroupConfigurations,
  ignoreChromeRuntimeEvents,
  useChromeState,
} from '@/composables'
import * as conflictManager from '@/util/conflict-manager'
import {
  saveGroupConfigurations,
  createGroupConfigurationMatcher,
} from '@/util/group-configurations'
import { GroupCreationTracker } from '@/util/group-creation-tracker'
import { generateMatcherRegex } from '@/util/matcher-regex'
import { GroupConfiguration, NonEmptyArray } from '@/util/types'
import { normalizeSettings } from '@/util/settings'
import { when } from '@/util/when'
import { sortAllWindows, startOrganizer } from './organizer'
import { startTabCounts, updateTabCounts } from './tab-counts'
import { stripTabCount } from '@/util/tab-count'

ignoreChromeRuntimeEvents.value = true

// Listeners for ordering and collapsing tab groups (see settings)
startOrganizer()

// Optionally shows the number of tabs in the title of tab groups (see settings)
startTabCounts(() => groupConfigurations.data.value)

const groupConfigurations = useGroupConfigurations()

const chromeState = useChromeState()

// Augmented group configurations are group configurations with
// enhanced functionality, e.g. matchers converted to regular expressions
const augmentedGroupConfigurations = computed(() =>
  groupConfigurations.data.value.map(group => ({
    ...group,
    matchers: group.matchers.flatMap(matcher => {
      try {
        return generateMatcherRegex(matcher)
      } catch {
        return []
      }
    }),
  })),
)

/**
 * { [string: windowId]: Map<GroupConfiguration, chrome.tabs.Tab[]> }
 */
const chromeTabsByWindowIdAndGroupConfiguration = computed(() =>
  Object.entries(chromeState.tabsByWindowId.value).map(
    ([windowId, tabs]: [string, chrome.tabs.Tab[]]) => {
      const tabsByGroups = new Map<GroupConfiguration, chrome.tabs.Tab[]>()

      for (const tab of tabs) {
        const group = getGroupConfigurationForTab(tab)
        if (!group) continue

        if (tabsByGroups.has(group)) {
          tabsByGroups.get(group)!.push(tab)
        } else {
          const groupTabs = [tab]
          tabsByGroups.set(group, groupTabs)
        }
      }

      return { windowId: Number(windowId), tabsByGroups }
    },
  ),
)

Object.assign(self, { chromeState })

/**
 * Get a matching configuration group for a tab
 */
function getGroupConfigurationForTab(tab: chrome.tabs.Tab) {
  // Ignore pinned tabs
  if (tab.pinned) {
    console.debug('Tab %o (%o) pinned, ignore.', tab.title, tab.id)
    return
  }

  // Ignore tabs with no URL
  if (!tab.url) {
    console.debug('Tab %o (%o) has no URL, ignore.', tab.title, tab.id)
    return
  }

  // Ignore missing windows or special window types, e.g. pop-ups
  const window = chromeState.windows.items.value.find(
    window => window.id === tab.windowId,
  )
  if (!window || window.type !== 'normal') {
    console.debug(
      'Tab %o (%o) is not inside a normal window, ignore.',
      tab.title,
      tab.id,
    )
    return
  }

  const groupIndex = getGroupIndexForUrl(tab.url)
  return groupIndex === -1
    ? undefined
    : groupConfigurations.data.value[groupIndex]
}

// Matching URLs against all configured patterns is the hottest path of the
// extension (it runs for every tab on every relevant change), so results are
// memoized per URL. The cache is invalidated whenever the configuration changes.
const MATCH_CACHE_LIMIT = 5_000
const matchCache = new Map<string, number>()
let matchCacheSource: unknown

function getGroupIndexForUrl(url: string) {
  const groups = augmentedGroupConfigurations.value
  if (matchCacheSource !== groups || matchCache.size > MATCH_CACHE_LIMIT) {
    matchCache.clear()
    matchCacheSource = groups
  }

  const cached = matchCache.get(url)
  if (cached !== undefined) return cached

  let result = -1
  search: for (let index = 0; index < groups.length; index++) {
    for (const matcher of groups[index].matchers) {
      if (matcher.test(url)) {
        result = index
        break search
      }
    }
  }

  matchCache.set(url, result)
  return result
}

/**
 * Pseudo window IDs used to track creation of dedicated-window groups,
 * which are not bound to a specific source window
 */
const DEDICATED_WINDOW_KEY = -1
const DEDICATED_INCOGNITO_WINDOW_KEY = -2

function isIncognitoWindow(windowId: number | undefined) {
  return (
    chromeState.windows.items.value.find(window => window.id === windowId)
      ?.incognito ?? false
  )
}

/**
 * Find an existing Chrome tab group for a configuration, either in the given
 * window or (if allowed) in any window with the same incognito state
 */
function findTabGroup(
  group: GroupConfiguration,
  windowId: number,
  acrossWindows: boolean,
) {
  const predicate = createGroupConfigurationMatcher(group)

  if (!acrossWindows) {
    return chromeState.tabGroupsByWindowId.value[windowId]?.find(predicate)
  }

  const incognito = isIncognitoWindow(windowId)
  const candidates = chromeState.tabGroups.items.value.filter(
    tabGroup =>
      predicate(tabGroup) && isIncognitoWindow(tabGroup.windowId) === incognito,
  )

  // Dedicated-window groups prefer an instance that already has a window
  // to itself. Otherwise, use one canonical instance so that duplicates in
  // several windows are consolidated.
  if (group.options.dedicatedWindow) {
    const isolated = candidates.find(tabGroup =>
      isWindowExclusiveTo(tabGroup.windowId, tabGroup.id),
    )
    if (isolated) return isolated
  }

  return candidates[0]
}

/**
 * Check whether all (non-pinned) tabs of a window belong to the given tab group
 */
function isWindowExclusiveTo(windowId: number, tabGroupId: number) {
  return (chromeState.tabsByWindowId.value[windowId] ?? []).every(
    tab => tab.pinned || tab.groupId === tabGroupId,
  )
}

/**
 * Move groups configured to live in their own window out of shared windows.
 *
 * This only runs on full regroups (startup, configuration changes, manual
 * regroup) and deliberately not on individual tab updates, as otherwise each
 * unrelated tab the user opens in a dedicated window would move the group.
 */
async function isolateDedicatedGroups() {
  const dedicatedGroups = groupConfigurations.data.value.filter(
    group => group.options.dedicatedWindow,
  )
  if (dedicatedGroups.length === 0) return

  // Query fresh data, the reactive state may lag behind preceding moves
  const [tabGroups, tabs] = await Promise.all([
    chrome.tabGroups.query({}),
    chrome.tabs.query({ windowType: 'normal' }),
  ])

  for (const group of dedicatedGroups) {
    const predicate = createGroupConfigurationMatcher(group)

    for (const tabGroup of tabGroups.filter(predicate)) {
      const sharesWindow = tabs.some(
        tab =>
          tab.windowId === tabGroup.windowId &&
          !tab.pinned &&
          tab.groupId !== tabGroup.id,
      )
      if (!sharesWindow) continue

      console.debug(
        'Moving tab group %o (%o) into a dedicated window',
        tabGroup.id,
        group.title,
      )

      try {
        // Windows cannot be created empty, start with a placeholder tab
        const newWindow = await chrome.windows.create({
          focused: false,
          incognito: isIncognitoWindow(tabGroup.windowId),
        })
        const placeholderIds = (newWindow?.tabs ?? []).flatMap(
          tab => tab.id ?? [],
        )
        await chrome.tabGroups.move(tabGroup.id, {
          windowId: newWindow!.id!,
          index: -1,
        })
        if (placeholderIds.length > 0) await chrome.tabs.remove(placeholderIds)
      } catch (error) {
        console.error('Could not move tab group into its own window:', error)
      }
    }
  }
}

/**
 * Check whether a window consists of nothing but the given tabs
 * (pinned tabs are ignored as they are never grouped)
 */
function windowConsistsOf(windowId: number, tabIds: number[]) {
  const windowTabs = (chromeState.tabsByWindowId.value[windowId] ?? []).filter(
    tab => !tab.pinned,
  )
  return windowTabs.every(tab => tabIds.includes(tab.id!))
}

const groupCreationTracker = new GroupCreationTracker()

async function assignTabsToGroup(
  tabs: chrome.tabs.Tab[],
  group: GroupConfiguration,
) {
  // We need to filter out split view tabs as they currently cause Chrome to crash when grouped
  tabs = tabs.filter(
    tab =>
      tab.splitViewId === undefined ||
      tab.splitViewId === chrome.tabs.SPLIT_VIEW_ID_NONE,
  )

  if (tabs.length === 0) return

  const windowId = tabs[0].windowId

  // Groups configured to merge or to live in a dedicated window are
  // looked up across all windows (with the same incognito state)
  const acrossWindows = group.options.merge || group.options.dedicatedWindow

  console.debug(
    'Assigning %o tabs to group %o (%o / %o)...',
    tabs.length,
    findTabGroup(group, windowId, acrossWindows)?.id,
    group.title,
    group.color,
  )

  // Assign the tabs to the proper tab group
  // If the group does not exist, it is created in the process
  const attemptGroupAssignment = async ({ waitable = true } = {}): Promise<
    number | undefined
  > => {
    const uncheckedTabIds = tabs.flatMap(tab => tab.id ?? [])
    if (uncheckedTabIds.length === 0) return
    const tabIds = uncheckedTabIds as NonEmptyArray<number>

    // We need to query the current tab state because they
    // may have been dragged to a different window
    const { windowId } = await chrome.tabs.get(tabs[0].id!)

    const trackerKey = group.options.dedicatedWindow
      ? isIncognitoWindow(windowId)
        ? DEDICATED_INCOGNITO_WINDOW_KEY
        : DEDICATED_WINDOW_KEY
      : windowId

    let tabGroupId = findTabGroup(group, windowId, acrossWindows)?.id

    try {
      if (waitable && groupCreationTracker.isCreating(trackerKey, group)) {
        tabGroupId = await groupCreationTracker.getCreationPromise(
          trackerKey,
          group,
        )
      }

      if (!tabGroupId) {
        // Dedicated-window groups get a fresh window, unless the
        // source window holds nothing but the tabs to be grouped anyway
        const needsOwnWindow =
          group.options.dedicatedWindow && !windowConsistsOf(windowId, tabIds)

        console.debug(
          needsOwnWindow
            ? 'Attempt assignment to new group in a new dedicated window'
            : 'Attempt assignment to new group in window %o',
          windowId,
        )

        const tabCreationPromise = (async () => {
          let targetWindowId = windowId

          if (needsOwnWindow) {
            const newWindow = await chrome.windows.create({
              tabId: tabIds[0],
              focused: tabs.some(tab => tab.active),
            })
            targetWindowId = newWindow!.id!

            if (tabIds.length > 1) {
              await chrome.tabs.move(tabIds.slice(1), {
                windowId: targetWindowId,
                index: -1,
              })
            }
          }

          return chrome.tabs.group({
            tabIds,
            createProperties: { windowId: targetWindowId },
          })
        })()

        groupCreationTracker.queueGroupCreation(
          trackerKey,
          group,
          tabCreationPromise,
        )

        const newGroupId = await tabCreationPromise

        await chrome.tabGroups.update(newGroupId, {
          title: group.title,
          color: group.color,
        })

        tabGroupId = newGroupId
      } else {
        // Change focus if tab has moved to another window
        const currentWindow = await chrome.windows.getCurrent()
        const currentWindowId = currentWindow?.id
        const currentTab = (
          await chrome.tabs.query({ active: true, windowId: currentWindowId })
        )?.[0]
        const currentTabId = currentTab?.id

        console.debug('Attempt assignment to existing group %o', tabGroupId)
        await chrome.tabs.group({
          tabIds,
          groupId: tabGroupId,
        })

        if (currentTabId && tabIds.includes(currentTabId)) {
          const targetWindowId = chromeState.tabGroups.items.value.find(
            tabGroup => tabGroup.id === tabGroupId,
          )?.windowId

          if (targetWindowId && currentWindowId !== targetWindowId) {
            await chrome.windows.update(targetWindowId, {
              focused: true,
            })
            await chrome.tabs.update(currentTabId, {
              active: true,
            })
          }
        }
      }

      tabIds.forEach(tabId => draggingTabs.delete(tabId))
      console.debug('Assignment successful')

      return tabGroupId
    } catch (error) {
      if (
        error ==
        'Error: Tabs cannot be edited right now (user may be dragging a tab).'
      ) {
        // Checking for this error and polling is the officially
        // recommended way to handle dragged tabs, see
        // https://developer.chrome.com/docs/extensions/reference/tabs/#move-the-current-tab-to-the-first-position-when-clicked

        tabIds.forEach(tabId => draggingTabs.add(tabId))

        console.debug(
          'Tab is being dragged, cannot assign it to a group, poll for dragging to be done...',
        )
        setTimeout(() => {
          const result = attemptGroupAssignment({ waitable: false })

          groupCreationTracker.queueGroupCreation(
            trackerKey,
            group,
            result.then(id => {
              if (typeof id === 'number') return id

              // This error should never surface, it's purely a signal for the group creation tracker
              throw new Error('Tab group assignment failed')
            }),
          )
        }, 50)
      } else {
        console.error('Could not group tabs:', error)
      }
    }
  }

  await attemptGroupAssignment()
}

async function ungroupAppropriateTabs(tabs: chrome.tabs.Tab[]) {
  // We need to filter out split view tabs as they currently cause Chrome to crash when grouped
  tabs = tabs.filter(
    tab =>
      tab.splitViewId === undefined ||
      tab.splitViewId === chrome.tabs.SPLIT_VIEW_ID_NONE,
  )

  for (const tab of tabs) {
    if (tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) {
      const assignedGroup = chromeState.tabGroups.items.value.find(
        tabGroup => tabGroup.id === tab.groupId,
      )
      if (!assignedGroup) continue

      for (const groupConfiguration of augmentedGroupConfigurations.value) {
        const matchesGroupConfiguration =
          createGroupConfigurationMatcher(groupConfiguration)
        if (matchesGroupConfiguration(assignedGroup!)) {
          if (groupConfiguration.options.strict) {
            console.debug(
              'Unassigning tab %o (%o) from group %o (%o / %o)...',
              tab.title,
              tab.id,
              tab.groupId,
              groupConfiguration.title,
              groupConfiguration.color,
            )

            await chrome.tabs.ungroup(tab.id!)
          }
        }
      }
    }
  }
}

async function groupAllAppropriateTabs() {
  const assignedTabIds = new Set<number>()

  for (const {
    tabsByGroups,
  } of chromeTabsByWindowIdAndGroupConfiguration.value) {
    for (const [group, tabs] of tabsByGroups) {
      for (const tab of tabs) {
        assignedTabIds.add(tab.id!)
      }

      await assignTabsToGroup(tabs, group)
    }
  }

  const tabsToUnassign: chrome.tabs.Tab[] = []
  for (const tab of chromeState.tabs.items.value) {
    if (assignedTabIds.has(tab.id!)) continue
    tabsToUnassign.push(tab)
  }
  if (tabsToUnassign.length > 0) {
    await ungroupAppropriateTabs(tabsToUnassign)
  }

  await isolateDedicatedGroups()
  await sortAllWindows()
}

const justLoadedGroupConfigurations = tickResetRef(false)
const stopWatchingGroupConfigurationsLoaded = watch(
  groupConfigurations.loaded,
  isLoaded => {
    if (isLoaded) {
      stopWatchingGroupConfigurationsLoaded()
      justLoadedGroupConfigurations.value = true
    }
  },
)

const programmaticallyUpdatingTabGroups = ref(false)

const draggingTabs = new Set<number>()

// React to changed group configurations
watch(
  augmentedGroupConfigurations,
  async (newGroups, oldGroups) => {
    // Bail out if group configurations haven't loaded yet
    if (
      !groupConfigurations.loaded.value ||
      justLoadedGroupConfigurations.value
    )
      return

    const addedGroupConfigurations = newGroups.filter(
      ({ id }) => !oldGroups!.some(oldGroup => oldGroup.id === id),
    )

    const deletedGroupConfigurations = oldGroups!.filter(
      ({ id }) => !newGroups.some(newGroup => newGroup.id === id),
    )

    // Superficially changed = just title and/or color changed
    const superficiallyChangedGroupConfigurations = newGroups.filter(
      newGroup => {
        const oldGroup = oldGroups!.find(
          oldGroup => oldGroup.id === newGroup.id,
        )
        if (!oldGroup) return false

        return (
          oldGroup.title !== newGroup.title || oldGroup.color !== newGroup.color
        )
      },
    )

    const deeplyChangedGroupConfigurations = newGroups.filter(newGroup => {
      const oldGroup = oldGroups!.find(oldGroup => oldGroup.id === newGroup.id)

      // Group is new -> it's not counting as changed
      if (!oldGroup) return false

      // Group is at a different position than before
      if (oldGroups!.indexOf(oldGroup) !== newGroups.indexOf(newGroup))
        return true

      // Group's 'strict' option changed
      if (oldGroup.options.strict !== newGroup.options.strict) return true

      // Group's 'merge' option changed
      if (oldGroup.options.merge !== newGroup.options.merge) return true

      // Group's 'dedicatedWindow' option changed
      if (oldGroup.options.dedicatedWindow !== newGroup.options.dedicatedWindow)
        return true

      // Group has different matchers than before
      if (oldGroup.matchers.length !== newGroup.matchers.length) return true
      const sortBySource = (a: RegExp, b: RegExp) =>
        a.source.localeCompare(b.source)
      const sortedOldMatchers = [...oldGroup.matchers].sort(sortBySource)
      const sortedNewMatchers = [...newGroup.matchers].sort(sortBySource)

      for (let i = 0; i < oldGroup.matchers.length; i++) {
        if (sortedOldMatchers[i].source !== sortedNewMatchers[i].source)
          return true
      }

      return false
    })

    if (addedGroupConfigurations.length > 0) {
      console.debug('Added tab group configurations:', addedGroupConfigurations)
    }

    if (superficiallyChangedGroupConfigurations.length > 0) {
      console.debug(
        'Superficially changed tab group configurations:',
        superficiallyChangedGroupConfigurations,
      )

      // Update superficially changed groups
      for (const newGroup of newGroups) {
        if (!superficiallyChangedGroupConfigurations.includes(newGroup))
          continue

        const oldGroup = oldGroups!.find(
          oldGroup => oldGroup.id === newGroup.id,
        )!

        programmaticallyUpdatingTabGroups.value = true
        for (const tabGroup of chromeState.tabGroups.items.value) {
          if (createGroupConfigurationMatcher(oldGroup)(tabGroup)) {
            // Wait until updated
            await chrome.tabGroups.update(tabGroup.id, {
              title: newGroup.title,
              color: newGroup.color,
            })

            // Wait until reflected in state
            await when(chromeState.tabGroups.items, tabGroups =>
              tabGroups.some(
                stateTabGroup =>
                  stateTabGroup.id === tabGroup.id &&
                  stateTabGroup.title === newGroup.title &&
                  stateTabGroup.color === newGroup.color,
              ),
            )
          }
        }
        programmaticallyUpdatingTabGroups.value = false
      }
    }

    if (deeplyChangedGroupConfigurations.length > 0) {
      console.debug(
        'Deeply changed tab group configurations:',
        deeplyChangedGroupConfigurations,
      )
    }

    if (deletedGroupConfigurations.length > 0) {
      console.debug(
        'Deleted tab group configurations:',
        deletedGroupConfigurations,
      )
      const groupsToDelete = chromeState.tabGroups.items.value.filter(
        tabGroup =>
          deletedGroupConfigurations.some(groupConfiguration =>
            createGroupConfigurationMatcher(groupConfiguration)(tabGroup),
          ),
      )

      console.debug('Tab groups to delete: %o', groupsToDelete)

      for (const groupToDelete of groupsToDelete) {
        const tabsToUngroup = chromeState.tabs.items.value.filter(
          tab => tab.groupId === groupToDelete.id,
        )
        const uncheckedTabIdsToUngroup = tabsToUngroup.flatMap(
          tab => tab.id ?? [],
        )
        if (uncheckedTabIdsToUngroup.length === 0) continue
        const tabIdsToUngroup =
          uncheckedTabIdsToUngroup as NonEmptyArray<number>

        await chrome.tabs.ungroup(tabIdsToUngroup)
      }
    }

    if (
      addedGroupConfigurations.length > 0 ||
      deeplyChangedGroupConfigurations.length > 0
    ) {
      console.debug('❇️ Added groups or changed matchers, reassign tabs.')
      await groupAllAppropriateTabs()
    }
  },
  { immediate: true },
)

const tabGroupsHistory = useRefHistory(chromeState.tabGroups.items, {
  capacity: 2,
})
const removedTabGroups = useRefHistory(chromeState.tabGroups.lastRemoved, {
  capacity: 10,
})

// When manually updating a group name/color, sync that back to the configuration
watch(chromeState.tabGroups.lastUpdated, async tabGroup => {
  if (!tabGroup) return
  if (programmaticallyUpdatingTabGroups.value) return

  const oldTabGroup = tabGroupsHistory.history.value[0].snapshot.find(
    stateTabGroup => stateTabGroup.id === tabGroup!.id,
  )
  if (!oldTabGroup) return
  if (
    stripTabCount(oldTabGroup.title ?? '') ===
      stripTabCount(tabGroup.title ?? '') &&
    oldTabGroup.color === tabGroup.color
  )
    // Unchanged, or only the tab count suffix has been updated
    return

  const matchesOldGroup = createGroupConfigurationMatcher(oldTabGroup)
  const matchesNewGroup = createGroupConfigurationMatcher(tabGroup)

  if (groupConfigurations.data.value.some(matchesOldGroup)) {
    const groupsCopy: GroupConfiguration[] = JSON.parse(
      JSON.stringify(groupConfigurations.data.value),
    )

    const conflictingItem = groupsCopy.find(matchesNewGroup)
    let unconflictingTitle: string

    // Check for and resolve conflicts
    if (conflictingItem) {
      // We cannot prevent the user from changing the group name/color manually,
      // therefore, in case of a conflict, we need to resolve it by renaming the
      // existing group it conflicts with.
      unconflictingTitle = conflictManager.withMarker(tabGroup.title!)
      conflictingItem.title = unconflictingTitle
    }

    const updatedGroupItem = groupsCopy.find(matchesOldGroup)!
    const showTabCount = normalizeSettings(
      (await chrome.storage.sync.get('settings')).settings,
    ).showTabCount
    updatedGroupItem.title = showTabCount
      ? stripTabCount(tabGroup.title ?? '')
      : (tabGroup.title ?? '')
    updatedGroupItem.color = tabGroup.color

    await saveGroupConfigurations(groupsCopy)

    if (conflictingItem) {
      // When there was a conflict, and the conflicting group has been renamed,
      // our manually edited tab will now belong to that conflicting group as it was
      // briefly shifted there when its group names matched and then renamed to the
      // unconflicting group name in the background.
      // However, since the actual tab name now no longer matches the name in Chrome's
      // tab group editor input field, we need to revert the tab group's name to match
      // that input field again.

      programmaticallyUpdatingTabGroups.value = true

      // Wait for the manually edited tab group to have its
      // title aligned with the unconflicting title
      await when(
        chromeState.tabGroups.lastUpdated,
        updatedTabGroup =>
          updatedTabGroup!.id === tabGroup.id &&
          updatedTabGroup!.title === unconflictingTitle,
      )

      // Revert the edited tab group's title
      await chrome.tabGroups.update(tabGroup.id, {
        title: tabGroup.title,
      })

      // Wait for the reverted title to be reflected in the extension state
      await when(
        chromeState.tabGroups.lastUpdated,
        updatedTabGroup =>
          updatedTabGroup!.id === tabGroup.id &&
          updatedTabGroup!.title === tabGroup.title,
      )
      programmaticallyUpdatingTabGroups.value = false
    }
  }
})

// Reload the runtime on update to avoid sticking to outdated behavior in existing tabs
chrome.runtime.onUpdateAvailable.addListener(() => {
  chrome.runtime.reload()
})

// Reload the runtime when manually requested
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message === 'reload') {
    chrome.runtime.reload()
  } else if (message === 'regroup') {
    // Re-apply all rules to all open tabs, e.g. triggered from the manager page
    groupAllAppropriateTabs()
      .then(() => sendResponse(true))
      .catch(error => {
        console.error('Could not regroup tabs:', error)
        sendResponse(false)
      })

    // Keep the message channel open for the asynchronous response
    return true
  }
})

// Keyboard shortcut (configurable at chrome://extensions/shortcuts)
chrome.commands?.onCommand.addListener(command => {
  if (command === 'open-manager') {
    chrome.runtime.openOptionsPage().catch(error => {
      console.error('Could not open manager:', error)
    })
  }
})

when(groupConfigurations.loaded)
  .then(async () => {
    // Wait for the extension state to initialize
    console.debug('Waiting for extension state to initialize...')
    await when(chromeState.tabs.loaded)

    console.debug(
      'Extension state initialized, grouping all appropriate tabs now...',
    )
    await groupAllAppropriateTabs()
    updateTabCounts()

    console.debug(
      'Initial grouping done, begin listening to chrome runtime events...',
    )
    ignoreChromeRuntimeEvents.value = false

    watch(
      chromeState.tabs.lastUpdated,
      async (update: TabUpdate | undefined) => {
        if (!update) return
        if (chromeState.tabs.detachedTabs.value.includes(update.tab.id!)) return
        if (draggingTabs.has(update.tab.id!)) return

        const removedFromTabGroup =
          update.changes.groupId === chrome.tabGroups.TAB_GROUP_ID_NONE
        if (!update.changes.url && !removedFromTabGroup) return

        if (removedFromTabGroup) {
          console.debug(
            'Removed tab %o (%o) from tab group %o. Looking up the group now...',
            update.tab.title,
            update.tab.id,
            update.oldTab?.groupId,
          )

          try {
            await chrome.tabGroups.get(update.oldTab!.groupId)
            console.debug('Group found, it still exists.')
          } catch {
            console.debug(
              'Group of removed tab no longer found. Waiting for extension state to reflect the removal...',
            )

            await when(removedTabGroups.history, history =>
              history.some(
                item => item.snapshot?.id === update.oldTab?.groupId,
              ),
            )

            console.debug('Reflected tab group removal in extension state')
          }
        }

        // Check if the tab itself is gone
        if (!chromeState.tabsById.value[update.tab.id!]) return

        console.debug(
          'Reassigning tab %o (%o) due to change %o',
          update.tab.title,
          update.tab.id,
          update.changes,
        )

        // Fetch current data for tab instead of reusing update.tab
        // as this leads to problems in cases where the user closed a window
        // by moving a tab.
        const updatedTab = await chrome.tabs.get(update.tab.id!)

        // Only match the updated tab instead of re-evaluating all tabs
        const group = getGroupConfigurationForTab(updatedTab)

        if (group) {
          await assignTabsToGroup([updatedTab], group)
          updateTabCounts()
        } else {
          // Tab has not been reassigned, check if it needs to be removed
          // from its current group because the group is configured as strict.
          await ungroupAppropriateTabs([updatedTab])
        }
      },
    )
  })
  .catch(error => {
    console.error('Error during initial grouping of tabs:', error)
  })

chrome.action.onClicked.addListener(async () => {
  console.debug('Trigger extension action')
  await chrome.runtime.openOptionsPage()
})

// Firefox sends background scripts to sleep relatively quickly
// To re-enable the extension when a tab's URL changes, we need to
// synchronously attach update listeners in the background script
if (__TARGET__ === 'gecko') {
  const noop = () => {}
  chrome.tabs.onUpdated.addListener(noop)
  chrome.windows.onCreated.addListener(noop)
}
