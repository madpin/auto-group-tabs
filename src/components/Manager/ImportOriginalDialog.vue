<script lang="ts" setup>
import { destr } from 'destr'
import { inject, ref, watch } from 'vue'

import { mergeGroupConfigurations } from '@/util/group-configurations'
import {
  findOriginalExtension,
  hasManagementPermission,
  openOriginalSettings,
  requestManagementPermission,
  setOriginalEnabled,
} from '@/util/original-extension'
import { GroupConfigurationSchemas } from '@/util/schemas'
import type { GroupConfiguration, Translation } from '@/util/types'

const props = defineProps<{
  groups: GroupConfiguration[]
}>()

const emit = defineEmits<{
  (e: 'update:groups', groups: GroupConfiguration[]): void
  (e: 'original-changed'): void
}>()

const show = defineModel<boolean>({ default: false })

const msg = inject<Translation>('msg')!

type Phase = 'permission' | 'searching' | 'not-found' | 'found'

const phase = ref<Phase>('searching')
const original = ref<chrome.management.ExtensionInfo>()
const importResult = ref('')
const importError = ref('')
const disabling = ref(false)
const dragging = ref(false)
const fileInput = ref<HTMLInputElement>()

async function search() {
  phase.value = 'searching'
  original.value = await findOriginalExtension()
  phase.value = original.value ? 'found' : 'not-found'
}

watch(show, async isShown => {
  if (!isShown) return
  importResult.value = ''
  importError.value = ''
  if (await hasManagementPermission()) {
    await search()
  } else {
    phase.value = 'permission'
  }
})

async function allow() {
  // Permission requests must happen synchronously within the click handler
  const granted = await requestManagementPermission()
  if (granted) {
    await search()
  } else {
    phase.value = 'not-found'
  }
}

async function openSettings() {
  if (!original.value) return
  try {
    if (!original.value.enabled) {
      // Its pages are only reachable while it's enabled
      await setOriginalEnabled(original.value.id, true)
      original.value = { ...original.value, enabled: true }
      emit('original-changed')
    }
    await openOriginalSettings(original.value)
  } catch (error) {
    importError.value = String(error)
  }
}

async function importFile(file: File | undefined) {
  importError.value = ''
  importResult.value = ''
  if (!file) return

  const parsed = GroupConfigurationSchemas.safeParse(destr(await file.text()))
  if (!parsed.success) {
    console.error(parsed.error)
    importError.value = msg.importFormatError
    return
  }

  const { groups, added, merged } = mergeGroupConfigurations(
    props.groups,
    parsed.data,
  )
  emit('update:groups', groups)
  importResult.value = msg.originalImportResult
    .replace('%a', String(added))
    .replace('%m', String(merged))
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  // oxlint-disable-next-line @typescript-eslint/no-floating-promises
  importFile(input.files?.[0])
  input.value = ''
}

function onDrop(event: DragEvent) {
  dragging.value = false
  // oxlint-disable-next-line @typescript-eslint/no-floating-promises
  importFile(event.dataTransfer?.files?.[0])
}

async function disableOriginal() {
  if (!original.value) return
  disabling.value = true
  try {
    await setOriginalEnabled(original.value.id, false)
    original.value = { ...original.value, enabled: false }
    emit('original-changed')
  } catch (error) {
    importError.value = String(error)
  } finally {
    disabling.value = false
  }
}

const exportPath = [
  msg.buttonSettings,
  msg.settingsTransferConfigurationTitle,
  msg.buttonExport,
]
</script>

<template>
  <v-dialog v-model="show" max-width="620" scrollable>
    <v-card class="import-original" rounded="xl">
      <v-card-title class="dialog-title">
        <v-icon icon="mdi-swap-horizontal-bold" />
        {{ msg.originalImportTitle }}
      </v-card-title>

      <v-card-text class="dialog-body">
        <p class="intro">{{ msg.originalImportIntro }}</p>

        <div v-if="phase === 'permission'" class="phase">
          <p>{{ msg.originalImportPermission }}</p>
          <v-btn prepend-icon="mdi-magnify" @click="allow">
            {{ msg.originalImportAllow }}
          </v-btn>
        </div>

        <div v-else-if="phase === 'searching'" class="phase">
          <v-progress-circular indeterminate size="20" width="2" />
          {{ msg.originalImportSearching }}
        </div>

        <template v-else>
          <div v-if="phase === 'found' && original" class="found">
            <v-icon icon="mdi-puzzle-check-outline" size="22" />
            <span>
              {{
                msg.originalImportFound
                  .replace('%s', original.name)
                  .replace('%v', original.version)
              }}
            </span>
            <span
              class="state"
              :class="{ enabled: original.enabled }"
              data-testid="original-state"
            >
              {{
                original.enabled
                  ? msg.originalImportEnabled
                  : msg.originalImportDisabled
              }}
            </span>
          </div>
          <p v-else class="not-found">
            <v-icon icon="mdi-information-outline" size="18" />
            {{ msg.originalImportNotFound }}
          </p>

          <ol class="steps">
            <li v-if="phase === 'found'">
              <h3>{{ msg.originalImportStep1 }}</h3>
              <p>
                {{ msg.originalImportStep1Text }}
                <span class="path">
                  <template v-for="(label, index) in exportPath" :key="label">
                    <v-icon v-if="index > 0" icon="mdi-chevron-right" size="14" />
                    <strong>{{ label }}</strong>
                  </template>
                </span>
              </p>
              <v-btn
                variant="tonal"
                prepend-icon="mdi-open-in-new"
                class="open-original"
                @click="openSettings"
              >
                {{ msg.originalImportOpen }}
              </v-btn>
            </li>

            <li>
              <h3>{{ msg.originalImportStep2 }}</h3>
              <div
                class="drop-zone"
                :class="{ dragging }"
                @dragover.prevent="dragging = true"
                @dragleave="dragging = false"
                @drop.prevent="onDrop"
              >
                <v-icon icon="mdi-file-upload-outline" size="28" />
                <span>{{ msg.originalImportStep2Text }}</span>
                <v-btn variant="text" @click="fileInput?.click()">
                  {{ msg.originalImportChoose }}
                </v-btn>
                <input
                  ref="fileInput"
                  type="file"
                  accept="application/json,.json"
                  hidden
                  data-testid="original-import-file"
                  @change="onFileChange"
                />
              </div>
              <p v-if="importResult" class="success-message" role="status">
                <v-icon icon="mdi-check-circle" size="16" />
                {{ importResult }}
              </p>
              <p v-if="importError" class="error-message" role="alert">
                {{ importError }}
              </p>
            </li>

            <li v-if="phase === 'found' && original">
              <h3>{{ msg.originalImportStep3 }}</h3>
              <p>{{ msg.originalImportStep3Text }}</p>
              <v-btn
                v-if="original.enabled"
                variant="tonal"
                color="error"
                prepend-icon="mdi-power"
                class="disable-original"
                :loading="disabling"
                @click="disableOriginal"
              >
                {{ msg.originalImportDisable }}
              </v-btn>
              <p v-else class="success-message">
                <v-icon icon="mdi-check-circle" size="16" />
                {{ msg.originalImportDisabledDone }}
              </p>
            </li>
          </ol>
        </template>
      </v-card-text>

      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="show = false">
          {{ msg.originalImportClose }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.dialog-title {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 20px 24px 8px;
  font-size: 18px;
  font-weight: 600;
}

.dialog-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 8px 24px 8px !important;
  font-size: 14px;
  line-height: 1.5;

  p {
    margin: 0;
  }
}

.intro {
  color: var(--dimmed);
}

.phase {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
}

.found,
.not-found {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 12px;
  background: var(--super-dimmed);
}

.state {
  margin-left: auto;
  padding: 1px 9px;
  border-radius: 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--dimmed);
  border: 1px solid currentColor;

  &.enabled {
    color: rgb(var(--v-theme-success));
  }
}

.steps {
  display: flex;
  flex-direction: column;
  gap: 18px;
  margin: 0;
  padding-left: 22px;

  li::marker {
    font-weight: 600;
  }

  h3 {
    margin: 0 0 4px;
    font-size: 14.5px;
    font-weight: 600;
  }

  p {
    margin-bottom: 8px;
  }
}

.path {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
}

.drop-zone {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 18px;
  border-radius: 14px;
  border: 2px dashed var(--super-dimmed);
  color: var(--dimmed);
  text-align: center;
  transition:
    border-color 120ms,
    background-color 120ms;

  &.dragging {
    border-color: rgb(var(--v-theme-primary));
    background: color-mix(
      in srgb,
      rgb(var(--v-theme-primary)) 8%,
      transparent
    );
  }
}

.success-message,
.error-message {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px !important;
}
</style>
