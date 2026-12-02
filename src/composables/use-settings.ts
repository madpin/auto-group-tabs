import { useStorage } from './chrome'
import { defaultSettings, normalizeSettings, Settings } from '@/util/settings'

/**
 * Get the user's global behavior settings from storage
 */
export function useSettings() {
  return useStorage<Settings>(
    'settings',
    { ...defaultSettings },
    {
      loadMapper: normalizeSettings,
    },
  )
}
