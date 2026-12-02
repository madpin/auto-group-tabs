// End-to-end tests against the real, built Chromium extension.
// Run `npm run build` first, then `npm run test:extension`.

import {
  test as base,
  chromium,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
  type Worker,
} from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const extensionPath = resolve(import.meta.dirname, '../../../extension-chromium')

type Fixtures = {
  context: BrowserContext
  worker: Worker
  extensionId: string
  port: number
}

const test = base.extend<Fixtures>({
  // oxlint-disable-next-line no-empty-pattern
  port: async ({}, use) => {
    const server = http
      .createServer((request, response) => {
        response.setHeader('content-type', 'text/html')
        response.end(`<title>Page ${request.url}</title>`)
      })
      .listen(0, '127.0.0.1')
    await new Promise(done => server.once('listening', done))
    await use((server.address() as AddressInfo).port)
    server.close()
  },
  // oxlint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext(
      mkdtempSync(join(tmpdir(), 'agt-')),
      {
        channel: 'chromium',
        // Allow using an existing browser binary instead of Playwright's own
        executablePath: process.env.CHROMIUM_PATH || undefined,
        headless: !process.env.HEADED,
        viewport: { width: 1440, height: 900 },
        args: [
          `--disable-extensions-except=${extensionPath}`,
          `--load-extension=${extensionPath}`,
        ],
      },
    )
    await use(context)
    await context.close()
  },
  worker: async ({ context }, use) => {
    const [worker] = context.serviceWorkers()
    await use(worker ?? (await context.waitForEvent('serviceworker')))
  },
  extensionId: async ({ worker }, use) => {
    await use(new URL(worker.url()).host)
  },
})

type Snapshot = { url: string; group: string | null; windowId: number }[]

function snapshot(worker: Worker): Promise<Snapshot> {
  return worker.evaluate(async () => {
    const [tabs, groups] = await Promise.all([
      chrome.tabs.query({}),
      chrome.tabGroups.query({}),
    ])
    return tabs.map(tab => ({
      url: tab.url ?? '',
      windowId: tab.windowId,
      group: groups.find(group => group.id === tab.groupId)?.title ?? null,
    }))
  })
}

/**
 * Drag with intermediate mouse moves, like a real user does
 * (SortableJS needs several dragover events to pick a drop position)
 */
async function drag(page: Page, source: Locator, target: Locator) {
  const from = (await source.boundingBox())!
  const to = (await target.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2, {
    steps: 5,
  })
  await page.mouse.move(to.x + to.width - 10, to.y + to.height / 2, {
    steps: 20,
  })
  // Give SortableJS a moment to process the last dragover, like a human would
  await page.waitForTimeout(150)
  await page.mouse.up()
}

async function openManager(context: BrowserContext, extensionId: string) {
  const page = await context.newPage()
  await page.goto(`chrome-extension://${extensionId}/manager.html`)
  return page
}

async function setGroups(page: Page, groups: object[]) {
  await page.evaluate(
    groups =>
      chrome.storage.sync.set({
        groups: groups.map(group => ({
          id: crypto.randomUUID(),
          options: { strict: false, merge: false, dedicatedWindow: false },
          ...group,
        })),
      }),
    groups,
  )
}

test('groups tabs by wildcard host patterns', async ({
  context,
  worker,
  extensionId,
  port,
}) => {
  const manager = await openManager(context, extensionId)
  // 127.0.* exercises the same host wildcard logic as 192.*
  await setGroups(manager, [{ title: 'LAN', color: 'cyan', matchers: ['127.0.*'] }])

  for (const path of ['a', 'b']) {
    await (await context.newPage()).goto(`http://127.0.0.1:${port}/${path}`)
  }

  await expect
    .poll(async () =>
      (await snapshot(worker))
        .filter(tab => tab.url.includes('127.0.0.1'))
        .map(tab => tab.group),
    )
    .toEqual(['LAN', 'LAN'])
})

test('opens groups with the "own window" option in a dedicated window', async ({
  context,
  worker,
  extensionId,
  port,
}) => {
  const manager = await openManager(context, extensionId)
  await setGroups(manager, [
    {
      title: 'Docs',
      color: 'purple',
      matchers: [`localhost:${port}`],
      options: { strict: false, merge: false, dedicatedWindow: true },
    },
  ])

  await (await context.newPage()).goto(`http://localhost:${port}/one`)
  await (await context.newPage()).goto(`http://localhost:${port}/two`)

  await expect
    .poll(async () => {
      const tabs = await snapshot(worker)
      const docs = tabs.filter(tab => tab.group === 'Docs')
      const managerTab = tabs.find(tab => tab.url.includes('manager.html'))
      return {
        count: docs.length,
        sameWindow: new Set(docs.map(tab => tab.windowId)).size === 1,
        separateFromManager: docs.every(
          tab => tab.windowId !== managerTab?.windowId,
        ),
      }
    })
    .toEqual({ count: 2, sameWindow: true, separateFromManager: true })
})

test('manager edits are applied to the live tab groups', async ({
  context,
  worker,
  extensionId,
  port,
}) => {
  const manager = await openManager(context, extensionId)
  await setGroups(manager, [
    { title: 'Local', color: 'blue', matchers: ['127.0.0.1'] },
  ])
  await (await context.newPage()).goto(`http://127.0.0.1:${port}/x`)
  await expect
    .poll(async () => (await snapshot(worker)).map(tab => tab.group))
    .toContain('Local')

  await manager.bringToFront()
  await manager.reload()
  const title = manager.locator('.title-input').first()
  await title.fill('Home lab')
  await title.press('Enter')

  await expect
    .poll(async () => (await snapshot(worker)).map(tab => tab.group))
    .toContain('Home lab')
})

test('adds patterns via input, presets, and drag & drop', async ({
  context,
  extensionId,
  port,
}) => {
  const manager = await openManager(context, extensionId)
  await setGroups(manager, [
    { title: 'One', color: 'blue', matchers: ['one.example'] },
    { title: 'Two', color: 'red', matchers: [] },
  ])
  const otherTab = await context.newPage()
  await otherTab.goto(`http://127.0.0.1:${port}/drag-me`)
  await manager.bringToFront()
  await manager.reload()

  const cards = manager.locator('.group-card')
  const second = cards.nth(1)

  // Paste multiple patterns at once, invalid ones stay in the input
  const input = second.locator('.add-input input')
  await input.fill('192.* 10.*:8080 example.com:*')
  await input.press('Enter')
  await expect(second.locator('.chip-label')).toHaveText(['192.*', '10.*:8080'])
  await expect(input).toHaveValue('example.com:*')
  await expect(second.locator('.add-error')).toBeVisible()

  // Presets
  await input.fill('')
  await second.locator('.preset-button').click()
  await manager.getByRole('listitem').filter({ hasText: 'Localhost' }).click()
  await expect(second.locator('.chip-label')).toContainText(['localhost'])

  // Drag a pattern from the first group into the second
  await drag(
    manager,
    cards.nth(0).locator('.pattern-chip').first(),
    second.locator('.chip-list'),
  )
  await expect(cards.nth(0).locator('.pattern-chip')).toHaveCount(0)
  await expect(second.locator('.chip-label')).toContainText(['one.example'])

  // Drag an open tab from the windows panel onto the first group
  await drag(
    manager,
    manager.locator('.live-tab').filter({ hasText: 'drag-me' }),
    cards.nth(0).locator('.chip-zone'),
  )
  await expect(cards.nth(0).locator('.chip-label')).toHaveText([
    `127.0.0.1:${port}`,
  ])

  // Everything is persisted
  const stored = await manager.evaluate(async () => {
    await new Promise(done => setTimeout(done, 300))
    return document.querySelectorAll('.pattern-chip').length
  })
  await manager.reload()
  await expect(manager.locator('.pattern-chip')).toHaveCount(stored)
})

test('URL tester shows the first matching group', async ({
  context,
  extensionId,
}) => {
  const manager = await openManager(context, extensionId)
  await setGroups(manager, [
    { title: 'Router', color: 'green', matchers: ['192.168.1.1'] },
    { title: 'LAN', color: 'cyan', matchers: ['192.*'] },
  ])
  await manager.reload()

  const tester = manager.locator('.tester input')
  await tester.fill('http://192.168.1.1/admin')
  await expect(manager.locator('.tester-group')).toHaveText('Router')
  await tester.fill('192.168.7.3:8443')
  await expect(manager.locator('.tester-group')).toHaveText('LAN')
  await tester.fill('https://example.org')
  await expect(manager.locator('.tester-none')).toBeVisible()
})

test('moves a tab group to a new window from the windows panel', async ({
  context,
  worker,
  extensionId,
  port,
}) => {
  const manager = await openManager(context, extensionId)
  await setGroups(manager, [
    { title: 'Movable', color: 'orange', matchers: ['127.0.0.1'] },
  ])
  await (await context.newPage()).goto(`http://127.0.0.1:${port}/m`)
  await expect
    .poll(async () => (await snapshot(worker)).map(tab => tab.group))
    .toContain('Movable')

  await manager.bringToFront()
  const before = (await snapshot(worker)).find(tab => tab.group === 'Movable')!

  await manager
    .locator('.tab-group-header')
    .filter({ hasText: 'Movable' })
    .getByRole('button', { name: /more actions/i })
    .click()
  await manager.getByText('Move to new window').click()

  await expect
    .poll(async () => {
      const tabs = await snapshot(worker)
      const moved = tabs.find(tab => tab.group === 'Movable')
      const windowTabs = tabs.filter(tab => tab.windowId === moved?.windowId)
      return {
        movedWindow: moved?.windowId !== before.windowId,
        // The placeholder tab of the new window has been closed
        onlyGroupTabs: windowTabs.every(tab => tab.group === 'Movable'),
      }
    })
    .toEqual({ movedWindow: true, onlyGroupTabs: true })
})

test('"merge" consolidates a group that exists in several windows', async ({
  context,
  worker,
  extensionId,
  port,
}) => {
  const manager = await openManager(context, extensionId)

  // Create the same group manually in two windows, before any rule exists
  await worker.evaluate(async port => {
    for (const path of ['w1', 'w2']) {
      const window = await chrome.windows.create({
        url: `http://127.0.0.1:${port}/${path}`,
      })
      const groupId = await chrome.tabs.group({
        tabIds: [window!.tabs![0].id!],
        createProperties: { windowId: window!.id! },
      })
      await chrome.tabGroups.update(groupId, { title: 'LAN', color: 'cyan' })
    }
  }, port)

  await setGroups(manager, [
    {
      title: 'LAN',
      color: 'cyan',
      matchers: ['127.0.*'],
      options: { strict: false, merge: true, dedicatedWindow: false },
    },
  ])

  await expect
    .poll(async () => {
      const lan = (await snapshot(worker)).filter(tab => tab.group === 'LAN')
      return { tabs: lan.length, windows: new Set(lan.map(t => t.windowId)).size }
    })
    .toEqual({ tabs: 2, windows: 1 })
})

test('enabling "own window" on an existing group moves it out', async ({
  context,
  worker,
  extensionId,
  port,
}) => {
  const manager = await openManager(context, extensionId)
  await setGroups(manager, [
    { title: 'Lab', color: 'green', matchers: ['127.0.0.1'] },
  ])
  await (await context.newPage()).goto(`http://127.0.0.1:${port}/1`)
  await (await context.newPage()).goto(`http://127.0.0.1:${port}/2`)

  const managerWindow = async () =>
    (await snapshot(worker)).find(tab => tab.url.includes('manager.html'))!
      .windowId

  // Initially, the group lives next to the manager
  await expect
    .poll(async () => {
      const lab = (await snapshot(worker)).filter(tab => tab.group === 'Lab')
      const windowId = await managerWindow()
      return lab.length === 2 && lab.every(tab => tab.windowId === windowId)
    })
    .toBe(true)

  await manager.bringToFront()
  await manager.reload()
  await manager.locator('.option-toggle').filter({ hasText: 'Own window' }).click()

  await expect
    .poll(async () => {
      const lab = (await snapshot(worker)).filter(tab => tab.group === 'Lab')
      const windowId = await managerWindow()
      return {
        tabs: lab.length,
        windows: new Set(lab.map(tab => tab.windowId)).size,
        awayFromManager: lab.every(tab => tab.windowId !== windowId),
      }
    })
    .toEqual({ tabs: 2, windows: 1, awayFromManager: true })
})

test('reordering cards changes the matching priority', async ({
  context,
  extensionId,
}) => {
  const manager = await openManager(context, extensionId)
  await setGroups(manager, [
    { title: 'LAN', color: 'cyan', matchers: ['192.*'] },
    { title: 'Router', color: 'green', matchers: ['192.168.1.1'] },
  ])
  await manager.reload()

  const tester = manager.locator('.tester input')
  await tester.fill('http://192.168.1.1/')
  await expect(manager.locator('.tester-group')).toHaveText('LAN')

  const cards = manager.locator('.group-card')
  await drag(manager, cards.nth(1).locator('.card-handle'), cards.nth(0))

  await expect(cards.locator('.title-input').first()).toHaveValue('Router')
  await expect(cards.locator('.priority')).toHaveText(['1', '2'])
  await expect(manager.locator('.tester-group')).toHaveText('Router')

  // The new order is persisted
  await manager.reload()
  await expect(cards.locator('.title-input').first()).toHaveValue('Router')
})

test('drags a tab group onto the "new window" drop zone', async ({
  context,
  worker,
  extensionId,
  port,
}) => {
  const manager = await openManager(context, extensionId)
  await setGroups(manager, [
    { title: 'Dragged', color: 'pink', matchers: ['127.0.0.1'] },
  ])
  await (await context.newPage()).goto(`http://127.0.0.1:${port}/d`)
  await expect
    .poll(async () => (await snapshot(worker)).map(tab => tab.group))
    .toContain('Dragged')
  await manager.bringToFront()

  const managerWindow = (await snapshot(worker)).find(tab =>
    tab.url.includes('manager.html'),
  )!.windowId

  const header = manager.locator('.tab-group-header').filter({ hasText: 'Dragged' })
  const from = (await header.boundingBox())!
  await manager.mouse.move(from.x + 8, from.y + from.height / 2)
  await manager.mouse.down()
  await manager.mouse.move(from.x + 30, from.y + from.height / 2 + 10, {
    steps: 5,
  })

  // The drop zone only appears while a group is being dragged
  const zone = manager.locator('.new-window-drop')
  await expect(zone).toBeVisible()
  const to = (await zone.boundingBox())!
  await manager.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 15,
  })
  await manager.waitForTimeout(150)
  await manager.mouse.up()

  await expect
    .poll(async () =>
      (await snapshot(worker))
        .filter(tab => tab.group === 'Dragged')
        .every(tab => tab.windowId !== managerWindow),
    )
    .toBe(true)
})
