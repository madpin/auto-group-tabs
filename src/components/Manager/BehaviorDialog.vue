<script lang="ts" setup>
import { computed, inject } from 'vue'

import { useSettings } from '@/composables'
import {
  clampCollapseDelay,
  MAX_COLLAPSE_DELAY_SECONDS,
  MIN_COLLAPSE_DELAY_SECONDS,
} from '@/util/settings'
import { tabCountStyles, withTabCount } from '@/util/tab-count'
import type { Translation } from '@/util/types'

const show = defineModel<boolean>({ default: false })

const msg = inject<Translation>('msg')!

const settings = useSettings()

const styleItems = computed(() =>
  tabCountStyles.map(style => ({
    value: style,
    title: withTabCount(msg.behaviorTabCountExample, 3, style),
  })),
)

const preview = computed(() =>
  withTabCount(
    msg.behaviorTabCountExample,
    3,
    settings.data.value.tabCountStyle,
  ),
)

const delay = computed({
  get: () => settings.data.value.collapseDelaySeconds,
  set(value: number | string) {
    // Ignore half-typed input, out-of-range values are clamped
    if (value === '' || !Number.isFinite(Number(value))) return
    settings.data.value.collapseDelaySeconds = clampCollapseDelay(value)
  },
})
</script>

<template>
  <v-dialog v-model="show" max-width="620" scrollable>
    <v-card class="behavior" rounded="xl">
      <v-card-title class="dialog-title">
        <v-icon icon="mdi-tune-variant" />
        {{ msg.behaviorTitle }}
      </v-card-title>

      <v-card-text class="dialog-body">
        <section>
          <h3>{{ msg.behaviorOrderHeading }}</h3>
          <v-switch
            v-model="settings.data.value.groupsFirst"
            class="behavior-groups-first"
            :label="msg.behaviorGroupsFirst"
            :messages="msg.behaviorGroupsFirstDesc"
            color="primary"
            persistent-hint
            hide-details="auto"
          />
        </section>

        <section>
          <h3>{{ msg.behaviorTabCountHeading }}</h3>
          <v-switch
            v-model="settings.data.value.showTabCount"
            class="behavior-show-tab-count"
            :label="msg.behaviorShowTabCount"
            :messages="msg.behaviorShowTabCountDesc"
            color="primary"
            persistent-hint
            hide-details="auto"
          />
          <v-select
            v-model="settings.data.value.tabCountStyle"
            class="behavior-tab-count-style"
            :items="styleItems"
            density="compact"
            variant="outlined"
            :disabled="!settings.data.value.showTabCount"
            :label="msg.behaviorTabCountStyle"
            hide-details
          />
          <div v-if="settings.data.value.showTabCount" class="preview">
            <span class="preview-label">{{ msg.behaviorTabCountPreview }}</span>
            <span class="preview-chip">{{ preview }}</span>
          </div>
        </section>

        <section>
          <h3>{{ msg.behaviorCollapseHeading }}</h3>
          <v-switch
            v-model="settings.data.value.collapseAfterDelay"
            class="behavior-collapse-delay"
            :label="msg.behaviorCollapseAfterDelay"
            :messages="msg.behaviorCollapseAfterDelayDesc"
            color="primary"
            hide-details="auto"
          />
          <v-text-field
            v-model.number="delay"
            class="behavior-delay-seconds"
            type="number"
            :min="MIN_COLLAPSE_DELAY_SECONDS"
            :max="MAX_COLLAPSE_DELAY_SECONDS"
            step="10"
            density="compact"
            variant="outlined"
            :disabled="!settings.data.value.collapseAfterDelay"
            :label="msg.behaviorDelaySeconds"
            :hint="msg.behaviorDelayHint"
            persistent-hint
          />
          <v-switch
            v-model="settings.data.value.collapseOnNewTab"
            class="behavior-collapse-new-tab"
            :label="msg.behaviorCollapseOnNewTab"
            :messages="msg.behaviorCollapseOnNewTabDesc"
            color="primary"
            hide-details="auto"
          />
          <v-switch
            v-model="settings.data.value.collapseOnTabClose"
            class="behavior-collapse-tab-close"
            :label="msg.behaviorCollapseOnTabClose"
            :messages="msg.behaviorCollapseOnTabCloseDesc"
            color="primary"
            hide-details="auto"
          />
          <v-switch
            v-model="settings.data.value.collapseOthersOnSwitch"
            class="behavior-collapse-switch"
            :label="msg.behaviorCollapseOnSwitch"
            :messages="msg.behaviorCollapseOnSwitchDesc"
            color="primary"
            hide-details="auto"
          />
          <p class="note">{{ msg.behaviorActiveNote }}</p>
        </section>
      </v-card-text>

      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="show = false">
          {{ msg.behaviorClose }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.dialog-title {
  display: flex;
  align-items: center;
  gap: 12px;
}

.dialog-body {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

h3 {
  font-size: 0.8125rem;
  font-weight: 500;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  opacity: 0.7;
  margin-bottom: 4px;
}

.behavior-delay-seconds {
  margin: 4px 0 12px 48px;
}

.behavior-tab-count-style {
  margin: 8px 0 4px 48px;
}

.preview {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0 0 48px;
  font-size: 0.8125rem;
}

.preview-label {
  opacity: 0.7;
}

.preview-chip {
  padding: 2px 10px;
  border-radius: 999px;
  background: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
  font-weight: 500;
}

.note {
  font-size: 0.8125rem;
  opacity: 0.7;
  margin-top: 8px;
}
</style>
