import { toRawDeep } from '@/composables'
import * as lzma from '@/util/lzma'
import * as conflictManager from './conflict-manager'
import { writeStorage } from './storage'
import { stripTabCount } from './tab-count'
import { GroupConfiguration, SaveOptions } from './types'

/**
 * Default options for newly created group configurations
 */
export function defaultSaveOptions(): SaveOptions {
  return {
    strict: false,
    merge: false,
    dedicatedWindow: false,
    sort: 'none',
    sortDirection: 'asc',
    sortRegex: '',
  }
}

/**
 * Save configured groups to storage
 */
export async function saveGroupConfigurations(groups: GroupConfiguration[]) {
  const groupsCopy: GroupConfiguration[] = JSON.parse(
    JSON.stringify(toRawDeep(groups)),
  )

  for (const group of groupsCopy) {
    // If there are no more conflicts, get rid of the conflict marker

    if (!conflictManager.hasMarker(group.title)) continue

    const titleWithoutConflictMarker = conflictManager.withoutMarker(
      group.title,
    )

    if (groupsCopy.some(group => group.title === titleWithoutConflictMarker))
      continue

    group.title = titleWithoutConflictMarker
  }

  // In browser environment (dev, testing), don't use compression
  const shouldCompress = typeof chrome.storage !== 'undefined'

  // Since 0.0.19, groups are serialized and compressed to avoid storage size limits
  // There has been an oversight that led to this function being uncompressed,
  // this has been fixed in 0.0.20.
  const saveableGroupsCopy = shouldCompress
    ? lzma.compressBase64(JSON.stringify(groupsCopy))
    : groupsCopy

  await writeStorage('groups', saveableGroupsCopy, 'sync')
}

/**
 * Create a predicate function for a given group configuration which matches
 * another group configuration if it has the same title and color
 */
export function createGroupConfigurationMatcher(
  group: Partial<Pick<GroupConfiguration, 'title' | 'color'>>,
) {
  return (tabGroup: Partial<Pick<GroupConfiguration, 'title' | 'color'>>) =>
    tabGroup.color === group.color &&
    (tabGroup.title === group.title ||
      // Either side may be a live tab group carrying a tab count suffix,
      // e.g. "News (3)", depending on how the matcher is used
      (tabGroup.title !== undefined &&
        group.title !== undefined &&
        (stripTabCount(tabGroup.title) === group.title ||
          stripTabCount(group.title) === tabGroup.title)))
}

/**
 * Merge imported group configurations into existing ones.
 * Groups with the same title & color are combined (their patterns are united),
 * all others are appended with fresh IDs so they can never clash.
 */
export function mergeGroupConfigurations(
  existing: GroupConfiguration[],
  incoming: GroupConfiguration[],
): { groups: GroupConfiguration[]; added: number; merged: number } {
  const groups: GroupConfiguration[] = JSON.parse(JSON.stringify(existing))
  let added = 0
  let merged = 0

  for (const group of incoming) {
    const title = conflictManager.withoutMarker(group.title)
    const target = groups.find(
      candidate =>
        conflictManager.withoutMarker(candidate.title) === title &&
        candidate.color === group.color,
    )

    if (target) {
      const before = target.matchers.length
      target.matchers = [...new Set([...target.matchers, ...group.matchers])]
      if (target.matchers.length > before) merged++
    } else {
      groups.push({
        ...JSON.parse(JSON.stringify(group)),
        title,
        id: crypto.randomUUID(),
      })
      added++
    }
  }

  return { groups, added, merged }
}
