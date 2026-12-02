export default {
  name: '__MSG_appName__',
  version: '0.2.0',
  manifest_version: 3,
  description: '__MSG_appDesc__',
  homepage_url: 'https://github.com/madpin/auto-group-tabs',
  icons: {
    '16': 'icons/icon16.png',
    '19': 'icons/icon19.png',
    '128': 'icons/icon128.png',
    '256': 'icons/icon256.png',
  },
  default_locale: 'en',
  // The full-page manager doubles as the options page
  options_ui: {
    open_in_tab: true,
    page: 'manager.html',
  },
  action: {
    default_popup: 'index.html?context=popup',
  },
  commands: {
    'open-manager': {
      description: '__MSG_commandOpenManager__',
      suggested_key: { default: 'Alt+Shift+G' },
    },
  },
  permissions: ['tabs', 'tabGroups', 'storage', 'alarms'],
}
