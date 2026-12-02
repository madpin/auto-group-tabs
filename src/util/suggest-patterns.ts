import { deriveMatcherOptions } from './derive-matcher-options'
import { isValidPattern } from './match'
import type { Translation } from './types'

export type PatternSuggestion = {
  id: string
  /** All patterns added when choosing this suggestion (usually one) */
  patterns: string[]
  label: string
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

// Second-level labels that commonly act as public suffixes (e.g. example.co.uk)
const SECOND_LEVEL_SUFFIXES = new Set([
  'co',
  'com',
  'net',
  'org',
  'gov',
  'edu',
  'ac',
  'ne',
  'or',
])

/**
 * The registrable domain of a host name, e.g. docs.github.com → github.com
 * (a heuristic, good enough for suggestions)
 */
export function registrableDomain(hostname: string): string {
  const labels = hostname.split('.')
  if (labels.length <= 2) return hostname

  const tld = labels.at(-1)!
  const second = labels.at(-2)!
  const keep = tld.length === 2 && SECOND_LEVEL_SUFFIXES.has(second) ? 3 : 2
  return labels.slice(-keep).join('.')
}

/**
 * Suggest patterns for a URL, from most to least specific useful scope.
 * The first suggestion is the recommended default.
 */
export function suggestPatterns(
  rawUrl: string,
  msg: Translation,
): PatternSuggestion[] {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return []
  }

  if (!/^https?:$/.test(url.protocol)) {
    // Browser pages, extensions, files etc.
    return deriveMatcherOptions(rawUrl, msg)
      .filter(option => option.patterns.every(isValidPattern))
      .map((option, index) => ({
        id: `derived-${index}`,
        patterns: option.patterns,
        label: option.description,
      }))
  }

  const suggestions: PatternSuggestion[] = []
  const add = (id: string, pattern: string, label: string) => {
    if (!isValidPattern(pattern)) return
    if (suggestions.some(({ patterns }) => patterns[0] === pattern)) return
    suggestions.push({ id, patterns: [pattern], label })
  }

  const { hostname, host, port } = url
  const portSuffix = port ? `:${port}` : ''
  const ip = hostname.match(IPV4)

  if (ip) {
    const [, a, b, c] = ip
    add('device', host, msg.popupScopeDevice)
    add('subnet-24', `${a}.${b}.${c}.*`, msg.popupScopeNetworkLocal)
    add('subnet-8', `${a}.*`, msg.popupScopeNetworkAll.replace('%s', `${a}.*`))
    add('subnet-16', `${a}.${b}.*`, msg.popupScopeNetworkWide)
  } else {
    const site = hostname.replace(/^www\./, '')
    const domain = registrableDomain(site)

    add('site', `${site}${portSuffix}`, msg.popupScopeSite)
    if (domain !== site || hostname.startsWith('www.')) {
      add('domain', `*.${domain}`, msg.popupScopeDomain.replace('%s', domain))
    } else if (domain.includes('.')) {
      // Hosts without dots (localhost, intranet names) have no subdomains
      add('subdomains', `*.${domain}`, msg.popupScopeSubdomains)
    }
  }

  // A section of the site, e.g. github.com/loilo/*
  const [firstSegment] = url.pathname.split('/').filter(Boolean)
  if (firstSegment) {
    const base = ip ? host : `${hostname.replace(/^www\./, '')}${portSuffix}`
    add(
      'section',
      `${base}/${firstSegment}/*`,
      msg.popupScopeSection.replace('%s', `/${firstSegment}/`),
    )
  }

  // Only this exact page (without the fragment)
  const exact = `${url.origin}${url.pathname}${url.search}`
  if (exact !== `${url.origin}/`) {
    add('page', exact, msg.popupScopePage)
  }

  return suggestions
}

/**
 * A sensible title for a new group created for a URL,
 * e.g. https://docs.github.com → "Github"
 */
export function suggestGroupTitle(rawUrl: string, msg: Translation): string {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return ''
  }

  if (!/^https?:$/.test(url.protocol)) return ''
  if (IPV4.test(url.hostname) || url.hostname === 'localhost') {
    return msg.presetLocalNetworkGroupTitle
  }

  const name = registrableDomain(url.hostname).split('.')[0]
  return name.slice(0, 1).toUpperCase() + name.slice(1)
}
