// End-to-end tests of the toolbar popup against the built extension.
// The popup is opened as a regular page targeting a tab via ?tabId=,
// as automated browsers can't interact with real action popups.

import type { BrowserContext, Page } from '@playwright/test'
import { expect, setGroups, snapshot, test } from './fixtures'

const screenshots = process.env.POPUP_SCREENSHOTS

async function openPopupFor(
  context: BrowserContext,
  extensionId: string,
  url: string,
) {
  const target = await context.newPage()
  await target.goto(url)

  const popup = await context.newPage()
  await popup.setViewportSize({ width: 380, height: 600 })
  // Resolve the tab ID of the target page from the extension's perspective
  await popup.goto(`chrome-extension://${extensionId}/manager.html`)
  const id = await popup.evaluate(
    async url => (await chrome.tabs.query({ url }))[0]?.id,
    url,
  )
  await popup.goto(
    `chrome-extension://${extensionId}/index.html?context=popup&tabId=${id}`,
  )
  await expect(popup.locator('.primary')).toBeVisible()
  return { popup, target }
}

async function shot(page: Page, name: string) {
  if (screenshots) {
    await page.waitForTimeout(450) // let transitions settle
    await page.screenshot({ path: `${screenshots}/popup-${name}.png` })
  }
}

test('saves a network-wide pattern into an existing group in a few clicks', async ({
  context,
  worker,
  extensionId,
  port,
}) => {
  const setup = await context.newPage()
  await setup.goto(`chrome-extension://${extensionId}/manager.html`)
  await setGroups(setup, [
    { title: 'Work', color: 'orange', matchers: ['github.com'] },
    { title: 'LAN', color: 'cyan', matchers: [] },
  ])
  await setup.close()

  const { popup } = await openPopupFor(
    context,
    extensionId,
    `http://127.0.0.1:${port}/admin/status`,
  )
  await shot(popup, 'initial')

  // The 127.* scope ("every 127.* address") is offered right away
  await popup.locator('[data-scope="subnet-8"]').click()
  await expect(popup.locator('.primary')).toHaveText(/Choose a group/)
  await popup.locator('.group-pill').filter({ hasText: 'LAN' }).click()
  await expect(popup.locator('.primary')).toHaveText(/Add to “LAN”/)
  await shot(popup, 'ready')

  await popup.keyboard.press('Enter')
  await expect(popup.locator('.result')).toContainText('127.*')
  await shot(popup, 'done')

  // The rule is stored and the tab gets grouped right away
  await expect
    .poll(async () =>
      (await snapshot(worker))
        .filter(tab => tab.url.includes('/admin/status'))
        .map(tab => tab.group),
    )
    .toEqual(['LAN'])
})

test('creates a new group inline and supports undo', async ({
  context,
  worker,
  extensionId,
  port,
}) => {
  const { popup } = await openPopupFor(
    context,
    extensionId,
    `http://localhost:${port}/docs/intro`,
  )

  // Without any groups, the new group form is open right away
  const title = popup.locator('.new-title')
  await expect(title).toBeFocused()
  await title.fill('Dev server')
  await popup.locator('.swatch[aria-label="Purple"]').click()
  await shot(popup, 'new-group')
  await popup.locator('.primary').click()

  await expect(popup.locator('.result')).toContainText('Dev server')
  await expect
    .poll(async () => (await snapshot(worker)).map(tab => tab.group))
    .toContain('Dev server')

  await popup.getByRole('button', { name: 'Undo' }).click()
  await expect(popup.locator('.primary')).toBeVisible()
  // The rule is gone again, so is the tab group
  await expect(popup.locator('.group-pill:not(.new)')).toHaveCount(0)
  await expect
    .poll(async () => (await snapshot(worker)).map(tab => tab.group))
    .not.toContain('Dev server')
})

test('moves a pattern between groups and warns about priority', async ({
  context,
  extensionId,
  port,
}) => {
  const setup = await context.newPage()
  await setup.goto(`chrome-extension://${extensionId}/manager.html`)
  await setGroups(setup, [
    { title: 'Everything local', color: 'grey', matchers: ['127.*'] },
    { title: 'Admin', color: 'red', matchers: [] },
  ])
  await setup.close()

  const { popup } = await openPopupFor(
    context,
    extensionId,
    `http://127.0.0.1:${port}/admin`,
  )

  // Shows where the page currently goes, and preselects that group
  await expect(popup.locator('.status')).toContainText('Everything local')
  await expect(
    popup.locator('.group-pill.selected'),
  ).toHaveText(/Everything local/)

  await popup.locator('[data-scope="subnet-8"]').click()
  await expect(popup.locator('.primary')).toHaveText('Already in this group')
  await expect(popup.locator('.primary')).toBeDisabled()

  // A narrower pattern into a lower-priority group gets a warning
  await popup.locator('[data-scope="device"]').click()
  await popup.locator('.group-pill').filter({ hasText: 'Admin' }).click()
  await popup.locator('.primary').click()
  await expect(popup.locator('.result .warning')).toContainText(
    'Everything local',
  )
  await shot(popup, 'shadowed')
})
