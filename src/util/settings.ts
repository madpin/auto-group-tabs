import { TabCountStyle, tabCountStyles } from './tab-count'

/**
 * Global extension behavior that is configurable by the user
 * (as opposed to the per-group configuration).
 */
export type Settings = {
  /** Keep all tab groups before all ungrouped tabs in every window */
  groupsFirst: boolean
  /** Collapse groups that haven't been used for a while */
  collapseAfterDelay: boolean
  /** How long a group must be unused before it's collapsed */
  collapseDelaySeconds: number
  /** Collapse all other groups when a new tab is opened */
  collapseOnNewTab: boolean
  /** Collapse all other groups when a tab is closed */
  collapseOnTabClose: boolean
  /** Collapse all other groups when switching to a tab inside a group */
  collapseOthersOnSwitch: boolean
  /** Append the number of tabs to the title of every managed tab group */
  showTabCount: boolean
  /** How the count is written after the title */
  tabCountStyle: TabCountStyle
}

export const MIN_COLLAPSE_DELAY_SECONDS = 30
export const MAX_COLLAPSE_DELAY_SECONDS = 24 * 60 * 60

export const defaultSettings: Readonly<Settings> = {
  groupsFirst: true,
  collapseAfterDelay: false,
  collapseDelaySeconds: 120,
  collapseOnNewTab: false,
  collapseOnTabClose: false,
  collapseOthersOnSwitch: false,
  showTabCount: false,
  tabCountStyle: 'parentheses',
}

export function clampCollapseDelay(value: unknown) {
  const number = Math.round(Number(value))
  if (!Number.isFinite(number)) return defaultSettings.collapseDelaySeconds
  return Math.min(
    MAX_COLLAPSE_DELAY_SECONDS,
    Math.max(MIN_COLLAPSE_DELAY_SECONDS, number),
  )
}

/** Fill in missing or invalid values, so that stored settings can evolve */
export function normalizeSettings(raw: unknown): Settings {
  const stored = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<
    string,
    unknown
  >

  const bool = (key: keyof Settings) =>
    typeof stored[key] === 'boolean'
      ? (stored[key] as boolean)
      : (defaultSettings[key] as boolean)

  return {
    groupsFirst: bool('groupsFirst'),
    collapseAfterDelay: bool('collapseAfterDelay'),
    collapseDelaySeconds: clampCollapseDelay(
      stored.collapseDelaySeconds ?? defaultSettings.collapseDelaySeconds,
    ),
    collapseOnNewTab: bool('collapseOnNewTab'),
    collapseOnTabClose: bool('collapseOnTabClose'),
    collapseOthersOnSwitch: bool('collapseOthersOnSwitch'),
    showTabCount: bool('showTabCount'),
    tabCountStyle: tabCountStyles.includes(
      stored.tabCountStyle as TabCountStyle,
    )
      ? (stored.tabCountStyle as TabCountStyle)
      : defaultSettings.tabCountStyle,
  }
}
