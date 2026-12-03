import { whenever } from '@vueuse/core'
import { computed, readonly, ref, shallowRef } from 'vue'
import { ignoreChromeRuntimeEvents } from './util'
import { useReadonlyChromeWindows } from './windows'

export type TabUpdate = {
  changes: chrome.tabs.OnUpdatedInfo
  tab: chrome.tabs.Tab
  oldTab: chrome.tabs.Tab | undefined
}

function _useReadonlyChromeTabs() {
  // Shallow: tab objects are only ever replaced, never mutated, so there is no
  // need to wrap each of them in a reactive proxy
  const tabs = shallowRef<chrome.tabs.Tab[]>([])
  const detachedTabs = ref<number[]>([])
  const loaded = ref(false)
  const lastCreated = ref<chrome.tabs.Tab | undefined>(undefined)
  const lastUpdated = ref<TabUpdate | undefined>(undefined)
  const lastRemoved = ref<number | undefined>(undefined)

  if (typeof chrome.tabs !== 'undefined') {
    const chromeWindows = useReadonlyChromeWindows()

    whenever(chromeWindows.loaded, async () => {
      const queriedTabs = await Promise.all(
        chromeWindows.items.value.map(window =>
          chrome.tabs.query({ windowId: window.id }),
        ),
      )

      tabs.value = queriedTabs.flat()
      loaded.value = true

      chrome.tabs.onCreated.addListener(createdTab => {
        if (ignoreChromeRuntimeEvents.value) {
          return
        }

        lastCreated.value = createdTab
        tabs.value = [...tabs.value, createdTab]
      })

      chrome.tabs.onRemoved.addListener(removedTabId => {
        if (ignoreChromeRuntimeEvents.value) {
          return
        }

        lastRemoved.value = removedTabId
        tabs.value = tabs.value.filter(tab => tab.id !== removedTabId)
      })

      chrome.tabs.onDetached.addListener(removedTabId => {
        if (ignoreChromeRuntimeEvents.value) {
          return
        }

        detachedTabs.value = [...detachedTabs.value, removedTabId]
      })

      chrome.tabs.onAttached.addListener(async (attachedTabId, attachInfo) => {
        if (ignoreChromeRuntimeEvents.value) {
          return
        }

        detachedTabs.value = detachedTabs.value.filter(
          tabId => tabId !== attachedTabId,
        )

        // Keep the tab's window ID in sync, onUpdated is not fired for moves
        // between windows, which would otherwise leave the state outdated
        tabs.value = tabs.value.map(tab =>
          tab.id === attachedTabId
            ? { ...tab, windowId: attachInfo.newWindowId }
            : tab,
        )
      })

      chrome.tabs.onUpdated.addListener((tabId, changeInfo, updatedTab) => {
        if (ignoreChromeRuntimeEvents.value) {
          return
        }

        lastUpdated.value = {
          changes: changeInfo,
          tab: updatedTab,
          oldTab: tabs.value.find(tab => tab.id === tabId),
        }

        const index = tabs.value.findIndex(tab => tab.id === updatedTab.id)
        if (index === -1) {
          // Unknown tab (e.g. created while events were ignored)
          tabs.value = [...tabs.value, updatedTab]
        } else {
          const next = tabs.value.slice()
          next[index] = updatedTab
          tabs.value = next
        }
      })
    })
  } else {
    loaded.value = true
  }

  return {
    items: readonly(tabs),
    detachedTabs: readonly(detachedTabs),
    loaded: readonly(loaded),
    lastCreated: readonly(lastCreated),
    lastUpdated: readonly(lastUpdated),
    lastRemoved: readonly(lastRemoved),
  }
}

let readonlyChromeTabs: ReturnType<typeof _useReadonlyChromeTabs>
export function useReadonlyChromeTabs() {
  if (!readonlyChromeTabs) {
    readonlyChromeTabs = _useReadonlyChromeTabs()
  }
  return readonlyChromeTabs
}

export function useChromeTabsById() {
  const chromeTabs = useReadonlyChromeTabs()

  return computed<{
    [tabId: string]: chrome.tabs.Tab
  }>(() => Object.fromEntries(chromeTabs.items.value.map(tab => [tab.id, tab])))
}

export function useChromeTabsByWindowId() {
  const chromeTabs = useReadonlyChromeTabs()
  const chromeWindows = useReadonlyChromeWindows()

  return computed<{
    [windowId: string]: chrome.tabs.Tab[]
  }>(() =>
    Object.fromEntries(
      chromeWindows.items.value.map(window => [
        window.id,
        chromeTabs.items.value.filter(tab => tab.windowId === window.id),
      ]),
    ),
  )
}
