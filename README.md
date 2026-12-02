# Auto-Group Tabs

This is a browser extension for Google Chrome (and other Chromium browsers) and Firefox that lets you configure tab groups for certain URLs. Navigating to such a URL automatically adds the tab to its configured group, creating the group if it doesn't exist yet.

## Features

- **Full-page manager**: one page with its own address (`chrome-extension://<id>/manager.html`) to manage all groups. Open it from the toolbar popup ("More options"), from the extension's *Options*, or with <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd>.
- **Colorful group cards**: rename a group inline, pick one of the browser's tab group colors, and see how many open tabs each group and pattern matches right now.
- **Drag and drop**
  - Drag cards by their handle to change priority. Groups are checked from first to last and the first match wins.
  - Drag patterns from one group to another.
  - Drag a tab from the *Open windows* panel onto a group to add its address.
  - Drag a tab group onto another window, or onto the "new window" drop zone, to move it there.
- **Multi-window**
  - The *Open windows* panel shows every window with its tab groups and tabs.
  - Move groups between windows or into a new window, or gather all of a rule's tabs in one place.
  - Per group:
    - *Merge* keeps a single instance of the group across windows.
    - *Own window* keeps the group's tabs together in a window of their own.
- **Powerful patterns**: exact hosts, `*.subdomain` wildcards, wildcards anywhere in a host (e.g. `192.*` for your internal network sites), ports, paths, schemes, and full regular expressions.
- **Presets** for common cases: local network (`192.168.*`, `10.*`, `172.16–31.*`), any `192.*` address, localhost, local domains (`*.local`, `*.lan`, …) and browser pages. There are also suggestions from your open tabs.
- **URL tester**: type any URL to see which group it lands in and which pattern matched.
- **Search**: press <kbd>/</kbd> or <kbd>⌘/Ctrl</kbd>+<kbd>K</kbd> to search groups and patterns. Press <kbd>N</kbd> to create a new group.
- **Import / export** your configuration as JSON, either replacing the current groups or adding to them.
- **Import from the original Auto-Group Tabs**: a guided hand-over. It finds the original, opens its export, merges its groups into yours and disables it afterwards (see below).
- **Toolbar popup** to save the current site in a few clicks:
  1. Pick the scope. For a site that's the site itself, all of its domain, a section or the exact page. For an IP address it's this device, this network, or every address with the same first part (e.g. `192.*`). Or type a custom pattern.
  2. Pick a group, or create one inline (title + color).
  3. Press <kbd>Enter</kbd>.

  It also shows which group the page is currently in and how many open tabs each scope would catch. It warns when a higher-priority group still wins, and it offers undo.
- **Light & dark mode**, English and German.

## Installation

### From a release (easiest)

1. Download `auto-group-tabs.chromium.zip` (Chrome, Edge, Brave, …) or `auto-group-tabs.gecko.zip` (Firefox) from the latest [GitHub release](../../releases). CI also attaches them to every build as artifacts.
2. **Chrome / Chromium**:
   1. Unzip the file.
   2. Open `chrome://extensions`.
   3. Enable *Developer mode*.
   4. Click *Load unpacked* and pick the unzipped folder.

   **Firefox**: open `about:debugging#/runtime/this-firefox`, click *Load Temporary Add-on…* and pick the zip file.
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
3. Click **Open the original's settings**, then click *Settings → Transfer Configuration → Save grouping rules to file* there.
4. Drop the downloaded file into the dialog, or anywhere on the manager page. Groups with the same title and color are merged, and all others are added.
5. Click **Disable the original**, so the two extensions don't both group your tabs. You can re-enable it at any time in `chrome://extensions`.

Once the permission is granted, the manager shows a banner whenever the original is active as well.

**Firefox**: the assistant is only available in Chromium browsers. This fork uses the same add-on ID as the original, so the two can't be installed side by side in Firefox. To move over, export from the original as in step 3, then import the file through the ⋮ menu.

## URL patterns

| Pattern                    | Matches                                                       |
| -------------------------- | ------------------------------------------------------------- |
| `example.com`              | `http(s)://example.com/…` on any port                         |
| `*.example.com`            | `example.com` and all its subdomains                          |
| `192.*`                    | any host starting with `192.`, e.g. `http://192.168.1.1:8080` |
| `192.168.1.*/admin/*`      | admin pages of every host in `192.168.1.x`                    |
| `10.*:8080`                | hosts in `10.x.x.x` on port 8080 only                         |
| `dev-*.example.com`        | `dev-api.example.com`, `dev-web.example.com`, …               |
| `https://example.com`      | only the `https` scheme                                       |
| `example.com/docs/*`       | everything below `/docs/`                                     |
| `chrome://settings/*`      | browser pages (any scheme with `://`)                         |
| `/^https?:\/\/172\.(1[6-9]\|2\d\|3[01])\./` | regular expressions, written between slashes |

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
git clone https://github.com/loilo/auto-group-tabs.git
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

> **Note:** The live *Open windows* panel and window actions need the extension APIs and are hidden in this mode. For the compact options/popup views, use the [device toolbar](https://developers.google.com/web/tools/chrome-devtools/device-mode) of Chrome's devtools with a 400×600px viewport.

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

This will run all tests, create production builds for all supported browsers, and pack them into zip files ready for upload to the respective extension stores.

### Contributing

Contributions to this project are welcome, but to spare everyone involved some time: Please open an issue first to discuss your ideas before you start working on them.

Pull requests without an issue used to be a grounds for discussion, just because of the amount of time already invested. But since due to AI, contributions have become a commodity for many, I view unsolicited pull requests as noise pollution and will close them without review.
