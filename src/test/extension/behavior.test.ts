// Ordering and collapsing of tab groups (global settings)

import { expect, test } from './fixtures'

/** Open a window with the given tabs: "name" (ungrouped) or "name:Group" */
async function openWindow(
  worker: import('@playwright/test').Worker,
  port: number,
  layout: string[],
) {
  return worker.evaluate(
    async ([port, layout]) => {
      const win = await chrome.windows.create({
        url: (layout as string[]).map(
          entry => `http://127.0.0.1:${port}/${entry.split(':')[0]}`,
        ),
      })
      const groups = new Map<string, number[]>()
      win!.tabs!.forEach((tab, index) => {
        const group = (layout as string[])[index].split(':')[1]
        if (group) groups.set(group, [...(groups.get(group) ?? []), tab.id!])
      })
      for (const [title, tabIds] of groups) {
        const id = await chrome.tabs.group({
          tabIds: tabIds as [number, ...number[]],
          createProperties: { windowId: win!.id! },
        })
        await chrome.tabGroups.update(id, { title })
      }
      return win!.id!
    },
    [port, layout] as const,
  )
}

function describeWindow(
  worker: import('@playwright/test').Worker,
  windowId: number,
) {
  return worker.evaluate(async windowId => {
    const [tabs, groups] = await Promise.all([
      chrome.tabs.query({ windowId }),
      chrome.tabGroups.query({ windowId }),
    ])
    return tabs
      .sort((a, b) => a.index - b.index)
      .map(tab => {
        const path = new URL(tab.url || tab.pendingUrl || 'x:/').pathname.slice(
          1,
        )
        const group = groups.find(group => group.id === tab.groupId)
        return group ? `${path}:${group.title}` : path
      })
  }, windowId)
}

test('keeps groups in front of single tabs, preserving all orders', async ({
  worker,
  port,
}) => {
  const windowId = await openWindow(worker, port, [
    'a',
    'b1:B',
    'c',
    'a1:A',
    'd',
    'b2:B',
    'a2:A',
  ])

  // Group order follows the first tab of each group: B before A
  await expect
    .poll(() => describeWindow(worker, windowId))
    .toEqual(['b1:B', 'b2:B', 'a1:A', 'a2:A', 'a', 'c', 'd'])
})

test('does nothing when the setting is switched off', async ({
  worker,
  port,
}) => {
  await worker.evaluate(() =>
    chrome.storage.sync.set({ settings: { groupsFirst: false } }),
  )

  const windowId = await openWindow(worker, port, ['a', 'b:B', 'c'])
  await new Promise(resolve => setTimeout(resolve, 1500))

  expect(await describeWindow(worker, windowId)).toEqual(['a', 'b:B', 'c'])
})

test('collapses other groups when a new tab is opened', async ({
  worker,
  port,
}) => {
  await worker.evaluate(() =>
    chrome.storage.sync.set({
      settings: { groupsFirst: false, collapseOnNewTab: true },
    }),
  )

  const windowId = await openWindow(worker, port, ['a:A', 'b:B', 'c'])
  const collapsed = () =>
    worker.evaluate(
      async windowId =>
        (await chrome.tabGroups.query({ windowId, collapsed: true })).length,
      windowId,
    )
  expect(await collapsed()).toBe(0)

  await worker.evaluate(
    windowId => chrome.tabs.create({ windowId, active: true }),
    windowId,
  )

  await expect.poll(collapsed).toBe(2)
})

test('collapses only the groups you left when switching (accordion)', async ({
  worker,
  port,
}) => {
  await worker.evaluate(() =>
    chrome.storage.sync.set({
      settings: { groupsFirst: false, collapseOthersOnSwitch: true },
    }),
  )

  const windowId = await openWindow(worker, port, ['a:A', 'b:B'])
  await worker.evaluate(async windowId => {
    const tabs = await chrome.tabs.query({ windowId })
    await chrome.tabs.update(tabs[1].id!, { active: true })
  }, windowId)

  await expect
    .poll(() =>
      worker.evaluate(async windowId => {
        const groups = await chrome.tabGroups.query({ windowId })
        return Object.fromEntries(groups.map(g => [g.title, g.collapsed]))
      }, windowId),
    )
    .toEqual({ A: true, B: false })
})

test('collapses groups that were left alone for the configured time', async ({
  worker,
  port,
}) => {
  // The shortest delay is 30 seconds and the browser checks every 30 seconds
  test.setTimeout(120_000)

  const windowId = await openWindow(worker, port, ['a:A', 'b:B'])
  await worker.evaluate(async windowId => {
    const tabs = await chrome.tabs.query({ windowId })
    await chrome.tabs.update(tabs[1].id!, { active: true })
    await chrome.storage.sync.set({
      settings: {
        groupsFirst: false,
        collapseAfterDelay: true,
        collapseDelaySeconds: 30,
      },
    })
  }, windowId)

  await expect
    .poll(
      () =>
        worker.evaluate(async windowId => {
          const groups = await chrome.tabGroups.query({ windowId })
          return Object.fromEntries(groups.map(g => [g.title, g.collapsed]))
        }, windowId),
      { timeout: 100_000, intervals: [2_000] },
    )
    // The group with the active tab stays open
    .toEqual({ A: true, B: false })
})
