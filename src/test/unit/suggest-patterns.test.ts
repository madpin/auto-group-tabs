import { describe, expect, it } from 'vitest'
import en from '@/locale/en/messages.json'
import {
  registrableDomain,
  suggestGroupTitle,
  suggestPatterns,
} from '@/util/suggest-patterns'
import type { Translation } from '@/util/types'

const msg = Object.fromEntries(
  Object.entries(en).map(([key, { message }]) => [key, message]),
) as Translation

const patternsOf = (url: string) =>
  suggestPatterns(url, msg).map(({ patterns }) => patterns.join(' '))

describe('suggestPatterns', () => {
  it('offers subnet scopes for IPv4 addresses', () => {
    expect(patternsOf('http://192.168.1.20:8080/admin/status')).toEqual([
      '192.168.1.20:8080',
      '192.168.1.*',
      '192.*',
      '192.168.*',
      '192.168.1.20:8080/admin/*',
      'http://192.168.1.20:8080/admin/status',
    ])
  })

  it('offers site, domain, section and page scopes', () => {
    expect(patternsOf('https://docs.github.com/en/actions?x=1#top')).toEqual([
      'docs.github.com',
      '*.github.com',
      'docs.github.com/en/*',
      'https://docs.github.com/en/actions?x=1',
    ])
  })

  it('drops www. and offers subdomains of bare domains', () => {
    expect(patternsOf('https://www.example.com/')).toEqual([
      'example.com',
      '*.example.com',
    ])
    expect(patternsOf('https://example.com/')).toEqual([
      'example.com',
      '*.example.com',
    ])
  })

  it('skips subdomains for dotless hosts', () => {
    expect(patternsOf('http://localhost:3000/')).toEqual(['localhost:3000'])
  })

  it('handles browser pages', () => {
    const patterns = patternsOf('chrome://settings/privacy')
    expect(patterns[0]).toBe('chrome://settings/privacy chrome://settings/privacy/*')
    expect(patterns).toContain('chrome://*')
  })

  it('returns nothing for unparseable URLs', () => {
    expect(suggestPatterns('nope', msg)).toEqual([])
  })
})

it('finds registrable domains', () => {
  expect(registrableDomain('a.b.github.com')).toBe('github.com')
  expect(registrableDomain('shop.example.co.uk')).toBe('example.co.uk')
  expect(registrableDomain('github.io')).toBe('github.io')
})

it('suggests group titles', () => {
  expect(suggestGroupTitle('https://docs.github.com/x', msg)).toBe('Github')
  expect(suggestGroupTitle('http://192.168.1.1/', msg)).toBe('Local network')
  expect(suggestGroupTitle('chrome://settings', msg)).toBe('')
})
