// Generates the screenshots used in the README from the real, built extension.
//
//   npm run build && npm run screenshots
//
// A tiny local proxy answers every http:// request, so tabs can have
// realistic addresses (192.168.1.1, github.com, nas.local, …) without any
// network access. Set CHROMIUM_PATH to use an existing Chromium binary.

import { chromium, type BrowserContext, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const extensionPath = join(root, 'extension-chromium')
const outDir = join(root, 'docs', 'screenshots')
mkdirSync(outDir, { recursive: true })

// ----- Fake web -----

// Hosts are picked so that Chrome doesn't force HTTPS for them
const pages: Record<string, { title: string; color: string }> = {
  '192.168.1.1': { title: 'Router · Status', color: '#0b8f6a' },
  '192.168.1.20:8123': { title: 'Home Assistant', color: '#18bcf2' },
  '192.168.1.42': { title: 'Printer · Supplies', color: '#6b7280' },
  'nas.local:5000': { title: 'NAS · Storage Manager', color: '#2563eb' },
  'grafana.home.arpa': { title: 'Grafana · Home', color: '#f46800' },
  'code.acme-corp.com': { title: 'Pull requests · Acme Code', color: '#24292f' },
  'jira.acme-corp.com': { title: 'Sprint board · Acme Jira', color: '#0052cc' },
  'developer.mozilla.org': { title: 'Array.prototype.map() · MDN', color: '#000' },
  'vuejs.org': { title: 'Reactivity Fundamentals · Vue.js', color: '#42b883' },
  'tailwindcss.com': { title: 'Flexbox · Tailwind CSS', color: '#38bdf8' },
  'news.ycombinator.com': { title: 'Hacker News', color: '#ff6600' },
  'lobste.rs': { title: 'Lobsters', color: '#ac130d' },
  'www.npmjs.com': { title: 'vuedraggable · npm', color: '#cb3837' },
}

function faviconFor(host: string) {
  const { color } = pages[host] ?? { color: '#888' }
  const letter = host.replace(/^www\./, '')[0].toUpperCase()
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${color}"/><text x="16" y="22" font-family="Arial" font-size="18" font-weight="700" fill="#fff" text-anchor="middle">${letter}</text></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

const proxy = http
  .createServer((request, response) => {
    // Proxied requests carry the absolute URL
    const url = new URL(request.url!, `http://${request.headers.host}`)
    const { title } = pages[url.host] ?? { title: url.host }
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end(
      `<!doctype html><title>${title}</title><link rel="icon" href="${faviconFor(url.host)}"><body style="font:16px system-ui;padding:3rem">${title}</body>`,
    )
  })
  .listen(0, '127.0.0.1')
await new Promise(done => proxy.once('listening', done))
const proxyPort = (proxy.address() as AddressInfo).port

// ----- Browser -----

const context = await chromium.launchPersistentContext(
  mkdtempSync(join(tmpdir(), 'agt-screens-')),
  {
    channel: 'chromium',
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true,
    deviceScaleFactor: 2,
    viewport: { width: 1440, height: 900 },
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      `--proxy-server=http://127.0.0.1:${proxyPort}`,
      '--proxy-bypass-list=<-loopback>',
      // Don't interrupt plain http:// pages with HTTPS-First interstitials
      '--disable-features=HttpsFirstBalancedModeAutoEnable,HttpsFirstModeV2ForEngagedSites,HttpsFirstBalancedMode,HttpsUpgrades,HttpsFirstModeIncognito,HttpsFirstModeForTypicallySecureUsers',
    ],
  },
)
const worker =
  context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
const extensionId = new URL(worker.url()).host
const extensionUrl = (path: string) => `chrome-extension://${extensionId}/${path}`

const options = { strict: false, merge: false, dedicatedWindow: false }
await worker.evaluate(
  groups => chrome.storage.sync.set({ groups }),
  [
    {
      title: 'Home network',
      color: 'cyan',
      matchers: ['192.168.1.1', '192.168.1.20:8123', '*.local', '*.home.arpa'],
      options: { ...options, merge: true },
    },
    {
      title: 'Work',
      color: 'blue',
      matchers: ['*.acme-corp.com', '10.12.*'],
      options: { ...options, strict: true },
    },
    {
      title: 'Docs',
      color: 'purple',
      matchers: ['developer.mozilla.org/*/docs/*', 'vuejs.org', 'tailwindcss.com'],
      options,
    },
    {
      title: 'Dev',
      color: 'green',
      matchers: ['localhost', '127.0.0.1', '[::1]'],
      options,
    },
    {
      title: 'Reading',
      color: 'orange',
      matchers: ['news.ycombinator.com', 'lobste.rs'],
      options: { ...options, dedicatedWindow: true },
    },
  ].map(group => ({ id: crypto.randomUUID(), ...group })),
)

async function open(url: string) {
  const page = await context.newPage()
  await page.goto(url)
  return page
}

for (const url of [
  'http://192.168.1.1/',
  'http://192.168.1.20:8123/lovelace',
  'http://nas.local:5000/',
  'http://grafana.home.arpa/d/home',
  'http://192.168.1.42/supplies',
  'http://code.acme-corp.com/pulls',
  'http://jira.acme-corp.com/board',
  'http://developer.mozilla.org/en-US/docs/Web/JavaScript',
  'http://vuejs.org/guide/essentials/reactivity-fundamentals',
  'http://tailwindcss.com/docs/flex',
  'http://news.ycombinator.com/',
  'http://lobste.rs/',
  'http://www.npmjs.com/package/vuedraggable',
]) {
  await open(url)
}
await context.pages().find(page => page.url() === 'about:blank')?.close()

await new Promise(done => setTimeout(done, 1_500))

// ----- Manager -----

async function managerShot(name: string, colorScheme: 'light' | 'dark') {
  const page = await open(extensionUrl('manager.html'))
  await page.emulateMedia({ colorScheme })
  await page.locator('.tester input').fill('http://grafana.home.arpa/d/home')
  await page.waitForTimeout(1_000)
  await page.screenshot({ path: join(outDir, `${name}.png`) })
  await page.close()
}

await managerShot('manager-light', 'light')
await managerShot('manager-dark', 'dark')

// ----- Popup -----

async function popupFor(url: string, colorScheme: 'light' | 'dark') {
  const tabId = await worker.evaluate(
    async url => (await chrome.tabs.query({}))
      .find(tab => tab.url?.startsWith(url))?.id,
    url,
  )
  const page = await context.newPage()
  await page.setViewportSize({ width: 412, height: 640 })
  await page.emulateMedia({ colorScheme })
  await page.goto(extensionUrl(`index.html?context=popup&tabId=${tabId}`))
  await page.locator('.primary').waitFor()
  return page
}

async function elementShot(page: Page, name: string) {
  await page.waitForTimeout(500) // let transitions settle
  await page.locator('.popup').screenshot({ path: join(outDir, `${name}.png`) })
}

{
  // An IP address that isn't covered yet: pick "every 192.* address"
  const page = await popupFor('http://192.168.1.42', 'light')
  await page.locator('[data-scope="subnet-8"]').click()
  await page.locator('.group-pill').filter({ hasText: 'Home network' }).click()
  await elementShot(page, 'popup-network')
  await page.close()
}

{
  // A new site, creating a group inline
  const page = await popupFor('http://www.npmjs.com', 'dark')
  await page.locator('.group-pill.new').click()
  await page.locator('.new-title').fill('Research')
  await page.locator('.swatch[aria-label="Pink"]').click()
  await elementShot(page, 'popup-new-group')
  await page.close()
}

{
  // The success state
  const page = await popupFor('http://192.168.1.42', 'light')
  await page.locator('[data-scope="subnet-8"]').click()
  await page.locator('.group-pill').filter({ hasText: 'Home network' }).click()
  await page.locator('.primary').click()
  await elementShot(page, 'popup-done')
  await page.close()
}

await context.close()
proxy.close()
console.log(`Screenshots written to ${outDir}`)
