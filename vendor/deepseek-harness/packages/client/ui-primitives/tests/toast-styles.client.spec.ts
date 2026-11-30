/** Shared Toast frosted-glass surface, elevation stroke, semantic tone tinting, and flat-skin reset. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/Toast.module.css', import.meta.url)), 'utf8')

describe('Toast styles', () => {
  it('uses the shared frosted-glass menu fill, hairline elevation, and semantic error styling', () => {
    expect(css).toContain('background: var(--dsw-specific-menu);')
    expect(css).toContain('backdrop-filter: var(--dsw-menu-backdrop-filter);')
    expect(css).toContain('box-shadow: var(--dsw-elevation-prominent);')
    expect(css).toContain('color: var(--dsw-alias-label-primary);')
    expect(css).toContain(".toast[data-tone='error']")
    expect(css).toContain('var(--dsw-alias-state-error-primary)')
    expect(css).toMatch(/\.icon\s*\{[\s\S]*background:\s*transparent;/)
    expect(css).toContain(":global(html[data-dsh-skin='codex']) .toast")
    expect(css).toContain(":global(html[data-dsh-skin='claude']) .toast")
    expect(css).not.toContain('var(--dsw-alias-toast-bg)')
  })
})
