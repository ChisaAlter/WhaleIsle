import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import type { IndexInjection, WebServer } from '@deepseek-ai/dsh-host-webserver'
import * as HostPlugin from '../src/index.ts'
import { liveConfig, omitsGeneratedPage } from '../../../settings/settings/tests/live-config.ts'
import { plainConfig } from '../../../settings/settings/src/schema.ts'
import {
  DEFAULT_PREFERENCE, Config, apply,
} from '@deepseek-ai/dsh-client-ui-theme'
import { ThemeSettingsFields } from '../src/theme-settings.ts'

/** The Peer an index render speaks for; this listener reads no field of it. */
const PAGE_PEER = { principal: { kind: 'owner' } } as Parameters<WebServer['renderIndex']>[1]


/** Collect the injection table the way an index render or boot payload does. */
function collect(ctx: Context): IndexInjection[] {
  const table: IndexInjection[] = []
  ctx.emit('webserver/index-inject', table, PAGE_PEER)
  return table
}

/** Narrow a theme style or script row and return its text. */
function rowText(row: IndexInjection | undefined): string {
  if (row?.kind !== 'script' && row?.kind !== 'style') throw new Error('expected a style or script row')
  return row.text
}

describe('ui-theme host', () => {
  it('registers, validates, and disposes the durable theme namespace with its fiber', async () => {
    const ctx = new Context()
    const configuration = await liveConfig(ctx, { Config, apply })
    const { fiber } = configuration
    const initial = plainConfig(configuration.fiber.effectiveConfig)
    expect(initial).toMatchObject({ preference: DEFAULT_PREFERENCE, fontSize: 14, glassOpacity: 40 })
    expect(Object.keys(initial as Record<string, unknown>).sort()).toEqual(Object.keys(ThemeSettingsFields).sort())
    await configuration.update({
      preference: 'dark', fontSize: 16, activeDarkThemeId: 'custom-night',
      glassOpacity: 72, terminalOpacity: 83, transparentTheme: true, windowAcrylic: true,
      wallpaperImage: 'data:image/png;base64,AA==', backgroundEffectSpeed: 135,
      cursorEffectEnabled: true, metallicPaintEnabled: true, fontFamilyTerminal: 'Consolas',
    })
    expect(plainConfig(configuration.fiber.effectiveConfig)).toMatchObject({
      preference: 'dark', fontSize: 16, activeDarkThemeId: 'custom-night',
      glassOpacity: 72, terminalOpacity: 83, transparentTheme: true, windowAcrylic: true,
      wallpaperImage: 'data:image/png;base64,AA==', backgroundEffectSpeed: 135,
      cursorEffectEnabled: true, metallicPaintEnabled: true, fontFamilyTerminal: 'Consolas',
    })
    await expect(configuration.update({ glassOpacity: 101 })).rejects.toThrow()
    await expect(configuration.update({ preference: 'sepia' })).rejects.toThrow()
    await expect(configuration.update({ fontSize: 9 })).rejects.toThrow()
    await expect(configuration.update({ fontSize: 23 })).rejects.toThrow()
    await expect(configuration.update({ fontSizeCode: 21 })).rejects.toThrow()
    await expect(configuration.update({ terminalFontSize: 9 })).rejects.toThrow()
    await fiber.dispose()
  })

  it('answers each collection with the current durable preference until disposal', async () => {
    const ctx = new Context()
    ctx.on('webserver/index-inject', (table) => {
      table.push({ kind: 'script', placement: 'head', text: 'window.afterTheme=true' })
    })
    const configuration = await liveConfig(ctx, { Config, apply })
    const { fiber } = configuration
    const rows = collect(ctx)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({ kind: 'style' })
    expect(rows[1]).toMatchObject({ kind: 'script', placement: 'body' })
    expect(rows[2]).toMatchObject({ kind: 'script', placement: 'head', text: 'window.afterTheme=true' })
    expect(rowText(rows[0])).toContain('@media(prefers-color-scheme:dark)')
    expect(rowText(rows[1])).toContain('const preference = "system"')
    expect(rowText(rows[1])).toContain('const lightTokens = {"--dsh-sidebar-rail-fill":"transparent"}')
    expect(rowText(rows[1])).toContain('"14px"')
    expect(rowText(rows[1])).toContain('const glassOpacity = 40')
    expect(rowText(rows[1])).not.toContain('--dsh-font-family')
    await configuration.update({ preference: 'dark', fontSize: 22, terminalFontSize: 18, fontFamilyTerminal: 'MesloLGS NF' })
    expect(rowText(collect(ctx)[1])).toContain('"--dsh-terminal-font-size", "18px"')
    expect(rowText(collect(ctx)[1])).toContain('"--dsh-font-family-terminal", "\\"MesloLGS NF\\""')
    expect(rowText(collect(ctx)[0])).toContain('color-scheme:dark')
    expect(rowText(collect(ctx)[1])).toContain('const preference = "dark"')
    expect(rowText(collect(ctx)[1])).toContain('"22px"')
    await fiber.dispose()
    expect(collect(ctx)).toEqual([{ kind: 'script', placement: 'head', text: 'window.afterTheme=true' }])
  })

  it('uses the system preference without a settings provider', async () => {
    const ctx = new Context()
    await ctx.plugin({ Config, apply }).await()
    expect(rowText(collect(ctx)[1])).toContain('const preference = "system"')
  })


})

it('keeps its own instance off the generated Settings pages', () => omitsGeneratedPage(ctx => ctx.plugin(HostPlugin)))
