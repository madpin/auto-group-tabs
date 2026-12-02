<script lang="ts" setup>
import { computed, inject, ref } from 'vue'
import Draggable from 'vuedraggable'

import {
  focusTab,
  type LiveWindow,
  moveTabGroupsToNewWindow,
  moveTabGroupsToWindow,
  setTabGroupCollapsed,
  ungroupTabGroup,
} from '@/composables/use-live-windows'
import { patternFromUrl, type MatchResult } from '@/util/match'
import type { Translation } from '@/util/types'

const props = defineProps<{
  windows: LiveWindow[]
  matchFor: (url: string | undefined) => MatchResult | undefined
}>()

const emit = defineEmits<{
  (e: 'error', message: string): void
  (e: 'show-group', id: string): void
}>()

const msg = inject<Translation>('msg')!

const filter = ref<'all' | 'ungrouped'>('all')

type WindowSection = {
  groupId: number | null
  group?: chrome.tabGroups.TabGroup
  tabs: chrome.tabs.Tab[]
}

/**
 * Arrange each window's tabs into consecutive sections by tab group
 */
function sectionsOf(window: LiveWindow): WindowSection[] {
  const sections: WindowSection[] = []
  const groupsById = new Map(window.groups.map(group => [group.id, group]))

  for (const tab of window.tabs) {
    const groupId = tab.groupId >= 0 ? tab.groupId : null
    if (filter.value === 'ungrouped' && groupId !== null) continue

    const last = sections.at(-1)
    if (last && last.groupId === groupId) {
      last.tabs.push(tab)
    } else {
      sections.push({
        groupId,
        group: groupId === null ? undefined : groupsById.get(groupId),
        tabs: [tab],
      })
    }
  }

  return sections
}

const windowViews = computed(() =>
  props.windows.map((window, index) => ({
    window,
    label: msg.managerWindowLabel.replace('%d', String(index + 1)),
    sections: sectionsOf(window),
    groupedCount: window.tabs.filter(tab => tab.groupId >= 0).length,
  })),
)

const totalTabs = computed(() =>
  props.windows.reduce((sum, window) => sum + window.tabs.length, 0),
)

async function run(action: () => Promise<unknown>) {
  try {
    await action()
  } catch (error) {
    console.error(error)
    emit('error', String((error as Error)?.message ?? error))
  }
}

// ----- Native drag & drop of tab groups between windows -----

const draggedGroupId = ref<number | null>(null)
const dropTarget = ref<number | 'new' | null>(null)

function onGroupDragStart(event: DragEvent, group: chrome.tabGroups.TabGroup) {
  draggedGroupId.value = group.id
  event.dataTransfer?.setData('application/x-tab-group', String(group.id))
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

function onGroupDragEnd() {
  draggedGroupId.value = null
  dropTarget.value = null
}

function onDragOver(event: DragEvent, target: number | 'new') {
  if (draggedGroupId.value === null) return
  event.preventDefault()
  dropTarget.value = target
}

function onDrop(event: DragEvent, target: number | 'new') {
  const groupId = draggedGroupId.value
  onGroupDragEnd()
  if (groupId === null) return
  event.preventDefault()

  // oxlint-disable-next-line @typescript-eslint/no-floating-promises
  run(() =>
    target === 'new'
      ? moveTabGroupsToNewWindow([groupId])
      : moveTabGroupsToWindow([groupId], target),
  )
}

function otherWindows(windowId: number) {
  return windowViews.value.filter(view => view.window.id !== windowId)
}

function groupAccent(color: string) {
  return {
    '--accent': `var(--group-${color})`,
    '--on-accent': `var(--group-${color}-foreground, var(--group-foreground))`,
  }
}

// Tabs dragged onto a rule card become a pattern
const cloneTab = (tab: chrome.tabs.Tab) => patternFromUrl(tab.url)

const brokenFavicons = ref(new Set<string>())
</script>

<template>
  <section class="windows-panel" :aria-label="msg.managerWindowsTitle">
    <header class="panel-header">
      <h2 class="panel-title">
        <v-icon icon="mdi-monitor-multiple" size="20" />
        {{ msg.managerWindowsTitle }}
      </h2>
      <span class="panel-meta">
        {{
          msg.managerWindowsSummary
            .replace('%w', String(windows.length))
            .replace('%t', String(totalTabs))
        }}
      </span>
    </header>

    <p class="panel-hint">
      <v-icon icon="mdi-gesture-tap-hold" size="16" />
      {{ msg.managerWindowsHint }}
    </p>

    <v-btn-toggle
      v-model="filter"
      mandatory
      density="compact"
      variant="outlined"
      divided
      class="filter-toggle"
    >
      <v-btn value="all" size="small">{{ msg.managerFilterAll }}</v-btn>
      <v-btn value="ungrouped" size="small">
        {{ msg.managerFilterUngrouped }}
      </v-btn>
    </v-btn-toggle>

    <div class="window-list">
      <div
        v-for="view in windowViews"
        :key="view.window.id"
        class="window-card"
        :class="{ 'drop-target': dropTarget === view.window.id }"
        @dragover="onDragOver($event, view.window.id)"
        @dragleave="dropTarget = null"
        @drop="onDrop($event, view.window.id)"
      >
        <div class="window-header">
          <v-icon
            :icon="view.window.incognito ? 'mdi-incognito' : 'mdi-dock-window'"
            size="18"
          />
          <span class="window-label">{{ view.label }}</span>
          <span v-if="view.window.focused" class="focused-badge">
            {{ msg.managerFocused }}
          </span>
          <span class="window-meta">
            {{ view.window.tabs.length }}
            <v-icon icon="mdi-tab" size="13" />
          </span>
        </div>

        <template v-for="section in view.sections" :key="`${view.window.id}-${section.groupId}-${section.tabs[0]?.id}`">
          <div
            v-if="section.group"
            class="tab-group-header"
            :style="groupAccent(section.group.color)"
            draggable="true"
            @dragstart="onGroupDragStart($event, section.group)"
            @dragend="onGroupDragEnd"
          >
            <v-icon icon="mdi-drag" size="16" class="group-drag" />
            <button
              type="button"
              class="tab-group-chip"
              :title="section.group.collapsed ? msg.managerExpand : msg.managerCollapse"
              @click="run(() => setTabGroupCollapsed(section.group!.id, !section.group!.collapsed))"
            >
              <v-icon
                :icon="section.group.collapsed ? 'mdi-chevron-right' : 'mdi-chevron-down'"
                size="14"
              />
              {{ section.group.title || msg.noGroupTitle }}
            </button>
            <span class="tab-group-count">{{ section.tabs.length }}</span>
            <v-menu location="bottom end">
              <template #activator="{ props: menuProps }">
                <v-btn
                  v-bind="menuProps"
                  variant="text"
                  size="x-small"
                  density="comfortable"
                  icon="mdi-dots-horizontal"
                  :aria-label="msg.managerMoreActions"
                />
              </template>
              <v-list density="compact">
                <v-list-item
                  prepend-icon="mdi-open-in-new"
                  :title="msg.managerMoveToNewWindow"
                  @click="run(() => moveTabGroupsToNewWindow([section.group!.id]))"
                />
                <v-list-item
                  v-for="other in otherWindows(view.window.id)"
                  :key="other.window.id"
                  prepend-icon="mdi-application-import"
                  :title="msg.managerMoveToWindow.replace('%s', other.label)"
                  :disabled="other.window.incognito !== view.window.incognito"
                  @click="run(() => moveTabGroupsToWindow([section.group!.id], other.window.id))"
                />
                <v-divider />
                <v-list-item
                  prepend-icon="mdi-link-variant-off"
                  :title="msg.managerUngroup"
                  @click="run(() => ungroupTabGroup(section.group!.id))"
                />
              </v-list>
            </v-menu>
          </div>

          <Draggable
            v-if="!section.group?.collapsed"
            :list="section.tabs"
            :item-key="(tab: chrome.tabs.Tab) => tab.id"
            :group="{ name: 'patterns', pull: 'clone', put: false }"
            :clone="cloneTab"
            :sort="false"
            class="tab-list"
            :class="{ grouped: !!section.group }"
            :style="section.group ? groupAccent(section.group.color) : undefined"
          >
            <template #item="{ element: tab }">
              <div
                class="live-tab"
                :class="{ active: tab.active, pinned: tab.pinned }"
                :title="tab.url"
              >
                <img
                  v-if="tab.favIconUrl && !brokenFavicons.has(tab.favIconUrl)"
                  :src="tab.favIconUrl"
                  class="favicon"
                  alt=""
                  loading="lazy"
                  draggable="false"
                  @error="brokenFavicons.add(tab.favIconUrl)"
                />
                <v-icon v-else icon="mdi-web" size="16" class="favicon" />
                <button
                  type="button"
                  class="tab-title"
                  @click="run(() => focusTab(tab))"
                >
                  {{ tab.title || tab.url }}
                </button>
                <v-icon v-if="tab.pinned" icon="mdi-pin" size="13" class="pin" />
                <button
                  v-else-if="matchFor(tab.url)"
                  type="button"
                  class="rule-dot"
                  :style="groupAccent(matchFor(tab.url)!.group.color)"
                  :title="
                    msg.managerMatchedBy
                      .replace('%s', matchFor(tab.url)!.group.title || msg.noGroupTitle)
                      .replace('%p', matchFor(tab.url)!.pattern)
                  "
                  @click="emit('show-group', matchFor(tab.url)!.group.id)"
                />
              </div>
            </template>
          </Draggable>
        </template>

        <p v-if="view.sections.length === 0" class="window-empty">
          {{ msg.managerNoUngroupedTabs }}
        </p>
      </div>

      <div
        class="new-window-drop"
        :class="{
          visible: draggedGroupId !== null,
          'drop-target': dropTarget === 'new',
        }"
        @dragover="onDragOver($event, 'new')"
        @dragleave="dropTarget = null"
        @drop="onDrop($event, 'new')"
      >
        <v-icon icon="mdi-open-in-new" size="18" />
        {{ msg.managerDropNewWindow }}
      </div>
    </div>
  </section>
</template>

<style scoped>
.windows-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.panel-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.panel-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.panel-meta,
.panel-hint {
  font-size: 12.5px;
  color: var(--dimmed);
}

.panel-hint {
  display: flex;
  gap: 6px;
  margin: 0;
  line-height: 1.4;
}

.filter-toggle {
  align-self: flex-start;
}

.window-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.window-card {
  padding: 10px;
  border-radius: 14px;
  background: var(--background);
  border: 1px solid var(--super-dimmed);
  transition:
    border-color 120ms,
    background-color 120ms;

  &.drop-target {
    border-color: rgb(var(--v-theme-primary));
    background: color-mix(
      in srgb,
      rgb(var(--v-theme-primary)) 8%,
      var(--background)
    );
  }
}

.window-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 4px 8px;
  font-size: 13px;
  font-weight: 600;
}

.focused-badge {
  padding: 1px 7px;
  border-radius: 8px;
  font-size: 11px;
  font-weight: 500;
  color: rgb(var(--v-theme-on-primary));
  background: rgb(var(--v-theme-primary));
}

.window-meta {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-weight: 400;
  color: var(--dimmed);
}

.tab-group-header {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 6px;
  cursor: grab;

  &:active {
    cursor: grabbing;
  }

  .group-drag {
    opacity: 0.35;
  }
}

.tab-group-chip {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  max-width: 220px;
  height: 24px;
  padding: 0 9px 0 5px;
  border-radius: 7px;
  font-size: 12.5px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--on-accent);
  background: var(--accent);
}

.tab-group-count {
  font-size: 11.5px;
  color: var(--dimmed);
  margin-right: auto;
}

.tab-list {
  display: flex;
  flex-direction: column;
  gap: 1px;

  &.grouped {
    margin: 3px 0 2px 9px;
    padding-left: 8px;
    border-left: 2.5px solid var(--accent);
  }
}

.live-tab {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 30px;
  padding: 0 6px;
  border-radius: 7px;
  cursor: grab;

  &:hover {
    background: color-mix(in srgb, var(--foreground) 6%, transparent);
  }

  &.active .tab-title {
    font-weight: 600;
  }

  .favicon {
    flex-shrink: 0;
    width: 16px;
    height: 16px;
    opacity: 0.85;
  }

  .tab-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12.5px;
    text-align: left;
    cursor: pointer;

    &:hover {
      text-decoration: underline;
    }
  }

  .pin {
    opacity: 0.5;
  }

  .rule-dot {
    flex-shrink: 0;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 30%, transparent);
  }
}

.window-empty {
  margin: 4px;
  font-size: 12.5px;
  color: var(--dimmed);
}

.new-window-drop {
  display: none;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 64px;
  border-radius: 14px;
  border: 2px dashed var(--super-dimmed);
  font-size: 13px;
  color: var(--dimmed);

  &.visible {
    display: flex;
  }

  &.drop-target {
    color: rgb(var(--v-theme-primary));
    border-color: rgb(var(--v-theme-primary));
  }
}
</style>
