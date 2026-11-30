/** Shared SegmentedTabs frosted-glass track, translucent indicator, and Pill reset declarations. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/SegmentedTabs.module.css', import.meta.url)), 'utf8')

describe('SegmentedTabs styles', () => {
  it('uses crisp frosted-glass material without cloudy inner glow and resets nested Pill styles on tabs', () => {
    expect(css).toContain('background: var(--dsw-specific-input-major);')
    expect(css).toContain('backdrop-filter: var(--dsw-menu-backdrop-filter);')
    expect(css).toContain('box-shadow: var(--dsw-elevation-stroke);')
    expect(css).not.toContain('inset 0 0 12px')
    expect(css).toContain('background: var(--dsw-alias-interactive-bg-active);')
    expect(css).not.toContain('--dsw-alias-bg-module-platform')
    expect(css).toMatch(/\.tabs\s+\.tab\s*\{[\s\S]*background:\s*transparent;\s*backdrop-filter:\s*none;\s*box-shadow:\s*none;/)
    expect(css).toContain(":global(html[data-dsh-skin='codex']) .tabs")
    expect(css).toContain(":global(html[data-dsh-skin='claude']) .tabs")
    expect(css).toMatch(/:global\(html\[data-dsh-skin='codex'\]\)\s+\.tabs\s+\.tab,\s*:global\(html\[data-dsh-skin='claude'\]\)\s+\.tabs\s+\.tab\s*\{\s*box-shadow:\s*none;/)
  })
})
