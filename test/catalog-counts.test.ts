import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { WAREHOUSE_CATALOG } from '../src/warehouse-catalog.js'

// A rank is the "#12 of 100" prefix on why. Entries added later say they have no usage count.
const ranked = (why: string) => /^#\d+\b/.test(why)

describe('warehouse catalog counts', () => {
  it('README and the commands doc match the catalog', () => {
    const total = WAREHOUSE_CATALOG.length
    const built = WAREHOUSE_CATALOG.filter((s) => s.readiness === 'built').length
    const planned = WAREHOUSE_CATALOG.filter((s) => s.readiness === 'planned').length
    const withRank = WAREHOUSE_CATALOG.filter((s) => ranked(s.why)).length
    const reviews = WAREHOUSE_CATALOG.filter((s) => s.category === 'reviews')
    const reviewsBuilt = reviews.filter((s) => s.readiness === 'built').length
    const readme = readFileSync('README.md', 'utf8')
    const commands = readFileSync('docs/COMMANDS.md', 'utf8')

    expect(readme).toContain(`${total} more in the warehouse catalog`)
    expect(readme).toContain(`${built} have connector code`)
    expect(readme).toContain(`${planned} are still to build`)
    expect(readme).toContain(`${reviews.length} review tools, ${reviewsBuilt} with connectors`)
    expect(commands).toContain(`${total} tools in the catalog, ${withRank} of them ranked by usage. ${built} have warehouse connectors`)
  })
})
