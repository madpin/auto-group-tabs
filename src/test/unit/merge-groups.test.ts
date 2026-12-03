import { expect, it } from 'vitest'
import { mergeGroupConfigurations } from '@/util/group-configurations'
import { GroupConfigurationSchemas } from '@/util/schemas'
import type { GroupConfiguration } from '@/util/types'

const group = (
  title: string,
  color: GroupConfiguration['color'],
  matchers: string[],
): GroupConfiguration => ({
  id: crypto.randomUUID(),
  title,
  color,
  matchers,
  options: {
    strict: false,
    merge: false,
    dedicatedWindow: false,
    sort: 'none',
    sortDirection: 'asc',
    sortRegex: '',
  },
})

it('unites patterns of groups with the same title & color', () => {
  const existing = [group('Work', 'blue', ['github.com'])]
  const incoming = [group('Work', 'blue', ['github.com', 'gitlab.com'])]

  const result = mergeGroupConfigurations(existing, incoming)

  expect(result.groups).toHaveLength(1)
  expect(result.groups[0].matchers).toEqual(['github.com', 'gitlab.com'])
  expect(result.groups[0].id).toBe(existing[0].id)
  expect(result).toMatchObject({ added: 0, merged: 1 })
})

it('appends other groups with fresh IDs', () => {
  const shared = group('LAN', 'cyan', ['192.*'])
  const result = mergeGroupConfigurations(
    [shared],
    [{ ...shared, color: 'red' }, group('Work', 'blue', [])],
  )

  expect(result.groups.map(({ title, color }) => `${title}/${color}`)).toEqual([
    'LAN/cyan',
    'LAN/red',
    'Work/blue',
  ])
  expect(new Set(result.groups.map(({ id }) => id)).size).toBe(3)
  expect(result).toMatchObject({ added: 2, merged: 0 })
})

it('does not mutate its inputs', () => {
  const existing = [group('Work', 'blue', ['a.com'])]
  mergeGroupConfigurations(existing, [group('Work', 'blue', ['b.com'])])
  expect(existing[0].matchers).toEqual(['a.com'])
})

it('accepts export files of the original extension', () => {
  // Exports of the original extension lack the newer "dedicatedWindow" option
  const originalExport = [
    {
      id: crypto.randomUUID(),
      title: 'Docs',
      color: 'purple',
      matchers: ['*.example.com'],
      options: { strict: true, merge: false },
    },
  ]

  const parsed = GroupConfigurationSchemas.parse(originalExport)
  expect(parsed[0].options).toEqual({
    strict: true,
    merge: false,
    dedicatedWindow: false,
    sort: 'none',
    sortDirection: 'asc',
    sortRegex: '',
  })
})
