<div align="center">

<img src="src/static/icons/icon128.png" width="96" height="96" alt="">

# Auto-Group Tabs

**Your tabs, sorted automatically.**<br>
Tell it which sites belong together, from `github.com` to `*.example.com` to every `192.*` device on your network. New tabs land in the right colorful tab group, in the right window.

[![CI](https://github.com/madpin/auto-group-tabs/actions/workflows/ci.yml/badge.svg)](https://github.com/madpin/auto-group-tabs/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Chrome, Edge, Brave & Firefox](https://img.shields.io/badge/browsers-Chrome%20·%20Edge%20·%20Brave%20·%20Firefox-4285F4)

[Install](#installation) · [Features](#features) · [URL patterns](#url-patterns) · [Moving over from the original](#moving-over-from-the-original-auto-group-tabs) · [Development](#development)

</div>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/manager-dark.png">
  <img src="docs/screenshots/manager-light.png" alt="The manager page: colorful group cards with their URL patterns, a URL tester, and the live open windows panel with tab groups">
</picture>

## Save a site in three clicks

Click the toolbar icon on any page and pick **which pages**, **which group**, then press <kbd>Enter</kbd>.

<table>
  <tr>
    <td width="33%" valign="top"><img src="docs/screenshots/popup-network.png" alt="Popup on 192.168.1.42 with the 'Every 192.* address' scope and the Home network group selected"></td>
    <td width="33%" valign="top"><img src="docs/screenshots/popup-new-group.png" alt="Popup in dark mode creating a new pink group named Research inline"></td>
    <td width="33%" valign="top"><img src="docs/screenshots/popup-done.png" alt="Success state: 192.* added to Home network, with undo"></td>
  </tr>
  <tr>
    <td valign="top"><b>Smart scopes.</b> For a site: the site, its whole domain, a section or one page. For an IP address: this device, this network, or every <code>192.*</code> address. Each scope shows how many open tabs it would catch.</td>
    <td valign="top"><b>Groups at a glance.</b> Pick one of your groups, or create one right there with a title and color. The tab's current group is suggested first.</td>
    <td valign="top"><b>Done, or undone.</b> The tab is grouped right away. Undo with one click, or jump to the group in the manager.</td>
  </tr>
</table>

## Features

### 🗂️ One page to manage everything

The manager lives at its own address (`chrome-extension://<id>/manager.html`). Open it with <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd>, from the popup, or from the extension's options.

- **Colorful group cards**: rename inline and pick one of the browser's nine tab group colors. Live counters show how many open tabs each group and pattern matches.
- **URL tester**: type any address to see which group it lands in, and why.
- **Search** with <kbd>/</kbd> or <kbd>⌘/Ctrl</kbd>+<kbd>K</kbd>. Press <kbd>N</kbd> for a new group. Collapse cards you don't need right now.
- **Presets**: local network (`192.168.*`, `10.*`, `172.16–31.*`), any `192.*` address, localhost, local domains (`*.local`, `*.lan`, …) and browser pages. There are also suggestions from your open tabs.
- **Import / export** as JSON, merging with or replacing your groups.
- **Coming from the original Auto-Group Tabs?** A guided assistant brings its groups over and switches it off. See [below](#moving-over-from-the-original-auto-group-tabs).

### 🖱️ Drag and drop everywhere

- Drag **cards** to change priority. Groups are checked top to bottom and the first match wins.
- Drag **patterns** from one group to another.
- Drag a **tab** from the windows panel onto a group to add its address.
- Drag a **tab group** onto another window, or onto _new window_, to move it.

### 🪟 Multi-window

- The **Open windows** panel shows every window with its tab groups and tabs. Click a tab to jump to it.
- Move tab groups between windows, or gather all of a group's tabs into the current or a new window.
- Per-group window options:
  - **Merge** keeps a single instance of a group across windows.
  - **Own window** gives a group a window of its own, for example to keep reading away from work.

### 🧭 Keep your tab strip tidy

Open **Behavior** in the manager's ⋮ menu to switch these on or off. Each one is configurable and works across all normal windows.

- **Groups before single tabs** (on by default): every tab group is moved in front of all ungrouped tabs. Pinned tabs stay where they are. The order of the groups, of the single tabs and of the tabs inside each group is kept, and no group is ever changed, only moved.
- **Collapse unused groups after a while** (off by default): a group you haven't worked in for the chosen time (at least 30 seconds, default 2 minutes) is collapsed.
- **Sort tabs in a group** (per group, off by default): keep a group's tabs ordered by title, URL, domain, or a capture group of a regex on the URL, ascending or descending. Set it on the group card in the manager.
- **Collapse groups when closing a tab** (off by default): all other groups in that window fold away.
- **Collapse groups when opening a new tab** (off by default): all other groups in that window fold away.
- **Keep only the current group open** (off by default): switching to a tab in a group collapses the window's other groups.

A group that holds the active tab is never collapsed.

Under **Tab count** (off by default) you can show how many tabs each group holds, as a suffix such as `News (3)`, `News [3]` or `News · 3`. It's kept up to date as tabs come and go, and only applies to groups created from your configurations. The configuration itself keeps the plain name. A trailing count in one of these styles is treated as the counter, so a group deliberately named `Top (5)` would be rewritten.

### 🎯 Powerful patterns

Use exact hosts, `*.subdomain` wildcards, wildcards anywhere in a host (`192.*`, `10.*.*.1`, `dev-*.example.com`), ports, paths, schemes, or full regular expressions. See [URL patterns](#url-patterns).

### ⚡ Fast and private

- No servers, no tracking. Your rules live in your browser's synced extension storage.
- Matches are cached and only changed tabs are re-checked, so even hundreds of tabs stay snappy.
- Light & dark mode, English & German.

## Installation

This extension is **not on the Chrome Web Store or Firefox Add-ons**. You install it yourself, either from a release or from source. Updating means installing the newer release again.

### From a release (easiest)

1. Download `auto-group-tabs.chromium.zip` (Chrome, Edge, Brave, …) or `auto-group-tabs.gecko.zip` (Firefox) from the latest [GitHub release](https://github.com/madpin/auto-group-tabs/releases). CI also attaches them to every build as artifacts.
2. **Chrome / Chromium**:
   1. Unzip the file.
   2. Open `chrome://extensions`.
   3. Enable _Developer mode_.
   4. Click _Load unpacked_ and pick the unzipped folder.

   **Firefox**: open `about:debugging#/runtime/this-firefox`, click _Load Temporary Add-on…_ and pick the zip file. The zip isn't signed, so Firefox removes the add-on when it quits and you have to load it again.

3. Pin the extension and click it, or press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd>, to open the manager. You can change the shortcut at `chrome://extensions/shortcuts`.

### From source

Requires Node.js 24 (see `.nvmrc`):

```bash
git clone https://github.com/madpin/auto-group-tabs.git
cd auto-group-tabs
npm ci
npm run build   # type checks, lint, unit tests + builds for Chromium & Firefox
npm run pack    # optional: creates auto-group-tabs.{chromium,gecko}.zip
```

Then load the `extension-chromium` folder (or the gecko zip) as described above.

## Moving over from the original Auto-Group Tabs

Browsers keep each extension's data private, so this extension can't read the original's groups directly. Instead, the manager walks you through it:

1. Open the manager and choose **Import from the original Auto-Group Tabs**. It's in the empty state and in the ⋮ menu.
2. Click **Find the original**. The browser asks once for permission to see your installed extensions. This optional permission is only used to find, open and disable the original.
3. Click **Open the original's settings**, then click _Settings → Transfer Configuration → Save grouping rules to file_ there.
4. Drop the downloaded file into the dialog, or anywhere on the manager page. Groups with the same title and color are merged, and all others are added.
5. Click **Disable the original**, so the two extensions don't both group your tabs. You can re-enable it at any time in `chrome://extensions`.

Once the permission is granted, the manager shows a banner whenever the original is active as well.

**Firefox**: the assistant is only available in Chromium browsers. This fork uses the same add-on ID as the original, so the two can't be installed side by side in Firefox. To move over, export from the original as in step 3, then import the file through the ⋮ menu.

## URL patterns

| Pattern                                     | Matches                                                       |
| ------------------------------------------- | ------------------------------------------------------------- |
| `example.com`                               | `http(s)://example.com/…` on any port                         |
| `*.example.com`                             | `example.com` and all its subdomains                          |
| `192.*`                                     | any host starting with `192.`, e.g. `http://192.168.1.1:8080` |
| `192.168.1.*/admin/*`                       | admin pages of every host in `192.168.1.x`                    |
| `10.*:8080`                                 | hosts in `10.x.x.x` on port 8080 only                         |
| `dev-*.example.com`                         | `dev-api.example.com`, `dev-web.example.com`, …               |
| `https://example.com`                       | only the `https` scheme                                       |
| `example.com/docs/*`                        | everything below `/docs/`                                     |
| `chrome://settings/*`                       | browser pages (any scheme with `://`)                         |
| `/^https?:\/\/172\.(1[6-9]\|2\d\|3[01])\./` | regular expressions, written between slashes                  |

Inside a host, `*` matches any run of characters, but never the port or the path. For the full match pattern syntax see the [Chrome documentation](https://developer.chrome.com/docs/extensions/mv3/match_patterns/).

### Group options

- **Strict**: remove tabs from the group when they navigate to a URL that no longer matches.
- **Merge**: keep only one instance of the group. New matching tabs move into the existing group, even in another window.
- **Own window**: keep the group in a window of its own. The first matching tab opens a new window, unless its window already holds nothing but matching tabs. Later tabs join it there.

## Development

This project is built with [Vue](https://v3.vuejs.org/) and [Vite](https://vitejs.dev/).

### Setup

> **Requirements:** Node.js v24 (see `.nvmrc`) is recommended to develop and build this project.

Clone this project:

```bash
git clone https://github.com/madpin/auto-group-tabs.git
```

Step into the cloned folder and install [npm](https://www.npmjs.com/) dependencies:

```bash
npm ci
```

### Development of the Options UI

The fastest way to tinker with the heart of this extension — its options page — is to run the `dev` script:

```bash
npm run dev
```

This will start up the Vite dev server and serve the manager page on [localhost:6655/manager.html](http://localhost:6655/manager.html) (the compact options view is at [localhost:6655/?context=options](http://localhost:6655/?context=options), the popup at [?context=popup](http://localhost:6655/?context=popup)). Having the options page directly in the browser allows for comfort features like hot module reloading to be usable during development.

In this mode, Chrome extension APIs accessed during production (e.g. `chrome.i18n` and `chrome.storage`) use browser-based fallbacks.

> **Note:** The live _Open windows_ panel and window actions need the extension APIs and are hidden in this mode. For the compact options/popup views, use the [device toolbar](https://developers.google.com/web/tools/chrome-devtools/device-mode) of Chrome's devtools with a 400×600px viewport.

### Testing in the Browser

#### Chrome

To test the extension in Chrome, you'll have to do a production build of it:

```bash
npm run build:chromium
```

This will create a subfolder with the name `extension-chromium` inside the project, which can be installed in your Chrome browser.

#### Firefox

To test the extension in Firefox, you'll have to do a production build of it and zip it:

```bash
npm run pack:gecko
```

This will create a file named `auto-group-tabs.gecko.zip` inside the project root, which can be temporarily added under `about:debugging#/runtime/this-firefox`.

### Quick Build

`npm run build` runs type checks, lint and unit tests, then builds both browser targets. It skips the (headed) Playwright browser tests, which the full `build:chromium` / `build:gecko` / `deploy` pipeline below still runs.

### End-to-End Tests of the Extension

`npm run test:extension` builds the Chromium extension and runs it in a real, headless Chromium. It checks grouping by wildcard patterns, the own-window option, live renaming, drag & drop in the manager and moving groups between windows. Run `npx playwright install chromium` once beforehand, or point `CHROMIUM_PATH` at an existing Chromium binary. Set `HEADED=1` to watch the tests run. To also test the hand-over from the original extension, build it (e.g. from [loilo/auto-group-tabs](https://github.com/loilo/auto-group-tabs)) and pass its `extension-chromium` folder as `ORIGINAL_EXTENSION_PATH`.

### Do a Production Build

Skim through the `package.json` to find what to run for your target browser. To do all the work necessary for distributing the extension, run:

```bash
npm run deploy
```

This will run all tests, create production builds for all supported browsers, and pack them into `auto-group-tabs.{chromium,gecko}.zip`. This extension isn't published on any browser store. Pushing a version tag makes CI attach these zip files to a [GitHub release](https://github.com/madpin/auto-group-tabs/releases).

### Screenshots

The README screenshots are generated from the real extension with demo data:

```bash
npm run build && npm run screenshots
```

## Credits

This is a fork of [**loilo/auto-group-tabs**](https://github.com/loilo/auto-group-tabs) by [Florian Reuschel](https://github.com/loilo), who built the original extension, its grouping engine and its options UI. This fork adds the manager page, the redesigned popup, host wildcards, multi-window features and the hand-over from the original. It is released under the same [MIT license](LICENSE).

Issues and ideas for this fork are welcome in [madpin/auto-group-tabs](https://github.com/madpin/auto-group-tabs/issues). For the original extension, please follow [its contribution guidelines](https://github.com/loilo/auto-group-tabs#contributing). Its author asks for an issue before any pull request.
