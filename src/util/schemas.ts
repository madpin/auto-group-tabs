import { z } from 'zod'
import { inputPattern } from './helpers'
import { sortDirections, sortModes } from './group-sort'
import { colors } from './resources'

export const SaveOptionsSchema = z.object({
  strict: z.boolean().default(false),
  merge: z.boolean().default(false),
  // Keep all tabs of this group together in a window of their own
  dedicatedWindow: z.boolean().default(false),
  // Keep the tabs inside the group in order
  sort: z.enum(sortModes).default('none'),
  sortDirection: z.enum(sortDirections).default('asc'),
  sortRegex: z.string().default(''),
})

const matcherPatternRegex = new RegExp(inputPattern)

export const GroupConfigurationSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  color: z.enum(colors),
  // Very old exports may lack options altogether
  options: SaveOptionsSchema.default({
    strict: false,
    merge: false,
    dedicatedWindow: false,
    sort: 'none',
    sortDirection: 'asc',
    sortRegex: '',
  }),
  matchers: z
    .array(
      z
        .string()
        .refine(
          pattern => matcherPatternRegex.test(pattern),
          'Invalid URL Pattern',
        ),
    )
    .refine(
      matchers => new Set(matchers).size === matchers.length,
      'Duplicate URL Patterns are not allowed',
    ),
})

export const GroupConfigurationSchemas = z
  .array(GroupConfigurationSchema)
  .refine(groupConfigurations => {
    const groupConfigurationIds = new Set(
      groupConfigurations.map(groupConfiguration => groupConfiguration.id),
    )

    return groupConfigurationIds.size === groupConfigurations.length
  }, 'Duplicate group configuration IDs are not allowed')
