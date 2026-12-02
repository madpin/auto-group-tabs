// Hand-over from the original "Auto-Group Tabs" extension.
//
// Requires a build of the original extension, pass its path via
// ORIGINAL_EXTENSION_PATH (e.g. a build of the upstream `main` branch).
//
// Headless browsers can't answer permission prompts, so the tests run against
// a temporary copy of this extension's build where the optional `management`
// permission is pre-granted. Everything after the prompt is identical.

import {
  chromium,
  expect,
  test,
  type BrowserContext,
  type Worker,
} from '@playwright/test'
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const originalPath = process.env.ORIGINAL_EXTENSION_PATH

function buildWithGrantedPermission() {
  const directory = mkdtempSync(join(tmpdir(), 'agt-granted-'))
  cpSync(resolve(import.meta.dirname, '../../../extension-chromium'), directory, {
    recursive: true,
  })
  const manifestPath = join(directory, 'manifest.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  manifest.permissions.push('management')
  delete manifest.optional_permissions
  writeFileSync(manifestPath, JSON.stringify(manifest))
  return directory
}

test.skip(!originalPath, 'ORIGINAL_EXTENSION_PATH is not set')

async function launch() {
  const paths = `${buildWithGrantedPermission()},${originalPath}`
  const context = await chromium.launchPersistentContext(
    mkdtempSync(join(tmpdir(), 'agt-original-')),
    {
      channel: 'chromium',
      executablePath: process.env.CHROMIUM_PATH || undefined,
      headless: !process.env.HEADED,
      acceptDownloads: true,
      viewport: { width: 1440, height: 900 },
      args: [`--disable-extensions-except=${paths}`, `--load-extension=${paths}`],
    },
  )

  // Wait until both background workers are up
  while (context.serviceWorkers().length < 2) {
    await context.waitForEvent('serviceworker')
  }

  // Tell the workers apart by their manifests
  let ours: Worker | undefined
  let original: Worker | undefined
  for (const worker of context.serviceWorkers()) {
    const optionsPage = await worker.evaluate(
      () => chrome.runtime.getManifest().options_ui?.page ?? '',
    )
    if (optionsPage === 'manager.html') ours = worker
    else original = worker
  }

  return { context, ours: ours!, original: original! }
}

const idOf = (worker: Worker) => new URL(worker.url()).host

let context: BrowserContext
test.afterEach(async () => {
  await context?.close()
})

test('imports the groups of the original extension and disables it', async () => {
  const launched = await launch()
  context = launched.context
  const { ours, original } = launched

  // Give the original some configuration
  await original.evaluate(() =>
    chrome.storage.sync.set({
      groups: [
        {
          id: crypto.randomUUID(),
          title: 'Home network',
          color: 'cyan',
          matchers: ['192.168.*', 'router.lan'],
          options: { strict: false, merge: true },
        },
        {
          id: crypto.randomUUID(),
          title: 'Work',
          color: 'orange',
          matchers: ['*.example.com'],
          options: { strict: true, merge: false },
        },
      ],
    }),
  )

  const manager = await context.newPage()
  await manager.goto(`chrome-extension://${idOf(ours)}/manager.html`)

  // Start the assistant from the empty state
  await manager.getByRole('button', { name: /import from the original/i }).click()
  const dialog = manager.locator('.import-original')
  await expect(dialog).toBeVisible()

  const findButton = dialog.getByRole('button', { name: /find the original/i })
  if (await findButton.isVisible()) await findButton.click()

  await expect(dialog.getByTestId('original-state')).toHaveText('active')

  // Step 1: export from the original's own settings page
  const originalPagePromise = context.waitForEvent('page')
  await dialog.getByRole('button', { name: /open the original/i }).click()
  const originalPage = await originalPagePromise
  await originalPage.waitForLoadState()
  expect(originalPage.url()).toContain(idOf(original))

  await originalPage.locator('.settings-button').click()
  await originalPage.getByText('Transfer Configuration').click()
  const downloadPromise = originalPage.waitForEvent('download')
  await originalPage.getByText('Save grouping rules to file').click()
  const download = await downloadPromise
  const exportPath = join(mkdtempSync(join(tmpdir(), 'agt-export-')), 'export.json')
  await download.saveAs(exportPath)

  // Step 2: import the file
  await manager.bringToFront()
  await dialog.getByTestId('original-import-file').setInputFiles(exportPath)
  await expect(dialog.getByRole('status')).toContainText('2 new groups')

  // Step 3: disable the original
  await dialog.getByRole('button', { name: /disable the original/i }).click()
  await expect(dialog.getByTestId('original-state')).toHaveText('disabled')
  expect(
    await ours.evaluate(
      async id => (await chrome.management.get(id)).enabled,
      idOf(original),
    ),
  ).toBe(false)

  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect
    .poll(() =>
      manager
        .locator('.group-card .title-input')
        .evaluateAll(inputs =>
          inputs.map(input => (input as HTMLInputElement).value),
        ),
    )
    .toEqual(['Home network', 'Work'])
  await expect(
    manager.locator('.group-card').first().locator('.chip-label'),
  ).toHaveText(['192.168.*', 'router.lan'])
})

test('warns when the original is active alongside', async () => {
  const launched = await launch()
  context = launched.context

  const manager = await context.newPage()
  await manager.goto(`chrome-extension://${idOf(launched.ours)}/manager.html`)

  // Only detectable once the permission has been granted
  const granted = await manager.evaluate(() =>
    chrome.permissions.contains({ permissions: ['management'] }),
  )
  test.skip(!granted, 'management permission not granted in this build')

  const banner = manager.locator('.original-banner')
  await expect(banner).toBeVisible()
  await banner.getByRole('button', { name: /disable the original/i }).click()
  await expect(banner).toBeHidden()
})
