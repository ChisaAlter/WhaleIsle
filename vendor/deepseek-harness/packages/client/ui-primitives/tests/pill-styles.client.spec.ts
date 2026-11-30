/** Shared Pill frosted-glass surface, hairline stroke, and flat-skin resets. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/Pill.module.css', import.meta.url)), 'utf8')

function declarations(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*')
  const rule = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css)
  if (rule === null) throw new Error(`Pill.module.css has no ${selector} rule`)
  return rule[1] ?? ''
}

describe('Pill styles', () => {
  it('uses a crisp frosted-glass surface with a 0.5px elevation stroke and no cloudy inner glow', () => {
    const pill = declarations('.pill')
    expect(pill).toContain('border: 0;')
    expect(pill).toContain('background: var(--dsw-specific-input-major);')
    expect(pill).toContain('backdrop-filter: var(--dsw-menu-backdrop-filter);')
    expect(pill).toContain('box-shadow: var(--dsw-elevation-stroke);')
    expect(pill).not.toContain('inset 0 0 12px')
    expect(pill).toContain('--dsw-elevation-stroke-color: var(--dsw-alias-border-l2);')
    expect(pill).toContain('corner-shape: round;')
  })

  it('uses translucent surface mixing for active state and removes blur on codex and claude skins', () => {
    const active = declarations('.active')
    expect(active).not.toContain('--dsw-alias-button-ghost-active-fill')
    expect(active).toContain('background: color-mix(in srgb, var(--dsw-specific-input-major), var(--dsw-alias-label-primary) 10%);')

    const flatSkin = declarations(":global(html[data-dsh-skin='codex']) .pill, :global(html[data-dsh-skin='claude']) .pill")
    expect(flatSkin).toContain('backdrop-filter: none;')
    expect(flatSkin).toContain('box-shadow: var(--dsw-elevation-stroke);')
  })
})
