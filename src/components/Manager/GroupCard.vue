<script lang="ts" setup>
import { computed, inject, nextTick, ref, watch } from 'vue'

import * as conflictManager from '@/util/conflict-manager'
import { colors } from '@/util/resources'
import type { GroupConfiguration, Translation } from '@/util/types'
import { sortDirections, sortModes } from '@/util/group-sort'
import PatternChips from './PatternChips.vue'

const props = defineProps<{
  group: GroupConfiguration
  priority: number
  /** Whether another group has the same title & color */
  conflicting: boolean
  openTabCount: number
  openTabGroupCount: number
  patternCounts: Record<string, number>
  suggestions: string[]
  collapsed: boolean
  draggable: boolean
  highlightPattern?: string
  liveSupported: boolean
}>()

const emit = defineEmits<{
  (e: 'update', group: GroupConfiguration): void
  (e: 'delete'): void
  (e: 'duplicate'): void
  (e: 'toggle-collapsed'): void
  (e: 'gather-new-window'): void
  (e: 'gather-current-window'): void
}>()

const msg = inject<Translation>('msg')!
const colorNames = inject<Record<string, string>>('colorNames')!

const accentStyle = computed(() => ({
  '--accent': `var(--group-${props.group.color})`,
  '--on-accent': `var(--group-${props.group.color}-foreground, var(--group-foreground))`,
}))

function patch(changes: Partial<GroupConfiguration>) {
  emit('update', { ...props.group, ...changes })
}

function patchOptions(changes: Partial<GroupConfiguration['options']>) {
  patch({ options: { ...props.group.options, ...changes } })
}

// ----- Title editing -----
// Titles are committed on blur/enter only, as every change
// renames the corresponding tab groups in the browser

const titleDraft = ref(conflictManager.withoutMarker(props.group.title))
watch(
  () => props.group.title,
  title => {
    titleDraft.value = conflictManager.withoutMarker(title)
  },
)

const titleInput = ref<HTMLInputElement>()

function commitTitle() {
  const title = titleDraft.value.trim()
  if (title !== conflictManager.withoutMarker(props.group.title)) {
    patch({ title })
  }
}

function revertTitle() {
  titleDraft.value = conflictManager.withoutMarker(props.group.title)
  titleInput.value?.blur()
}

const patternChips = ref<InstanceType<typeof PatternChips>>()

defineExpose({
  async focusTitle() {
    await nextTick()
    titleInput.value?.focus()
    titleInput.value?.select()
  },
  focusPatterns() {
    patternChips.value?.focus()
  },
})

const optionToggles = computed(() => [
  {
    key: 'strict' as const,
    icon: 'mdi-shield-lock-outline',
    label: msg.checkboxStrict,
    description: msg.checkboxStrictDescription,
  },
  {
    key: 'merge' as const,
    icon: 'mdi-call-merge',
    label: msg.checkboxMerge,
    description: msg.checkboxMergeDescription,
  },
  {
    key: 'dedicatedWindow' as const,
    icon: 'mdi-dock-window',
    label: msg.checkboxDedicatedWindow,
    description: msg.checkboxDedicatedWindowDescription,
  },
])

const sortItems = computed(() =>
  sortModes.map(mode => ({
    value: mode,
    title: msg[`sortMode_${mode}` as keyof Translation],
  })),
)

const sortDirectionItems = computed(() =>
  sortDirections.map(direction => ({
    value: direction,
    title: msg[`sortDirection_${direction}` as keyof Translation],
  })),
)
</script>

<template>
  <article
    class="group-card"
    :class="{ collapsed, conflicting }"
    :style="accentStyle"
    :data-group-id="group.id"
  >
    <header class="card-header">
      <span
        v-if="draggable"
        class="card-handle"
        :title="msg.managerDragToReorder"
        aria-hidden="true"
      >
        <v-icon icon="mdi-drag-vertical" />
      </span>

      <span class="priority" :title="msg.managerPriorityHint">
        {{ priority }}
      </span>

      <v-menu location="bottom start">
        <template #activator="{ props: menuProps }">
          <button
            v-bind="menuProps"
            type="button"
            class="color-button"
            :title="`${msg.managerChangeColor} (${colorNames[group.color]})`"
            :aria-label="msg.managerChangeColor"
          />
        </template>
        <div class="color-palette">
          <button
            v-for="color in colors"
            :key="color"
            type="button"
            class="swatch"
            :class="{ active: color === group.color }"
            :style="{ '--swatch': `var(--group-${color})` }"
            :title="colorNames[color]"
            :aria-label="colorNames[color]"
            @click="patch({ color })"
          >
            <v-icon v-if="color === group.color" icon="mdi-check" size="16" />
          </button>
        </div>
      </v-menu>

      <input
        ref="titleInput"
        v-model="titleDraft"
        class="title-input"
        :placeholder="msg.managerUntitledGroup"
        :aria-label="msg.groupTitlePlaceholder"
        spellcheck="false"
        @blur="commitTitle"
        @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
        @keydown.escape.prevent="revertTitle"
      />

      <v-tooltip v-if="conflicting" :text="msg.duplicateGroupError">
        <template #activator="{ props: tooltipProps }">
          <v-icon
            v-bind="tooltipProps"
            class="conflict-icon"
            icon="mdi-alert"
            size="18"
          />
        </template>
      </v-tooltip>

      <span
        v-if="liveSupported"
        class="tab-count"
        :class="{ zero: openTabCount === 0 }"
        :title="msg.managerOpenTabsHint"
      >
        <v-icon icon="mdi-tab" size="14" />
        {{ openTabCount }}
      </span>

      <v-btn
        class="collapse-button"
        variant="text"
        size="small"
        density="comfortable"
        :icon="collapsed ? 'mdi-chevron-down' : 'mdi-chevron-up'"
        :title="collapsed ? msg.managerExpand : msg.managerCollapse"
        @click="emit('toggle-collapsed')"
      />

      <v-menu location="bottom end">
        <template #activator="{ props: menuProps }">
          <v-btn
            v-bind="menuProps"
            class="more-button"
            variant="text"
            size="small"
            density="comfortable"
            icon="mdi-dots-vertical"
            :aria-label="msg.managerMoreActions"
          />
        </template>
        <v-list density="compact">
          <template v-if="liveSupported">
            <v-list-item
              prepend-icon="mdi-open-in-new"
              :title="msg.managerGatherNewWindow"
              :disabled="openTabGroupCount === 0"
              @click="emit('gather-new-window')"
            />
            <v-list-item
              prepend-icon="mdi-application-import"
              :title="msg.managerGatherCurrentWindow"
              :disabled="openTabGroupCount === 0"
              @click="emit('gather-current-window')"
            />
            <v-divider />
          </template>
          <v-list-item
            prepend-icon="mdi-content-copy"
            :title="msg.managerDuplicate"
            @click="emit('duplicate')"
          />
          <v-list-item
            prepend-icon="mdi-delete-outline"
            :title="msg.buttonDeleteGroup"
            base-color="error"
            @click="emit('delete')"
          />
        </v-list>
      </v-menu>
    </header>

    <div v-show="!collapsed" class="card-body">
      <PatternChips
        ref="patternChips"
        :model-value="group.matchers"
        @update:model-value="patch({ matchers: $event })"
        :counts="patternCounts"
        :suggestions="suggestions"
        :highlight="highlightPattern"
      />

      <div class="options" role="group" :aria-label="msg.headlineAdvanced">
        <v-tooltip
          v-for="option in optionToggles"
          :key="option.key"
          :text="option.description"
          max-width="300"
        >
          <template #activator="{ props: tooltipProps }">
            <button
              v-bind="tooltipProps"
              type="button"
              class="option-toggle"
              :class="{ active: group.options[option.key] }"
              :aria-pressed="group.options[option.key]"
              @click="
                patchOptions({ [option.key]: !group.options[option.key] })
              "
            >
              <v-icon :icon="option.icon" size="15" />
              {{ option.label }}
            </button>
          </template>
        </v-tooltip>
      </div>

      <div class="sort-row">
        <v-select
          :model-value="group.options.sort"
          class="sort-mode"
          :items="sortItems"
          :label="msg.sortLabel"
          density="compact"
          variant="outlined"
          hide-details
          prepend-inner-icon="mdi-sort"
          @update:model-value="patchOptions({ sort: $event })"
        />
        <v-select
          v-if="group.options.sort !== 'none'"
          :model-value="group.options.sortDirection"
          class="sort-direction"
          :items="sortDirectionItems"
          :label="msg.sortDirectionLabel"
          density="compact"
          variant="outlined"
          hide-details
          @update:model-value="patchOptions({ sortDirection: $event })"
        />
        <v-text-field
          v-if="group.options.sort === 'regex'"
          :model-value="group.options.sortRegex"
          class="sort-regex"
          :label="msg.sortRegexLabel"
          :placeholder="msg.sortRegexPlaceholder"
          density="compact"
          variant="outlined"
          hide-details
          spellcheck="false"
          @change="
            patchOptions({
              sortRegex: ($event.target as HTMLInputElement).value,
            })
          "
        />
      </div>
    </div>

    <div v-if="collapsed" class="collapsed-summary">
      {{ msg.managerPatternCount.replace('%d', String(group.matchers.length)) }}
    </div>
  </article>
</template>

<style scoped>
.sort-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.sort-mode,
.sort-direction {
  flex: 1 1 160px;
}

.sort-regex {
  flex: 2 1 240px;
}

.group-card {
  --accent-soft: color-mix(in srgb, var(--accent) 14%, var(--background));

  position: relative;
  display: flex;
  flex-direction: column;
  border-radius: 14px;
  background: var(--background);
  border: 1px solid var(--super-dimmed);
  box-shadow:
    0 1px 2px rgb(0 0 0 / 6%),
    0 2px 8px rgb(0 0 0 / 4%);
  overflow: hidden;
  transition:
    box-shadow 160ms,
    transform 160ms;

  &::before {
    content: '';
    position: absolute;
    inset: 0 0 auto;
    height: 4px;
    background: var(--accent);
  }

  &:hover {
    box-shadow:
      0 2px 4px rgb(0 0 0 / 8%),
      0 8px 24px rgb(0 0 0 / 8%);
  }

  &.flash {
    animation: flash 1.4s ease-out;
  }
}

@keyframes flash {
  0%,
  40% {
    box-shadow: 0 0 0 4px var(--accent);
  }
}

.card-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 12px 8px 10px 6px;
  background: linear-gradient(var(--accent-soft), var(--background));
}

.card-handle {
  display: inline-flex;
  cursor: grab;
  opacity: 0.4;
  margin-right: -4px;

  &:hover {
    opacity: 0.9;
  }

  &:active {
    cursor: grabbing;
  }
}

.priority {
  flex-shrink: 0;
  min-width: 20px;
  font-size: 11px;
  font-weight: 600;
  text-align: center;
  color: var(--dimmed);
  font-variant-numeric: tabular-nums;
}

.color-button {
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 25%, transparent);
  transition: transform 120ms;

  &:hover {
    transform: scale(1.12);
  }

  &:focus-visible {
    outline: 2px solid var(--foreground);
    outline-offset: 3px;
  }
}

.color-palette {
  display: grid;
  grid-template-columns: repeat(3, 32px);
  gap: 8px;
  padding: 12px;
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 8px 28px rgb(0 0 0 / 18%);
}

.swatch {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--swatch);
  color: var(--group-foreground);
  transition: transform 120ms;

  &:hover {
    transform: scale(1.12);
  }

  &.active {
    box-shadow:
      0 0 0 2px rgb(var(--v-theme-surface)),
      0 0 0 4px var(--swatch);
  }
}

.title-input {
  flex: 1;
  min-width: 0;
  height: 34px;
  padding: 0 8px;
  margin-left: 2px;
  border-radius: 8px;
  font-size: 15px;
  font-weight: 500;
  outline: none;
  border: 1.5px solid transparent;
  transition:
    border-color 120ms,
    background-color 120ms;

  &:hover {
    background: color-mix(in srgb, var(--foreground) 5%, transparent);
  }

  &:focus {
    border-color: var(--accent);
    background: var(--background);
  }

  &::placeholder {
    color: var(--dimmed);
    font-weight: 400;
    font-style: italic;
  }
}

.conflict-icon {
  color: rgb(var(--v-theme-warning));
}

.tab-count {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 22px;
  padding: 0 8px;
  border-radius: 11px;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--on-accent);
  background: var(--accent);

  &.zero {
    color: var(--dimmed);
    background: var(--super-dimmed);
  }
}

.card-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 6px 14px 14px;
}

.collapsed-summary {
  padding: 0 14px 12px 58px;
  font-size: 12.5px;
  color: var(--dimmed);
}

.options {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.option-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border-radius: 14px;
  font-size: 12.5px;
  color: var(--dimmed);
  border: 1px solid var(--super-dimmed);
  transition:
    background-color 120ms,
    color 120ms,
    border-color 120ms;

  &:hover {
    color: var(--foreground);
    border-color: color-mix(in srgb, var(--accent) 50%, transparent);
  }

  &.active {
    color: var(--on-accent);
    background: var(--accent);
    border-color: var(--accent);
  }

  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
}
</style>
