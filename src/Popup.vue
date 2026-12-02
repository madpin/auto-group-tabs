<script lang="ts" setup>
import { onKeyStroke, until, useStorage as useLocalStorage } from '@vueuse/core'
import { computed, inject, nextTick, onMounted, ref, watch } from 'vue'

import Layout from './Layout.vue'

import { useGroupConfigurations } from '@/composables'
import * as conflictManager from '@/util/conflict-manager'
import {
  defaultSaveOptions,
  saveGroupConfigurations,
} from '@/util/group-configurations'
import { isExtensionWorker } from '@/util/helpers'
import { writeStorage } from '@/util/storage'
import { compileGroups, findMatch, isValidPattern } from '@/util/match'
import { generateMatcherRegex } from '@/util/matcher-regex'
import { colors } from '@/util/resources'
import {
  suggestGroupTitle,
  suggestPatterns,
  type PatternSuggestion,
} from '@/util/suggest-patterns'
import type { GroupConfiguration, Translation } from '@/util/types'

type Color = GroupConfiguration['color']

const msg = inject<Translation>('msg')!
const colorNames = inject<Record<string, string>>('colorNames')!

// ----- Current tab -----

type CurrentTab = Pick<chrome.tabs.Tab, 'url' | 'title' | 'favIconUrl'> & {
  groupId?: number
}

const tab = ref<CurrentTab>()
const tabGroup = ref<chrome.tabGroups.TabGroup>()
const openUrls = ref<string[]>([])
const ready = ref(false)

async function loadCurrentTab() {
  const params = new URL(location.href).searchParams

  if (!isExtensionWorker) {
    // Development: simulate the current tab via ?url=
    const url = params.get('url') ?? 'https://github.com/madpin/auto-group-tabs'
    tab.value = { url, title: params.get('title') ?? url }
    return
  }

  // ?tabId= allows targeting a specific tab (used by end-to-end tests)
  const tabId = Number(params.get('tabId'))
  const [current] = tabId
    ? [await chrome.tabs.get(tabId)]
    : await chrome.tabs.query({ active: true, lastFocusedWindow: true })
  tab.value = current

  const [allTabs, group] = await Promise.all([
    chrome.tabs.query({ windowType: 'normal' }),
    current && current.groupId >= 0
      ? chrome.tabGroups.get(current.groupId).catch(() => undefined)
      : undefined,
  ])
  openUrls.value = allTabs.flatMap(({ url }) => url ?? [])
  tabGroup.value = group
}

const url = computed(() => tab.value?.url ?? '')
const host = computed(() => {
  try {
    const parsed = new URL(url.value)
    return parsed.host || parsed.protocol
  } catch {
    return url.value
  }
})

// ----- Groups -----

const groups = useGroupConfigurations()
const compiled = computed(() => compileGroups(groups.data.value))
const currentMatch = computed(() =>
  url.value ? findMatch(compiled.value, url.value) : undefined,
)

/** The current tab's browser tab group, if it has no rule yet */
const unconfiguredTabGroup = computed(() => {
  const group = tabGroup.value
  if (!group) return undefined
  const configured = groups.data.value.some(
    config =>
      conflictManager.withoutMarker(config.title) === (group.title ?? '') &&
      config.color === group.color,
  )
  return configured ? undefined : group
})

// ----- Pattern scope -----

const suggestions = computed<PatternSuggestion[]>(() =>
  url.value ? suggestPatterns(url.value, msg) : [],
)
const selectedScope = ref<string>('')
const showAllScopes = ref(false)
const PRIMARY_SCOPES = 3

/** Show the most useful scopes first, the rest on demand */
const visibleSuggestions = computed(() => {
  if (showAllScopes.value) return suggestions.value
  const primary = suggestions.value.slice(0, PRIMARY_SCOPES)
  const selected = suggestions.value.find(({ id }) => id === selectedScope.value)
  return selected && !primary.includes(selected) ? [...primary, selected] : primary
})
const hiddenScopeCount = computed(
  () => suggestions.value.length - visibleSuggestions.value.length,
)
const customPattern = ref('')
const customInput = ref<HTMLInputElement>()

const selectedPatterns = computed<string[]>(() => {
  if (selectedScope.value === 'custom') {
    const value = customPattern.value.trim()
    return value ? [value] : []
  }
  return (
    suggestions.value.find(({ id }) => id === selectedScope.value)?.patterns ??
    []
  )
})

const customError = computed(() => {
  if (selectedScope.value !== 'custom' || !customPattern.value.trim()) return ''
  return isValidPattern(customPattern.value.trim())
    ? ''
    : customPattern.value.trim().startsWith('/')
      ? msg.invalidRegex
      : msg.invalidUrlPattern
})

/** How many open tabs a set of patterns covers */
function countMatches(patterns: string[]) {
  const regexes = patterns.flatMap(pattern => {
    try {
      return [generateMatcherRegex(pattern)]
    } catch {
      return []
    }
  })
  return openUrls.value.filter(openUrl =>
    regexes.some(regex => regex.test(openUrl)),
  ).length
}

const suggestionCounts = computed(() =>
  Object.fromEntries(
    suggestions.value.map(({ id, patterns }) => [id, countMatches(patterns)]),
  ),
)

async function selectCustom() {
  if (selectedScope.value !== 'custom' && !customPattern.value) {
    customPattern.value = selectedPatterns.value[0] ?? ''
  }
  selectedScope.value = 'custom'
  await nextTick()
  customInput.value?.focus()
}

// ----- Target group -----

const NEW = '__new__'
const selectedGroupId = ref<string>('')
const newTitle = ref('')
const newColor = ref<Color>('blue')
const newTitleInput = ref<HTMLInputElement>()

const lastUsedGroup = useLocalStorage('popupLastGroup', '')

const isNew = computed(() => selectedGroupId.value === NEW)
const targetGroup = computed(() =>
  groups.data.value.find(({ id }) => id === selectedGroupId.value),
)
const targetColor = computed<Color>(() =>
  isNew.value ? newColor.value : (targetGroup.value?.color ?? 'blue'),
)

function nextFreeColor(): Color {
  const used = new Set(groups.data.value.map(({ color }) => color))
  return (
    colors.find(color => color !== 'grey' && !used.has(color)) ??
    colors[groups.data.value.length % colors.length]
  )
}

async function startNewGroup(prefill?: { title: string; color: Color }) {
  selectedGroupId.value = NEW
  newTitle.value = prefill?.title ?? suggestGroupTitle(url.value, msg)
  newColor.value = prefill?.color ?? nextFreeColor()
  await nextTick()
  newTitleInput.value?.focus()
  newTitleInput.value?.select()
}

const newTitleConflict = computed(
  () =>
    isNew.value &&
    groups.data.value.some(
      config =>
        conflictManager.withoutMarker(config.title) === newTitle.value.trim() &&
        config.color === newColor.value,
    ),
)

// ----- Conflicts & result preview -----

/** Groups that already contain one of the selected patterns */
const existingOwner = computed(() =>
  groups.data.value.find(group =>
    selectedPatterns.value.some(pattern => group.matchers.includes(pattern)),
  ),
)

const alreadyInTarget = computed(
  () =>
    !!existingOwner.value &&
    !isNew.value &&
    existingOwner.value.id === selectedGroupId.value &&
    selectedPatterns.value.every(pattern =>
      targetGroup.value?.matchers.includes(pattern),
    ),
)

const canSave = computed(
  () =>
    selectedPatterns.value.length > 0 &&
    !customError.value &&
    !alreadyInTarget.value &&
    (isNew.value ? !newTitleConflict.value : !!targetGroup.value),
)

const buttonLabel = computed(() => {
  if (!isNew.value && !targetGroup.value) return msg.popupChooseGroup
  if (alreadyInTarget.value) return msg.popupAlreadyAdded
  if (isNew.value) {
    return msg.popupCreateAndAdd.replace(
      '%s',
      newTitle.value.trim() || msg.managerUntitledGroup,
    )
  }
  if (existingOwner.value && existingOwner.value.id !== selectedGroupId.value) {
    return msg.popupMoveTo.replace(
      '%s',
      targetGroup.value?.title || msg.noGroupTitle,
    )
  }
  return msg.popupAddTo.replace('%s', targetGroup.value?.title || msg.noGroupTitle)
})

// ----- Saving -----

type Result = {
  title: string
  color: Color
  patterns: string[]
  previous: GroupConfiguration[]
  /** A higher-priority group still wins for the current URL */
  shadowedBy?: GroupConfiguration
}
const result = ref<Result>()
const saving = ref(false)

async function save() {
  if (!canSave.value || saving.value) return
  saving.value = true

  const previous: GroupConfiguration[] = JSON.parse(
    JSON.stringify(groups.data.value),
  )
  const patterns = selectedPatterns.value

  // Patterns live in exactly one group, remove them from others
  let next = previous.map(group => ({
    ...group,
    matchers: group.matchers.filter(pattern => !patterns.includes(pattern)),
  }))

  let targetId = selectedGroupId.value
  if (isNew.value) {
    targetId = crypto.randomUUID()
    next.push({
      id: targetId,
      title: newTitle.value.trim(),
      color: newColor.value,
      matchers: [],
      options: defaultSaveOptions(),
    })
  }

  next = next.map(group =>
    group.id === targetId
      ? { ...group, matchers: [...group.matchers, ...patterns] }
      : group,
  )

  try {
    await saveGroupConfigurations(next)
    lastUsedGroup.value = targetId

    const target = next.find(({ id }) => id === targetId)!
    const match = findMatch(compileGroups(next), url.value)
    result.value = {
      title: target.title,
      color: target.color,
      patterns,
      previous,
      shadowedBy:
        match && match.group.id !== targetId ? match.group : undefined,
    }
    scheduleClose()
  } finally {
    saving.value = false
  }
}

async function undo() {
  if (!result.value) return
  cancelClose()
  await saveGroupConfigurations(result.value.previous)
  result.value = undefined
}

// Close automatically after success, unless the user interacts
let closeTimer: ReturnType<typeof setTimeout> | undefined
function scheduleClose() {
  // Only real popups close themselves (not the page when opened in a tab)
  const isPopup =
    isExtensionWorker &&
    chrome.extension?.getViews?.({ type: 'popup' }).includes(window)
  if (!isPopup) return
  closeTimer = setTimeout(() => window.close(), 2_500)
}
function cancelClose() {
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = undefined
}

// ----- Navigation -----

async function openManager(groupId?: string) {
  // Ask the manager to scroll to the group; wait for the write to finish,
  // as closing the popup would cancel it
  if (groupId) await writeStorage('scrollToGroup', groupId, 'local')
  if (isExtensionWorker) {
    await chrome.runtime.openOptionsPage()
    window.close()
  } else {
    window.open('/manager.html')
  }
}

// ----- Initialization -----

onMounted(async () => {
  await Promise.all([loadCurrentTab(), until(groups.loaded).toBeTruthy()])

  selectedScope.value = suggestions.value[0]?.id ?? 'custom'

  // Pick the most likely target group
  const tabGroupConfig = tabGroup.value
    ? groups.data.value.find(
        config =>
          conflictManager.withoutMarker(config.title) ===
            (tabGroup.value!.title ?? '') &&
          config.color === tabGroup.value!.color,
      )
    : undefined
  const preferred =
    tabGroupConfig?.id ??
    currentMatch.value?.group.id ??
    groups.data.value.find(({ id }) => id === lastUsedGroup.value)?.id

  ready.value = true

  if (preferred) {
    selectedGroupId.value = preferred
  } else if (unconfiguredTabGroup.value) {
    await startNewGroup({
      title: unconfiguredTabGroup.value.title ?? '',
      color: unconfiguredTabGroup.value.color,
    })
  } else if (groups.data.value.length === 0) {
    await startNewGroup()
  }
})

watch(selectedScope, scope => {
  if (scope !== 'custom') customPattern.value = ''
})

// Enter saves, digits pick a group
onKeyStroke('Enter', event => {
  if (result.value) return
  event.preventDefault()
  // oxlint-disable-next-line @typescript-eslint/no-floating-promises
  save()
})
onKeyStroke(event => {
  if (result.value || !/^[1-9]$/.test(event.key)) return
  if ((event.target as HTMLElement)?.closest('input')) return
  const group = groups.data.value[Number(event.key) - 1]
  if (group) selectedGroupId.value = group.id
})

const accent = (color: Color) => ({
  '--accent': `var(--group-${color})`,
  '--on-accent': `var(--group-${color}-foreground, var(--group-foreground))`,
})
</script>

<template>
  <Layout>
    <div class="popup" :style="accent(targetColor)" @pointerdown="cancelClose">
      <!-- Header: the current page -->
      <header class="page">
        <img
          v-if="tab?.favIconUrl"
          :src="tab.favIconUrl"
          class="favicon"
          alt=""
        />
        <v-icon v-else icon="mdi-web" size="20" class="favicon" />
        <div class="page-text">
          <div class="page-title">{{ tab?.title || host }}</div>
          <div class="page-host">{{ host }}</div>
        </div>
        <button
          type="button"
          class="icon-button"
          :title="msg.popupOpenManager"
          :aria-label="msg.popupOpenManager"
          @click="openManager()"
        >
          <v-icon icon="mdi-view-dashboard-outline" size="20" />
        </button>
      </header>

      <div v-if="!ready" class="loading">
        <v-progress-circular indeterminate size="22" width="2" />
      </div>

      <!-- Success -->
      <section v-else-if="result" class="result" role="status">
        <div class="result-icon" :style="accent(result.color)">
          <v-icon icon="mdi-check" size="28" />
        </div>
        <p class="result-text">
          <code>{{ result.patterns[0] }}</code>
          {{ msg.popupAddedTo }}
          <span class="group-chip" :style="accent(result.color)">
            {{ result.title || msg.noGroupTitle }}
          </span>
        </p>
        <p v-if="result.shadowedBy" class="warning">
          <v-icon icon="mdi-alert-outline" size="16" />
          {{
            msg.popupShadowed.replace(
              '%s',
              result.shadowedBy.title || msg.noGroupTitle,
            )
          }}
        </p>
        <div class="result-actions">
          <button type="button" class="text-button" @click="undo">
            <v-icon icon="mdi-undo" size="16" />
            {{ msg.undo }}
          </button>
          <button
            type="button"
            class="text-button"
            @click="openManager(lastUsedGroup)"
          >
            <v-icon icon="mdi-pencil-outline" size="16" />
            {{ msg.popupEditInManager }}
          </button>
        </div>
      </section>

      <template v-else>
        <!-- Current state -->
        <div v-if="currentMatch" class="status">
          <v-icon icon="mdi-check-circle" size="16" />
          {{ msg.popupCurrentlyIn }}
          <button
            type="button"
            class="group-chip"
            :style="accent(currentMatch.group.color)"
            :title="msg.popupEditInManager"
            @click="openManager(currentMatch.group.id)"
          >
            {{ currentMatch.group.title || msg.noGroupTitle }}
          </button>
          <span class="status-via">
            {{ msg.managerTesterVia }} <code>{{ currentMatch.pattern }}</code>
          </span>
        </div>

        <!-- Step 1: which pages -->
        <section class="section">
          <h2 class="section-title">{{ msg.popupWhichPages }}</h2>
          <div class="scopes" role="radiogroup" :aria-label="msg.popupWhichPages">
            <button
              v-for="suggestion in visibleSuggestions"
              :key="suggestion.id"
              type="button"
              role="radio"
              class="scope"
              :class="{ selected: selectedScope === suggestion.id }"
              :aria-checked="selectedScope === suggestion.id"
              :data-scope="suggestion.id"
              @click="selectedScope = suggestion.id"
            >
              <span class="radio" />
              <span class="scope-text">
                <code class="scope-pattern">{{ suggestion.patterns[0] }}</code>
                <span class="scope-label">{{ suggestion.label }}</span>
              </span>
              <span
                v-if="suggestionCounts[suggestion.id] > 1"
                class="scope-count"
                :title="msg.popupOpenTabsMatched"
              >
                {{ suggestionCounts[suggestion.id] }}
                <v-icon icon="mdi-tab" size="12" />
              </span>
            </button>

            <button
              v-if="!showAllScopes && selectedScope !== 'custom'"
              type="button"
              class="more-scopes"
              @click="showAllScopes = true"
            >
              <v-icon icon="mdi-chevron-down" size="16" />
              {{
                hiddenScopeCount > 0
                  ? msg.popupMoreScopes.replace('%d', String(hiddenScopeCount))
                  : msg.popupCustomScope
              }}
            </button>

            <div
              v-else
              class="scope custom"
              :class="{ selected: selectedScope === 'custom', invalid: customError }"
              role="radio"
              :aria-checked="selectedScope === 'custom'"
              @click="selectCustom"
            >
              <span class="radio" />
              <input
                ref="customInput"
                v-model="customPattern"
                class="custom-input"
                spellcheck="false"
                :placeholder="msg.popupCustomPattern"
                :aria-label="msg.popupCustomPattern"
                @focus="selectCustom"
              />
            </div>
            <p v-if="customError" class="error">{{ customError }}</p>
          </div>
        </section>

        <!-- Step 2: which group -->
        <section class="section">
          <h2 class="section-title">{{ msg.popupWhichGroup }}</h2>
          <div class="groups" role="radiogroup" :aria-label="msg.popupWhichGroup">
            <button
              v-for="(group, index) in groups.data.value"
              :key="group.id"
              type="button"
              role="radio"
              class="group-pill"
              :class="{ selected: selectedGroupId === group.id }"
              :aria-checked="selectedGroupId === group.id"
              :style="accent(group.color)"
              :title="index < 9 ? `${index + 1}` : undefined"
              @click="selectedGroupId = group.id"
            >
              <span class="dot" />
              {{ conflictManager.withoutMarker(group.title) || msg.noGroupTitle }}
            </button>

            <button
              v-if="unconfiguredTabGroup && !isNew"
              type="button"
              class="group-pill suggested"
              :style="accent(unconfiguredTabGroup.color)"
              @click="
                startNewGroup({
                  title: unconfiguredTabGroup.title ?? '',
                  color: unconfiguredTabGroup.color,
                })
              "
            >
              <v-icon icon="mdi-plus" size="14" />
              {{ unconfiguredTabGroup.title || msg.noGroupTitle }}
              <span class="pill-hint">{{ msg.popupThisTabGroup }}</span>
            </button>

            <button
              type="button"
              class="group-pill new"
              :class="{ selected: isNew }"
              :aria-checked="isNew"
              role="radio"
              @click="startNewGroup()"
            >
              <v-icon icon="mdi-plus" size="16" />
              {{ msg.popupNewGroup }}
            </button>
          </div>

          <!-- Inline new group form -->
          <div v-if="isNew" class="new-group" :style="accent(newColor)">
            <input
              ref="newTitleInput"
              v-model="newTitle"
              class="new-title"
              spellcheck="false"
              :placeholder="msg.groupTitlePlaceholder"
              :aria-label="msg.groupTitlePlaceholder"
            />
            <div class="swatches" role="radiogroup" :aria-label="msg.color">
              <button
                v-for="color in colors"
                :key="color"
                type="button"
                role="radio"
                class="swatch"
                :class="{ active: newColor === color }"
                :aria-checked="newColor === color"
                :aria-label="colorNames[color]"
                :title="colorNames[color]"
                :style="{ '--swatch': `var(--group-${color})` }"
                @click="newColor = color"
              />
            </div>
            <p v-if="newTitleConflict" class="error">
              {{ msg.duplicateGroupError }}
            </p>
          </div>
        </section>

        <p
          v-if="existingOwner && existingOwner.id !== selectedGroupId"
          class="hint"
        >
          <v-icon icon="mdi-information-outline" size="15" />
          {{
            msg.popupAlreadyIn.replace(
              '%s',
              existingOwner.title || msg.noGroupTitle,
            )
          }}
        </p>

        <button
          type="button"
          class="primary"
          :disabled="!canSave || saving"
          @click="save"
        >
          <v-icon
            :icon="alreadyInTarget ? 'mdi-check' : 'mdi-tab-plus'"
            size="18"
          />
          <span class="primary-label">{{ buttonLabel }}</span>
          <kbd v-if="canSave">↵</kbd>
        </button>
      </template>
    </div>
  </Layout>
</template>

<style scoped>
.popup {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 380px;
  padding: 14px 16px 16px;
}

.page {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: -14px -16px 0;
  padding: 12px 10px 12px 16px;
  background: color-mix(in srgb, var(--accent) 12%, var(--background));
  border-bottom: 1px solid var(--super-dimmed);
  transition: background-color 200ms;
}

.favicon {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
}

.page-text {
  flex: 1;
  min-width: 0;
}

.page-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13.5px;
  font-weight: 600;
}

.page-host {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--dimmed);
}

.icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  color: var(--dimmed);

  &:hover {
    color: var(--foreground);
    background: color-mix(in srgb, var(--foreground) 8%, transparent);
  }
}

.loading {
  display: flex;
  justify-content: center;
  padding: 40px;
}

.status {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12.5px;
  color: var(--dimmed);

  > .v-icon {
    color: rgb(var(--v-theme-success));
  }
}

.status-via code,
.result-text code {
  font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  font-size: 12px;
}

.section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.section-title {
  margin: 0;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--dimmed);
}

/* --- Scopes --- */

.scopes {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.scope {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 44px;
  padding: 6px 10px;
  border-radius: 10px;
  text-align: left;
  border: 1.5px solid transparent;
  cursor: pointer;
  transition:
    background-color 120ms,
    border-color 120ms;

  &:hover {
    background: color-mix(in srgb, var(--foreground) 5%, transparent);
  }

  &.selected {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, var(--background));
  }

  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  &.invalid.selected {
    border-color: rgb(var(--v-theme-error));
  }
}

.radio {
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 2px solid var(--blue-grey);
  transition:
    border-color 120ms,
    box-shadow 120ms;

  .selected & {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 3px var(--background), inset 0 0 0 8px var(--accent);
  }
}

.scope-text {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}

.scope-pattern {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  font-size: 12.5px;
  font-weight: 600;
}

.scope-label {
  font-size: 12px;
  color: var(--dimmed);
}

.scope-count {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 7px;
  border-radius: 9px;
  font-size: 11px;
  font-weight: 600;
  color: var(--dimmed);
  background: var(--super-dimmed);
}

.more-scopes {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 4px;
  height: 28px;
  padding: 0 10px 0 6px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 500;
  color: rgb(var(--v-theme-primary));

  &:hover {
    background: color-mix(in srgb, rgb(var(--v-theme-primary)) 10%, transparent);
  }
}

.custom-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  font-size: 12.5px;
  outline: none;

  &::placeholder {
    font-family: Roboto, system-ui, sans-serif;
    color: var(--dimmed);
  }
}

/* --- Groups --- */

.groups {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 168px;
  overflow-y: auto;
  padding: 2px;
}

.group-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  height: 32px;
  padding: 0 12px 0 10px;
  border-radius: 16px;
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border: 1.5px solid color-mix(in srgb, var(--accent, var(--blue-grey)) 45%, transparent);
  transition:
    background-color 120ms,
    color 120ms,
    transform 120ms;

  .dot {
    flex-shrink: 0;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--accent);
  }

  &:hover {
    background: color-mix(in srgb, var(--accent, var(--blue-grey)) 14%, transparent);
  }

  &.selected {
    color: var(--on-accent);
    background: var(--accent);
    border-color: var(--accent);

    .dot {
      background: var(--on-accent);
    }
  }

  &:focus-visible {
    outline: 2px solid var(--accent, var(--foreground));
    outline-offset: 2px;
  }

  &.new {
    --accent: var(--blue-grey);
    border-style: dashed;
    color: var(--dimmed);

    &.selected {
      color: var(--foreground);
      background: var(--super-dimmed);
      border-color: var(--blue-grey);
    }
  }

  &.suggested {
    border-style: dashed;
  }

  .pill-hint {
    font-size: 11px;
    font-weight: 400;
    opacity: 0.75;
  }
}

.new-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--accent) 10%, var(--background));
  border: 1.5px solid var(--accent);
}

.new-title {
  height: 36px;
  padding: 0 10px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 500;
  background: var(--background);
  outline: none;
  border: 1.5px solid var(--super-dimmed);

  &:focus {
    border-color: var(--accent);
  }
}

.swatches {
  display: flex;
  justify-content: space-between;
}

.swatch {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--swatch);
  transition: transform 120ms;

  &:hover {
    transform: scale(1.12);
  }

  &.active {
    box-shadow:
      0 0 0 2px var(--background),
      0 0 0 4px var(--swatch);
  }
}

/* --- Feedback --- */

.hint,
.warning,
.error {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
}

.hint {
  color: var(--dimmed);
}

.warning {
  color: rgb(var(--v-theme-warning));
}

.error {
  padding-left: 36px;
  color: rgb(var(--v-theme-error));

  .new-group & {
    padding-left: 0;
  }
}

.group-chip {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 6px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--on-accent);
  background: var(--accent);
}

/* --- Primary action --- */

.primary {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 44px;
  padding: 0 16px;
  border-radius: 12px;
  font-size: 14px;
  font-weight: 600;
  color: var(--on-accent);
  background: var(--accent);
  box-shadow: 0 2px 8px color-mix(in srgb, var(--accent) 40%, transparent);
  transition:
    filter 120ms,
    transform 80ms,
    background-color 200ms;

  &:hover:not(:disabled) {
    filter: brightness(1.06);
  }

  &:active:not(:disabled) {
    transform: scale(0.98);
  }

  &:disabled {
    cursor: default;
    opacity: 0.45;
    box-shadow: none;
  }

  .primary-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  kbd {
    padding: 0 6px;
    border-radius: 5px;
    font-family: inherit;
    font-size: 12px;
    opacity: 0.7;
    border: 1px solid currentColor;
  }
}

/* --- Result --- */

.result {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 12px 0 4px;
  text-align: center;
}

.result-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  color: var(--on-accent);
  background: var(--accent);
  animation: pop 320ms cubic-bezier(0.2, 1.4, 0.4, 1);
}

@keyframes pop {
  from {
    transform: scale(0.4);
    opacity: 0;
  }
}

.result-text {
  margin: 0;
  font-size: 14px;
  line-height: 1.8;
}

.result-actions {
  display: flex;
  gap: 8px;
}

.text-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  color: rgb(var(--v-theme-primary));

  &:hover {
    background: color-mix(in srgb, rgb(var(--v-theme-primary)) 10%, transparent);
  }
}
</style>
