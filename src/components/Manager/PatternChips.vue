<script lang="ts" setup>
import { computed, inject, nextTick, ref } from 'vue'
import Draggable from 'vuedraggable'

import {
  getPatternKind,
  isValidPattern,
  patternFromUrl,
  splitPatterns,
} from '@/util/match'
import { getPatternPresets } from '@/util/presets'
import type { Translation } from '@/util/types'

const props = defineProps<{
  /** Number of open tabs matched by each pattern */
  counts?: Record<string, number>
  /** Hosts of currently open tabs, offered as suggestions */
  suggestions?: string[]
  highlight?: string
}>()

const patterns = defineModel<string[]>({ required: true })

const msg = inject<Translation>('msg')!
const presets = getPatternPresets(msg)

const kindIcons = {
  regex: 'mdi-regex',
  wildcard: 'mdi-asterisk',
  scheme: 'mdi-link-variant',
  host: 'mdi-web',
} as const

// ----- Adding patterns -----

const newValue = ref('')
const newError = ref('')
const inputRef = ref<HTMLInputElement>()

defineExpose({
  focus() {
    inputRef.value?.focus()
  },
})

function validate(pattern: string, ignore?: string): string | true {
  if (!isValidPattern(pattern)) {
    return pattern.startsWith('/') ? msg.invalidRegex : msg.invalidUrlPattern
  }
  if (pattern !== ignore && patterns.value.includes(pattern)) {
    return msg.alreadyIncluded
  }
  return true
}

/**
 * Add one or many patterns; invalid ones stay in the input for correction
 */
function addPatterns(input: string) {
  const candidates = splitPatterns(input)
  const added: string[] = []
  const rejected: string[] = []
  let error = ''

  for (const candidate of candidates) {
    if (added.includes(candidate)) continue
    const result = validate(candidate)
    if (result === true) {
      added.push(candidate)
    } else if (result === msg.alreadyIncluded) {
      // Silently skip duplicates when adding many at once
      if (candidates.length === 1) error = result
    } else {
      rejected.push(candidate)
      error ||= `${result}: ${candidate}`
    }
  }

  if (added.length > 0) patterns.value = [...patterns.value, ...added]
  newValue.value = rejected.join(' ')
  newError.value = error
}

function submitNew() {
  if (newValue.value.trim()) addPatterns(newValue.value)
}

function onPaste(event: ClipboardEvent) {
  const text = event.clipboardData?.getData('text') ?? ''
  if (/[\s,]/.test(text.trim()) && !text.trim().startsWith('/')) {
    event.preventDefault()
    addPatterns(`${newValue.value} ${text}`)
  }
}

function addPreset(preset: (typeof presets)[number]) {
  addPatterns(preset.patterns.join(' '))
}

const availableSuggestions = computed(() =>
  (props.suggestions ?? [])
    .filter(host => !patterns.value.includes(host))
    .slice(0, 12),
)

// ----- Editing & removing -----

const editingIndex = ref(-1)
const editValue = ref('')
const editError = ref('')

async function startEdit(index: number) {
  editingIndex.value = index
  editValue.value = patterns.value[index]
  editError.value = ''
  await nextTick()
  const input = document.querySelector<HTMLInputElement>(
    '.pattern-edit-input input',
  )
  input?.focus()
  input?.select()
}

function commitEdit() {
  const index = editingIndex.value
  if (index === -1) return

  const value = editValue.value.trim()
  if (!value) {
    remove(index)
    editingIndex.value = -1
    return
  }

  const result = validate(value, patterns.value[index])
  if (result !== true) {
    editError.value = result
    return
  }

  const copy = [...patterns.value]
  copy[index] = value
  patterns.value = copy
  editingIndex.value = -1
}

function cancelEdit() {
  editingIndex.value = -1
}

function remove(index: number) {
  patterns.value = patterns.value.filter((_, i) => i !== index)
}

// ----- Drag & drop -----

/**
 * Prevent dropping a pattern into a list that already contains it
 * (also applies to tabs dragged in from the windows panel)
 */
function checkMove(event: any) {
  const element = event.draggedContext?.element
  const candidate =
    typeof element === 'string' ? element : patternFromUrl(element?.url)
  const targetList: string[] | undefined = event.relatedContext?.list
  if (!candidate) return false
  if (event.from === event.to) return true
  return !targetList?.includes(candidate)
}

/**
 * Tabs dropped from the windows panel arrive as tab objects, convert them
 */
function normalize(list: unknown[]) {
  const result: string[] = []
  for (const item of list) {
    const pattern =
      typeof item === 'string'
        ? item
        : patternFromUrl((item as chrome.tabs.Tab)?.url)
    if (pattern && !result.includes(pattern)) result.push(pattern)
  }
  return result
}
</script>

<template>
  <div class="pattern-chips">
    <div class="chip-zone" :class="{ empty: patterns.length === 0 }">
      <Draggable
        :model-value="patterns"
        @update:model-value="patterns = normalize($event)"
        :item-key="(pattern: string) => pattern"
        group="patterns"
        :move="checkMove"
        :animation="150"
        ghost-class="chip-ghost"
        class="chip-list"
        filter=".pattern-edit-input"
        :prevent-on-filter="false"
      >
        <template #item="{ element: pattern, index }">
          <div class="chip-item">
            <div
              v-if="editingIndex === index"
              class="pattern-edit-input"
              :class="{ invalid: editError }"
            >
              <input
                v-model="editValue"
                spellcheck="false"
                :aria-label="msg.urlInputPlaceholder"
                @keydown.enter.prevent="commitEdit"
                @keydown.escape.prevent="cancelEdit"
                @blur="commitEdit"
              />
              <span v-if="editError" class="edit-error">{{ editError }}</span>
            </div>
            <button
              v-else
              type="button"
              class="pattern-chip"
              :class="[
                `kind-${getPatternKind(pattern)}`,
                { highlighted: highlight === pattern },
              ]"
              :title="msg.managerPatternChipHint"
              @dblclick="startEdit(index)"
              @keydown.enter.prevent="startEdit(index)"
              @keydown.delete.prevent="remove(index)"
              @keydown.backspace.prevent="remove(index)"
            >
              <v-icon
                class="chip-icon"
                :icon="kindIcons[getPatternKind(pattern)]"
                size="14"
              />
              <span class="chip-label">{{ pattern }}</span>
              <span
                v-if="counts?.[pattern]"
                class="chip-count"
                :title="msg.managerPatternMatchesTabs"
                >{{ counts[pattern] }}</span
              >
              <span
                class="chip-remove"
                role="button"
                :aria-label="msg.managerRemovePattern"
                @click.stop="remove(index)"
              >
                <v-icon icon="mdi-close" size="14" />
              </span>
            </button>
          </div>
        </template>
      </Draggable>
      <div v-if="patterns.length === 0" class="drop-hint">
        <v-icon icon="mdi-tray-arrow-down" size="18" />
        {{ msg.managerDropHint }}
      </div>
    </div>

    <div class="add-row">
      <div class="add-input" :class="{ invalid: newError }">
        <v-icon icon="mdi-plus" size="18" class="add-icon" />
        <input
          ref="inputRef"
          v-model="newValue"
          spellcheck="false"
          autocomplete="off"
          :placeholder="msg.managerAddPatternPlaceholder"
          :aria-label="msg.managerAddPatternPlaceholder"
          @keydown.enter.prevent="submitNew"
          @keydown.escape="(newValue = ''), (newError = '')"
          @input="newError = ''"
          @paste="onPaste"
        />
        <v-menu location="bottom end" :close-on-content-click="true">
          <template #activator="{ props: menuProps }">
            <v-btn
              v-bind="menuProps"
              class="preset-button"
              variant="text"
              size="small"
              density="comfortable"
              color="neutral"
              icon="mdi-lightning-bolt-outline"
              :title="msg.managerPresets"
            />
          </template>
          <v-list density="compact" class="preset-list" max-width="380">
            <v-list-subheader>{{ msg.managerPresets }}</v-list-subheader>
            <v-list-item
              v-for="preset in presets"
              :key="preset.id"
              :prepend-icon="preset.icon"
              :title="preset.title"
              :subtitle="preset.description"
              @click="addPreset(preset)"
            />
            <template v-if="availableSuggestions.length > 0">
              <v-divider />
              <v-list-subheader>{{ msg.managerFromOpenTabs }}</v-list-subheader>
              <v-list-item
                v-for="host in availableSuggestions"
                :key="host"
                prepend-icon="mdi-tab"
                :title="host"
                @click="addPatterns(host)"
              />
            </template>
          </v-list>
        </v-menu>
        <v-btn
          class="help-button"
          variant="text"
          size="small"
          density="comfortable"
          color="neutral"
          icon="mdi-help-circle-outline"
          :title="msg.managerPatternHelp"
          href="https://developer.chrome.com/docs/extensions/mv3/match_patterns/"
          target="_blank"
          rel="noopener"
        />
      </div>
      <div v-if="newError" class="add-error" role="alert">{{ newError }}</div>
    </div>
  </div>
</template>

<style scoped>
.pattern-chips {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.chip-zone {
  position: relative;
  min-height: 40px;
  border-radius: 10px;
  transition: background-color 150ms;

  &.empty {
    border: 1.5px dashed color-mix(in srgb, var(--accent) 45%, transparent);
  }
}

.chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-height: 40px;
  align-content: flex-start;
  padding: 2px;
}

.drop-hint {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--dimmed);
  pointer-events: none;
}

.pattern-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  height: 30px;
  padding: 0 4px 0 9px;
  border-radius: 8px;
  font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  font-size: 12.5px;
  cursor: grab;
  color: var(--foreground);
  background: color-mix(in srgb, var(--accent) 13%, var(--background));
  border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
  transition:
    background-color 120ms,
    box-shadow 120ms,
    transform 120ms;

  &:hover {
    background: color-mix(in srgb, var(--accent) 22%, var(--background));
  }

  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  &:active {
    cursor: grabbing;
  }

  &.highlighted {
    box-shadow: 0 0 0 2px var(--accent);
    transform: scale(1.04);
  }

  .chip-icon {
    opacity: 0.7;
    color: var(--accent-strong, var(--accent));
  }

  .chip-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chip-count {
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 9px;
    font-family: Roboto, system-ui, sans-serif;
    font-size: 11px;
    font-weight: 600;
    line-height: 18px;
    text-align: center;
    color: var(--on-accent);
    background: var(--accent);
  }

  .chip-remove {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border-radius: 6px;
    opacity: 0.45;
    cursor: pointer;

    &:hover {
      opacity: 1;
      background: color-mix(in srgb, var(--foreground) 10%, transparent);
    }
  }
}

.chip-ghost {
  opacity: 0.35;
}

/* Tabs dragged in from the windows panel render as rows; make them chip-sized */
.chip-list :deep(.live-tab) {
  height: 30px;
  max-width: 220px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--accent) 25%, var(--background));
}

.pattern-edit-input,
.add-input {
  display: flex;
  align-items: center;
  border-radius: 8px;
  background: rgb(var(--v-theme-text-field-background));
  border: 1.5px solid transparent;
  transition: border-color 120ms;

  &:focus-within {
    border-color: var(--accent);
  }

  &.invalid {
    border-color: rgb(var(--v-theme-error));
  }

  input {
    flex: 1;
    min-width: 0;
    height: 30px;
    padding: 0 8px;
    font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
    font-size: 12.5px;
    outline: none;
  }
}

.pattern-edit-input {
  position: relative;

  input {
    width: 220px;
  }

  .edit-error {
    position: absolute;
    top: 100%;
    left: 0;
    margin-top: 2px;
    white-space: nowrap;
    font-size: 11.5px;
    color: rgb(var(--v-theme-error));
    z-index: 2;
  }
}

.add-input {
  padding-left: 8px;

  .add-icon {
    opacity: 0.5;
  }

  input {
    height: 36px;
  }
}

.add-error {
  margin-top: 4px;
  font-size: 12px;
  color: rgb(var(--v-theme-error));
}
</style>
