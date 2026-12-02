// Shared fixtures for end-to-end tests against the built Chromium extension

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

export const test = base.extend<Fixtures>({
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

export type Snapshot = { url: string; group: string | null; windowId: number }[]

export function snapshot(worker: Worker): Promise<Snapshot> {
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
export async function drag(page: Page, source: Locator, target: Locator) {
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

export async function openManager(context: BrowserContext, extensionId: string) {
  const page = await context.newPage()
  await page.goto(`chrome-extension://${extensionId}/manager.html`)
  return page
}

export async function setGroups(page: Page, groups: object[]) {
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

export { expect }
