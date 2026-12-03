<script setup lang="ts">
import { onKeyStroke, until, useTitle } from '@vueuse/core'
import { destr } from 'destr'
import { computed, inject, nextTick, onMounted, ref, watch } from 'vue'
import Draggable from 'vuedraggable'

import GroupCard from './components/Manager/GroupCard.vue'
import BehaviorDialog from './components/Manager/BehaviorDialog.vue'
import ImportOriginalDialog from './components/Manager/ImportOriginalDialog.vue'
import WindowsPanel from './components/Manager/WindowsPanel.vue'
import Snackbar from './components/Snackbar.vue'
import Layout from './Layout.vue'

import {
  useGroupConfigurations,
  useStorage,
  useSyncedCopy,
} from '@/composables'
import {
  liveWindowsSupported,
  moveTabGroupsToNewWindow,
  moveTabGroupsToWindow,
  useLiveWindows,
} from '@/composables/use-live-windows'
import * as conflictManager from '@/util/conflict-manager'
import {
  createGroupConfigurationMatcher,
  defaultSaveOptions,
  mergeGroupConfigurations,
  saveGroupConfigurations,
} from '@/util/group-configurations'
import { isExtensionWorker } from '@/util/helpers'
import {
  findOriginalExtension,
  originalImportSupported,
  setOriginalEnabled,
} from '@/util/original-extension'
import {
  compileGroups,
  findMatch,
  patternFromUrl,
  type MatchResult,
} from '@/util/match'
import { getPatternPresets } from '@/util/presets'
import { colors } from '@/util/resources'
import { GroupConfigurationSchemas } from '@/util/schemas'
import type { GroupConfiguration, Translation } from '@/util/types'

const msg = inject<Translation>('msg')!

useTitle(msg.managerPageTitle)

// ----- Configuration state -----

const groups = useGroupConfigurations()
const groupsCopy = useSyncedCopy(groups.data, value => {
  // oxlint-disable-next-line @typescript-eslint/no-floating-promises
  saveGroupConfigurations(value)
})

const compiled = computed(() => compileGroups(groupsCopy.value))

const conflictingIds = computed(() => {
  const ids = new Set<string>()
  for (const group of groupsCopy.value) {
    const matches = createGroupConfigurationMatcher({
      title: conflictManager.withoutMarker(group.title),
      color: group.color,
    })
    const duplicates = groupsCopy.value.filter(other =>
      matches({
        title: conflictManager.withoutMarker(other.title),
        color: other.color,
      }),
    )
    if (duplicates.length > 1) ids.add(group.id)
  }
  return ids
})

const totalPatterns = computed(() =>
  groupsCopy.value.reduce((sum, group) => sum + group.matchers.length, 0),
)

// ----- Live browser state -----

const live = useLiveWindows()
const allTabs = computed(() => live.windows.value.flatMap(window => window.tabs))
const allTabGroups = computed(() =>
  live.windows.value.flatMap(window => window.groups),
)

/** URL → match, computed once per change instead of per render */
const matchByUrl = computed(() => {
  const map = new Map<string, MatchResult | undefined>()
  for (const tab of allTabs.value) {
    if (tab.url && !map.has(tab.url)) {
      map.set(tab.url, findMatch(compiled.value, tab.url))
    }
  }
  return map
})
const matchFor = (url: string | undefined) =>
  url ? matchByUrl.value.get(url) : undefined

const statsByGroup = computed(() => {
  const stats = new Map<
    string,
    { tabs: number; patterns: Record<string, number>; tabGroupIds: number[] }
  >()
  for (const group of groupsCopy.value) {
    const predicate = createGroupConfigurationMatcher(group)
    stats.set(group.id, {
      tabs: 0,
      patterns: {},
      tabGroupIds: allTabGroups.value.filter(predicate).map(({ id }) => id),
    })
  }
  for (const tab of allTabs.value) {
    if (tab.pinned) continue
    const match = matchFor(tab.url)
    if (!match) continue
    const entry = stats.get(match.group.id)
    if (!entry) continue
    entry.tabs++
    entry.patterns[match.pattern] = (entry.patterns[match.pattern] ?? 0) + 1
  }
  return stats
})

const groupedTabCount = computed(() => {
  let count = 0
  for (const stat of statsByGroup.value.values()) count += stat.tabs
  return count
})

/** Distinct hosts of open tabs that aren't covered by any rule yet */
const suggestions = computed(() => {
  const hosts = new Set<string>()
  for (const tab of allTabs.value) {
    if (matchFor(tab.url)) continue
    const pattern = patternFromUrl(tab.url)
    if (pattern) hosts.add(pattern)
  }
  return [...hosts].sort()
})

// ----- Search & UI state -----

const search = ref('')
const searchInput = ref<HTMLInputElement>()

const filteredGroups = computed(() => {
  const query = search.value.trim().toLowerCase()
  if (!query) return groupsCopy.value
  return groupsCopy.value.filter(
    group =>
      group.title.toLowerCase().includes(query) ||
      group.color.includes(query) ||
      group.matchers.some(matcher => matcher.toLowerCase().includes(query)),
  )
})

const collapsedState = useStorage<string[]>('managerCollapsed', [], {
  storage: 'local',
})
const collapsed = computed(() => new Set(collapsedState.data.value))
function toggleCollapsed(id: string) {
  collapsedState.data.value = collapsed.value.has(id)
    ? collapsedState.data.value.filter(other => other !== id)
    : [...collapsedState.data.value, id]
}
function setAllCollapsed(value: boolean) {
  collapsedState.data.value = value ? groupsCopy.value.map(({ id }) => id) : []
}

const showWindows = useStorage<boolean>('managerShowWindows', true, {
  storage: 'local',
})

// ----- URL tester -----

const testUrl = ref('')
const testResult = computed(() => {
  let url = testUrl.value.trim()
  if (!url) return null
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`
  return { url, match: findMatch(compiled.value, url) }
})

// ----- Group operations -----

const cardRefs: Record<string, InstanceType<typeof GroupCard> | null> = {}

function updateGroup(updated: GroupConfiguration) {
  const index = groupsCopy.value.findIndex(group => group.id === updated.id)
  if (index !== -1) groupsCopy.value[index] = updated
}

function nextColor(): GroupConfiguration['color'] {
  const used = new Set(groupsCopy.value.map(group => group.color))
  return (
    colors.find(color => color !== 'grey' && !used.has(color)) ??
    colors[groupsCopy.value.length % colors.length]
  )
}

async function addGroup(partial: Partial<GroupConfiguration> = {}) {
  const id = crypto.randomUUID()
  search.value = ''
  groupsCopy.value.push({
    id,
    title: '',
    color: nextColor(),
    matchers: [],
    options: defaultSaveOptions(),
    ...partial,
  })
  await nextTick()
  scrollToGroup(id)
  if (partial.title) cardRefs[id]?.focusPatterns()
  else await cardRefs[id]?.focusTitle()
}

function addLocalNetworkGroup() {
  const preset = getPatternPresets(msg).find(
    ({ id }) => id === 'local-network',
  )!
  // oxlint-disable-next-line @typescript-eslint/no-floating-promises
  addGroup({
    title: msg.presetLocalNetworkGroupTitle,
    color: 'cyan',
    matchers: [...preset.patterns],
  })
}

function duplicateGroup(group: GroupConfiguration) {
  const index = groupsCopy.value.findIndex(({ id }) => id === group.id)
  const copy: GroupConfiguration = {
    ...JSON.parse(JSON.stringify(group)),
    id: crypto.randomUUID(),
    title: `${conflictManager.withoutMarker(group.title)} ${msg.managerCopySuffix}`.trim(),
  }
  groupsCopy.value.splice(index + 1, 0, copy)
}

const undoStack: Array<() => void> = []
const showDeletedSnackbar = ref(false)

function deleteGroup(group: GroupConfiguration) {
  const index = groupsCopy.value.findIndex(({ id }) => id === group.id)
  if (index === -1) return
  const [removed] = groupsCopy.value.splice(index, 1)
  undoStack.push(() => {
    groupsCopy.value.splice(index, 0, removed)
    // oxlint-disable-next-line @typescript-eslint/no-floating-promises
    nextTick(() => scrollToGroup(removed.id))
  })
  showDeletedSnackbar.value = true
}

function undo() {
  undoStack.pop()?.()
  showDeletedSnackbar.value = false
}

function scrollToGroup(id: string) {
  const element = document.querySelector<HTMLElement>(
    `[data-group-id="${CSS.escape(id)}"]`,
  )
  if (!element) return
  element.scrollIntoView({ behavior: 'smooth', block: 'center' })
  element.classList.remove('flash')
  void element.offsetWidth
  element.classList.add('flash')
}

function showGroup(id: string) {
  search.value = ''
  if (collapsed.value.has(id)) toggleCollapsed(id)
  // oxlint-disable-next-line @typescript-eslint/no-floating-promises
  nextTick(() => scrollToGroup(id))
}

// ----- Window operations -----

const errorMessage = ref('')
const infoMessage = ref('')

async function runWindowAction(action: () => Promise<unknown>) {
  try {
    await action()
  } catch (error) {
    console.error(error)
    errorMessage.value = String((error as Error)?.message ?? error)
  }
}

function gatherToNewWindow(group: GroupConfiguration) {
  const ids = statsByGroup.value.get(group.id)?.tabGroupIds ?? []
  // oxlint-disable-next-line @typescript-eslint/no-floating-promises
  runWindowAction(() => moveTabGroupsToNewWindow(ids))
}

function gatherToCurrentWindow(group: GroupConfiguration) {
  const ids = statsByGroup.value.get(group.id)?.tabGroupIds ?? []
  // oxlint-disable-next-line @typescript-eslint/no-floating-promises
  runWindowAction(async () => {
    const current = await chrome.windows.getCurrent()
    await moveTabGroupsToWindow(ids, current.id!)
  })
}

const regrouping = ref(false)
async function regroupAll() {
  if (!isExtensionWorker) return
  regrouping.value = true
  try {
    await chrome.runtime.sendMessage('regroup')
    infoMessage.value = msg.managerRegroupDone
  } catch (error) {
    errorMessage.value = String(error)
  } finally {
    regrouping.value = false
  }
}

// Firefox can't open about:addons via tabs.create, but offers a dedicated API
const openShortcutSettings = (
  globalThis.chrome?.commands as { openShortcutSettings?: () => Promise<void> }
)?.openShortcutSettings
const canOpenShortcuts =
  isExtensionWorker && (__TARGET__ !== 'gecko' || !!openShortcutSettings)

function openShortcuts() {
  const result = openShortcutSettings
    ? openShortcutSettings()
    : chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })
  Promise.resolve(result).catch(error => {
    errorMessage.value = String(error)
  })
}

function reloadExtension() {
  // oxlint-disable-next-line @typescript-eslint/no-floating-promises
  chrome.runtime.sendMessage('reload')
}

// ----- Import / export -----

function exportConfiguration() {
  const data = JSON.stringify(groupsCopy.value, null, 2)
  const url = URL.createObjectURL(
    new Blob([data], { type: 'application/json' }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = `auto-group-tabs-${new Date().toISOString().slice(0, 10)}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

const importInput = ref<HTMLInputElement>()
const importMode = ref<'replace' | 'append'>('append')

function pickImport(mode: 'replace' | 'append') {
  importMode.value = mode
  importInput.value?.click()
}

async function applyImport(file: File, mode: 'replace' | 'append') {
  const parsed = GroupConfigurationSchemas.safeParse(destr(await file.text()))
  if (!parsed.success) {
    console.error(parsed.error)
    errorMessage.value = msg.importFormatError
    return
  }

  if (mode === 'replace') {
    groupsCopy.value = parsed.data
    infoMessage.value = msg.importSuccess
  } else {
    // Groups with the same title & color are combined, others are appended
    const { groups, added, merged } = mergeGroupConfigurations(
      groupsCopy.value,
      parsed.data,
    )
    groupsCopy.value = groups
    infoMessage.value = msg.originalImportResult
      .replace('%a', String(added))
      .replace('%m', String(merged))
  }
}

async function importFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) await applyImport(file, importMode.value)
}

// Exported files (also from the original extension) can be dropped anywhere
const fileDragOver = ref(false)
function isFileDrag(event: DragEvent) {
  return !!event.dataTransfer?.types.includes('Files')
}
function onPageDragOver(event: DragEvent) {
  if (!isFileDrag(event) || showImportOriginal.value) return
  event.preventDefault()
  fileDragOver.value = true
}
function onPageDrop(event: DragEvent) {
  fileDragOver.value = false
  if (!isFileDrag(event) || showImportOriginal.value) return
  event.preventDefault()
  const file = event.dataTransfer!.files[0]
  // oxlint-disable-next-line @typescript-eslint/no-floating-promises
  if (file) applyImport(file, 'append')
}

// ----- Hand-over from the original extension -----

const showImportOriginal = ref(false)
const showBehavior = ref(false)
const activeOriginal = ref<chrome.management.ExtensionInfo>()
const originalBannerDismissed = useStorage<boolean>(
  'managerOriginalBannerDismissed',
  false,
  { storage: 'local' },
)

/** Detect the original (only possible once the permission was granted) */
async function checkOriginal() {
  if (!originalImportSupported || !isExtensionWorker) return
  try {
    const original = await findOriginalExtension()
    activeOriginal.value = original?.enabled ? original : undefined
  } catch (error) {
    console.error('Could not look for the original extension:', error)
  }
}

async function disableActiveOriginal() {
  if (!activeOriginal.value) return
  try {
    await setOriginalEnabled(activeOriginal.value.id, false)
    activeOriginal.value = undefined
  } catch (error) {
    errorMessage.value = String(error)
  }
}

onMounted(checkOriginal)

// The permission may have just been granted, or the original toggled
watch(showImportOriginal, isShown => {
  // oxlint-disable-next-line @typescript-eslint/no-floating-promises
  if (!isShown) checkOriginal()
})

// ----- Keyboard shortcuts -----

function isTyping(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  return !!target?.closest('input, textarea, [contenteditable]')
}

onKeyStroke('/', event => {
  if (isTyping(event)) return
  event.preventDefault()
  searchInput.value?.focus()
})
onKeyStroke(['k', 'K'], event => {
  if (!(event.metaKey || event.ctrlKey)) return
  event.preventDefault()
  searchInput.value?.focus()
})
onKeyStroke(['n', 'N'], event => {
  if (isTyping(event) || event.metaKey || event.ctrlKey || event.altKey) return
  event.preventDefault()
  // oxlint-disable-next-line @typescript-eslint/no-floating-promises
  addGroup()
})

// ----- Deep links from the popup -----

const scrollToGroupRequest = useStorage('scrollToGroup', '', {
  storage: 'local',
})

onMounted(async () => {
  await until(groups.loaded).toBeTruthy()
  await until(scrollToGroupRequest.loaded).toBeTruthy()

  const handle = (id: string) => {
    if (!id) return
    scrollToGroupRequest.data.value = ''
    setTimeout(() => showGroup(id), 150)
  }

  handle(scrollToGroupRequest.data.value)
  watch(scrollToGroupRequest.data, handle)
})

const shortcutHint = navigator.platform.includes('Mac') ? '⌘K' : 'Ctrl+K'
</script>

<template>
  <Layout>
    <div
      class="manager"
      :class="{ 'file-drag-over': fileDragOver }"
      @dragover="onPageDragOver"
      @dragleave.self="fileDragOver = false"
      @drop="onPageDrop"
    >
      <header class="app-bar">
        <div class="brand">
          <img src="/icons/icon48.png" alt="" class="brand-icon" />
          <div>
            <h1 class="brand-title">{{ msg.appName }}</h1>
            <p class="brand-subtitle">
              {{
                msg.managerSummary
                  .replace('%g', String(groupsCopy.length))
                  .replace('%p', String(totalPatterns))
                  .replace('%t', String(groupedTabCount))
              }}
            </p>
          </div>
        </div>

        <label class="search">
          <v-icon icon="mdi-magnify" size="20" />
          <input
            ref="searchInput"
            v-model="search"
            type="search"
            :placeholder="msg.managerSearchPlaceholder"
            :aria-label="msg.managerSearchPlaceholder"
            @keydown.escape="(search = ''), ($event.target as HTMLElement).blur()"
          />
          <kbd v-if="!search">{{ shortcutHint }}</kbd>
        </label>

        <div class="toolbar-actions">
          <v-btn
            v-if="liveWindowsSupported"
            variant="text"
            color="neutral"
            :prepend-icon="showWindows.data.value ? 'mdi-dock-right' : 'mdi-monitor-multiple'"
            @click="showWindows.data.value = !showWindows.data.value"
          >
            {{ showWindows.data.value ? msg.managerHideWindows : msg.managerShowWindows }}
          </v-btn>

          <v-btn
            variant="text"
            color="neutral"
            prepend-icon="mdi-tune-variant"
            class="behavior-button"
            @click="showBehavior = true"
          >
            {{ msg.managerBehavior }}
          </v-btn>

          <v-btn
            v-if="isExtensionWorker"
            variant="text"
            color="neutral"
            prepend-icon="mdi-auto-fix"
            :loading="regrouping"
            :title="msg.managerRegroupHint"
            @click="regroupAll"
          >
            {{ msg.managerRegroup }}
          </v-btn>

          <v-menu location="bottom end">
            <template #activator="{ props: menuProps }">
              <v-btn
                v-bind="menuProps"
                variant="text"
                color="neutral"
                icon="mdi-dots-vertical"
                :aria-label="msg.managerMoreActions"
              />
            </template>
            <v-list density="compact" min-width="260">
              <v-list-item
                prepend-icon="mdi-download"
                :title="msg.buttonExport"
                @click="exportConfiguration"
              />
              <v-list-item
                prepend-icon="mdi-upload"
                :title="msg.managerImportAppend"
                @click="pickImport('append')"
              />
              <v-list-item
                prepend-icon="mdi-file-replace-outline"
                :title="msg.managerImportReplace"
                @click="pickImport('replace')"
              />
              <v-list-item
                v-if="originalImportSupported && isExtensionWorker"
                prepend-icon="mdi-swap-horizontal-bold"
                class="import-original-item"
                :title="msg.originalImportMenu"
                @click="showImportOriginal = true"
              />
              <v-divider />
              <v-list-item
                prepend-icon="mdi-tune-variant"
                class="behavior-item"
                :title="msg.managerBehavior"
                @click="showBehavior = true"
              />
              <v-list-item
                prepend-icon="mdi-arrow-collapse-vertical"
                :title="msg.managerCollapseAll"
                @click="setAllCollapsed(true)"
              />
              <v-list-item
                prepend-icon="mdi-arrow-expand-vertical"
                :title="msg.managerExpandAll"
                @click="setAllCollapsed(false)"
              />
              <template v-if="isExtensionWorker">
                <v-divider />
                <v-list-item
                  v-if="canOpenShortcuts"
                  prepend-icon="mdi-keyboard-outline"
                  :title="msg.managerShortcuts"
                  @click="openShortcuts"
                />
                <v-list-item
                  prepend-icon="mdi-restart"
                  :title="msg.settingsForceReloadTitle"
                  :subtitle="msg.settingsForceReloadSubtitle"
                  @click="reloadExtension"
                />
              </template>
            </v-list>
          </v-menu>
          <input
            ref="importInput"
            type="file"
            accept="application/json,.json"
            hidden
            @change="importFile"
          />

          <v-btn
            class="new-group-button"
            prepend-icon="mdi-plus"
            :title="`${msg.buttonAddGroup} (N)`"
            @click="addGroup()"
          >
            {{ msg.buttonAddGroup }}
          </v-btn>
        </div>
      </header>

      <div class="content" :class="{ 'with-windows': liveWindowsSupported && showWindows.data.value }">
        <main class="rules">
          <section
            v-if="activeOriginal && !originalBannerDismissed.data.value"
            class="original-banner"
            role="status"
          >
            <v-icon icon="mdi-alert-circle-outline" size="22" />
            <span class="banner-text">{{ msg.originalBannerText }}</span>
            <v-btn size="small" variant="tonal" @click="showImportOriginal = true">
              {{ msg.originalBannerImport }}
            </v-btn>
            <v-btn size="small" variant="text" color="error" @click="disableActiveOriginal">
              {{ msg.originalImportDisable }}
            </v-btn>
            <v-btn
              size="small"
              variant="text"
              icon="mdi-close"
              :aria-label="msg.originalBannerDismiss"
              @click="originalBannerDismissed.data.value = true"
            />
          </section>

          <section class="tester" :aria-label="msg.managerTesterTitle">
            <v-icon icon="mdi-test-tube" size="20" class="tester-icon" />
            <input
              v-model="testUrl"
              type="url"
              spellcheck="false"
              :placeholder="msg.managerTesterPlaceholder"
              :aria-label="msg.managerTesterPlaceholder"
            />
            <div v-if="testResult" class="tester-result" aria-live="polite">
              <template v-if="testResult.match">
                <v-icon icon="mdi-arrow-right" size="16" />
                <button
                  type="button"
                  class="tester-group"
                  :style="{
                    '--accent': `var(--group-${testResult.match.group.color})`,
                    '--on-accent': `var(--group-${testResult.match.group.color}-foreground, var(--group-foreground))`,
                  }"
                  @click="showGroup(testResult.match.group.id)"
                >
                  {{ testResult.match.group.title || msg.noGroupTitle }}
                </button>
                <span class="tester-via">
                  {{ msg.managerTesterVia }}
                  <code>{{ testResult.match.pattern }}</code>
                </span>
              </template>
              <span v-else class="tester-none">
                <v-icon icon="mdi-close-circle-outline" size="16" />
                {{ msg.managerTesterNoMatch }}
              </span>
            </div>
          </section>

          <div v-if="groups.loaded.value && groupsCopy.length === 0" class="empty-state">
            <div class="empty-illustration" aria-hidden="true">
              <span v-for="color in colors" :key="color" :style="{ background: `var(--group-${color})` }" />
            </div>
            <h2>{{ msg.managerEmptyTitle }}</h2>
            <p>{{ msg.managerEmptyText }}</p>
            <div class="empty-actions">
              <v-btn prepend-icon="mdi-plus" @click="addGroup()">
                {{ msg.managerEmptyCreate }}
              </v-btn>
              <v-btn variant="tonal" prepend-icon="mdi-lan" @click="addLocalNetworkGroup">
                {{ msg.managerEmptyLocalNetwork }}
              </v-btn>
              <v-btn
                v-if="originalImportSupported && isExtensionWorker"
                variant="tonal"
                prepend-icon="mdi-swap-horizontal-bold"
                @click="showImportOriginal = true"
              >
                {{ msg.originalImportMenu }}
              </v-btn>
            </div>
          </div>

          <template v-else>
            <p v-if="search && filteredGroups.length === 0" class="no-results">
              {{ msg.managerNoResults }}
            </p>
            <p v-else-if="groupsCopy.length > 1" class="list-hint">
              <v-icon icon="mdi-sort" size="15" />
              {{ search ? msg.managerSortDisabledHint : msg.managerPriorityExplanation }}
            </p>

            <Draggable
              v-model="groupsCopy"
              item-key="id"
              handle=".card-handle"
              :disabled="!!search"
              :animation="180"
              ghost-class="card-ghost"
              class="group-grid"
            >
              <template #item="{ element: group, index }">
                <GroupCard
                  v-show="filteredGroups.includes(group)"
                  :ref="(component: any) => (cardRefs[group.id] = component)"
                  :group="group"
                  :priority="index + 1"
                  :conflicting="conflictingIds.has(group.id)"
                  :open-tab-count="statsByGroup.get(group.id)?.tabs ?? 0"
                  :open-tab-group-count="statsByGroup.get(group.id)?.tabGroupIds.length ?? 0"
                  :pattern-counts="statsByGroup.get(group.id)?.patterns ?? {}"
                  :suggestions="suggestions"
                  :collapsed="collapsed.has(group.id)"
                  :draggable="!search && groupsCopy.length > 1"
                  :highlight-pattern="testResult?.match?.group.id === group.id ? testResult?.match?.pattern : undefined"
                  :live-supported="liveWindowsSupported"
                  @update="updateGroup"
                  @delete="deleteGroup(group)"
                  @duplicate="duplicateGroup(group)"
                  @toggle-collapsed="toggleCollapsed(group.id)"
                  @gather-new-window="gatherToNewWindow(group)"
                  @gather-current-window="gatherToCurrentWindow(group)"
                />
              </template>
            </Draggable>
          </template>
        </main>

        <aside v-if="liveWindowsSupported && showWindows.data.value" class="windows">
          <WindowsPanel
            :windows="live.windows.value"
            :match-for="matchFor"
            @error="errorMessage = $event"
            @show-group="showGroup"
          />
        </aside>
      </div>
    </div>

    <BehaviorDialog v-model="showBehavior" />

    <ImportOriginalDialog
      v-if="originalImportSupported && isExtensionWorker"
      v-model="showImportOriginal"
      v-model:groups="groupsCopy"
      @original-changed="checkOriginal"
    />

    <Snackbar v-model="showDeletedSnackbar">
      {{ msg.groupDeletedNotice }}
      <template #actions>
        <v-btn @click="undo">{{ msg.undo }}</v-btn>
      </template>
    </Snackbar>

    <v-snackbar
      :model-value="!!errorMessage"
      color="error"
      @update:model-value="errorMessage = ''"
    >
      {{ errorMessage }}
    </v-snackbar>

    <Snackbar :model-value="!!infoMessage" @update:model-value="infoMessage = ''">
      {{ infoMessage }}
    </Snackbar>
  </Layout>
</template>


<style scoped>
.manager {
  --page-background: color-mix(in srgb, var(--dimmed-background) 70%, var(--background));

  width: 100%;
  min-height: 100vh;
  background: var(--page-background);
}

.app-bar {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 24px;
  background: color-mix(in srgb, var(--background) 85%, transparent);
  backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--super-dimmed);
  flex-wrap: wrap;
}

.brand {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-right: 8px;
}

.brand-icon {
  width: 36px;
  height: 36px;
}

.brand-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.2;
}

.brand-subtitle {
  margin: 0;
  font-size: 12.5px;
  color: var(--dimmed);
}

.search {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 220px;
  max-width: 520px;
  height: 40px;
  padding: 0 12px;
  border-radius: 20px;
  background: rgb(var(--v-theme-text-field-background));
  border: 1.5px solid transparent;
  color: var(--dimmed);
  transition: border-color 120ms;

  &:focus-within {
    border-color: rgb(var(--v-theme-primary));
  }

  input {
    flex: 1;
    min-width: 0;
    height: 100%;
    color: var(--foreground);
    outline: none;
  }

  kbd {
    padding: 1px 6px;
    border-radius: 5px;
    font-family: inherit;
    font-size: 11px;
    border: 1px solid var(--super-dimmed);
  }
}

.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.new-group-button {
  margin-left: 8px;
}

.content {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 24px;
  max-width: 1680px;
  margin: 0 auto;
  padding: 20px 24px 80px;

  &.with-windows {
    @media (min-width: 1100px) {
      grid-template-columns: minmax(0, 1fr) 380px;
    }
  }
}

.rules {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.windows {
  @media (min-width: 1100px) {
    position: sticky;
    top: 84px;
    max-height: calc(100vh - 100px);
    overflow-y: auto;
    padding-right: 4px;
  }
}

.original-banner {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 14px;
  color: rgb(var(--v-theme-on-surface));
  background: color-mix(in srgb, rgb(var(--v-theme-warning)) 16%, var(--background));
  border: 1px solid color-mix(in srgb, rgb(var(--v-theme-warning)) 45%, transparent);

  .banner-text {
    flex: 1;
    min-width: 240px;
    font-size: 13.5px;
  }
}

.manager.file-drag-over {
  outline: 3px dashed rgb(var(--v-theme-primary));
  outline-offset: -8px;
}

.tester {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 8px 14px;
  border-radius: 14px;
  background: var(--background);
  border: 1px solid var(--super-dimmed);

  .tester-icon {
    color: var(--dimmed);
  }

  input {
    flex: 1;
    min-width: 240px;
    height: 34px;
    font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
    font-size: 13px;
    outline: none;
  }
}

.tester-result {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.tester-group {
  height: 26px;
  padding: 0 10px;
  border-radius: 7px;
  font-weight: 500;
  color: var(--on-accent);
  background: var(--accent);
}

.tester-via {
  color: var(--dimmed);

  code {
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--super-dimmed);
    color: var(--foreground);
  }
}

.tester-none {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--dimmed);
}

.list-hint,
.no-results {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 12.5px;
  color: var(--dimmed);
}

.group-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 16px;
  align-items: start;
}

.card-ghost {
  opacity: 0.4;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 64px 24px;
  text-align: center;
  border-radius: 20px;
  background: var(--background);
  border: 1px solid var(--super-dimmed);

  h2 {
    margin: 12px 0 0;
    font-size: 20px;
    font-weight: 600;
  }

  p {
    max-width: 520px;
    margin: 0;
    color: var(--dimmed);
    line-height: 1.5;
  }
}

.empty-illustration {
  display: flex;
  gap: 6px;

  span {
    width: 34px;
    height: 12px;
    border-radius: 6px;
  }
}

.empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 16px;
}
</style>
