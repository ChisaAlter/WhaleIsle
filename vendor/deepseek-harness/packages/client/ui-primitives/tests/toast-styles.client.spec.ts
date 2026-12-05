/** Shared Toast frosted-glass surface, elevation stroke, semantic tone tinting, and flat-skin reset. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/Toast.module.css', import.meta.url)), 'utf8')

describe('Toast styles', () => {
  it('docks bottom-right with elevated frosted surface, semantic strokes, icon badges, and action chips', () => {
    expect(css).toContain('right: 20px;')
    expect(css).toContain('bottom: 20px;')
    expect(css).toContain('flex-direction: column-reverse;')
    expect(css).toContain('align-items: flex-end;')
    expect(css).toContain('z-index: 1200;')
    expect(css).toContain('var(--dsw-alias-bg-layer-3')
    expect(css).toContain('var(--dsw-specific-menu)')
    expect(css).toContain('backdrop-filter: var(--dsw-menu-backdrop-filter);')
    expect(css).toContain('var(--dsw-shadow-lv3)')
    expect(css).toContain('color: var(--dsw-alias-label-primary);')
    expect(css).toContain(".toast[data-tone='error']")
    expect(css).toContain(".toast[data-tone='warning']")
    expect(css).toContain(".toast[data-tone='success']")
    expect(css).toContain('var(--dsw-alias-state-error-primary)')
    expect(css).toMatch(/\.icon\s*\{[\s\S]*width:\s*20px;[\s\S]*height:\s*20px;[\s\S]*border-radius:\s*var\(--dsw-radius-compact\);/)
    expect(css).toMatch(/\.action\s*\{[\s\S]*height:\s*26px;[\s\S]*border-radius:\s*var\(--dsw-radius-sm\);/)
    expect(css).toContain(":global(html[data-dsh-skin='codex']) .toast")
    expect(css).toContain(":global(html[data-dsh-skin='claude']) .toast")
    expect(css).not.toContain('var(--dsw-alias-toast-bg)')
    expect(css).not.toContain('left: 50%;')
  })
})
