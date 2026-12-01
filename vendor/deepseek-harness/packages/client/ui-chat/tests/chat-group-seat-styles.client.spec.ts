/**
 * Process-group header row geometry as CSS text. jsdom has no layout, so these
 * pin the declarations that give running and idle process headers one shared height.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const read = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/client/chat/${name}`, import.meta.url)), 'utf8')

function declarationsFrom(source: string, selector: string): string[] {
  const declarationText = source.replace(/\/\*[\s\S]*?\*\//g, ' ')
  const rule = new RegExp(`(?:^|[{}])\\s*${selector.replace(/[.[\]():*+^$\\]/g, '\\$&')}\\s*\\{([^{}]*)\\}`).exec(declarationText)
  if (rule === null) throw new Error(`no \`${selector}\` rule`)
  return (rule[1] ?? '').split(';').map(part => part.trim()).filter(Boolean)
}

describe('process group header geometry', () => {
  it('pads running and idle process headers vertically without changing their line box', () => {
    const css = read('ChatGroupSeat.module.css')
    expect(declarationsFrom(css, '.title')).toEqual(expect.arrayContaining([
      'padding: 8px 0',
      'line-height: calc(24px + var(--dsh-content-font-delta, 0px))',
    ]))
    expect(css).not.toMatch(/\.title\[aria-expanded="true"\]\s*\{[^}]*padding-bottom/)
  })
})
