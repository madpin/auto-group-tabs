import type { Translation } from './types'

export type PatternPreset = {
  id: string
  icon: string
  title: string
  description: string
  patterns: string[]
}

/**
 * Ready-made pattern collections for common use cases
 */
export function getPatternPresets(msg: Translation): PatternPreset[] {
  return [
    {
      id: 'local-network',
      icon: 'mdi-lan',
      title: msg.presetLocalNetworkTitle,
      description: msg.presetLocalNetworkDescription,
      patterns: [
        '192.168.*',
        '10.*',
        // 172.16.0.0 – 172.31.255.255 can't be expressed with wildcards
        String.raw`/^https?:\/\/172\.(1[6-9]|2\d|3[01])\.\d+\.\d+(:\d+)?(\/.*)?$/`,
      ],
    },
    {
      id: 'ip-192',
      icon: 'mdi-ip-network',
      title: msg.presetIp192Title,
      description: msg.presetIp192Description,
      patterns: ['192.*'],
    },
    {
      id: 'localhost',
      icon: 'mdi-laptop',
      title: msg.presetLocalhostTitle,
      description: msg.presetLocalhostDescription,
      patterns: ['localhost', '127.0.0.1', '[::1]'],
    },
    {
      id: 'local-domains',
      icon: 'mdi-home-variant',
      title: msg.presetLocalDomainsTitle,
      description: msg.presetLocalDomainsDescription,
      patterns: ['*.local', '*.lan', '*.internal', '*.home.arpa'],
    },
    {
      id: 'browser',
      icon: 'mdi-cog-outline',
      title: msg.presetBrowserPagesTitle,
      description: msg.presetBrowserPagesDescription,
      patterns:
        __TARGET__ === 'gecko' ? ['/^about:/'] : ['chrome://*', 'edge://*'],
    },
  ]
}
