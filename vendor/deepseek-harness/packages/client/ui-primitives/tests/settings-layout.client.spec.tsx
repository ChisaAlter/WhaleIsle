// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SettingsDirtyBar, SettingsFieldRow, SettingsGroup, SettingsPage, SettingsPageHeader, SettingsRow, SettingsTextarea,
} from '../src/index.ts'
import css from '../src/settings-layout/SettingsLayout.module.css'

const layoutCss = readFileSync(resolve(import.meta.dirname, '../src/settings-layout/SettingsLayout.module.css'), 'utf8')

afterEach(cleanup)

describe('SettingsLayout primitives', () => {
  it('renders SettingsPage with data-settings-page and optional maxWidth override', () => {
    const { container, rerender } = render(
      <SettingsPage className="custom-page">
        <div>Content</div>
      </SettingsPage>,
    )
    const page = container.querySelector<HTMLElement>('[data-settings-page]')!
    expect(page).toBeTruthy()
    expect(page.classList.contains(css.page!)).toBe(true)
    expect(page.classList.contains('custom-page')).toBe(true)
    expect(page.style.maxWidth).toBe('')

    rerender(
      <SettingsPage maxWidth={640}>
        <div>Content</div>
      </SettingsPage>,
    )
    expect(page.style.maxWidth).toBe('640px')
  })

  it('renders SettingsPageHeader with title, description, badges, and actions', () => {
    render(
      <SettingsPageHeader
        title="远程网关"
        description="管理本地与中继连接参数"
        badges={<span>Beta</span>}
        actions={<button type="button">刷新状态</button>}
      />,
    )
    expect(screen.getByRole('heading', { name: '远程网关' })).toBeTruthy()
    expect(screen.getByText('管理本地与中继连接参数')).toBeTruthy()
    expect(screen.getByText('Beta')).toBeTruthy()
    expect(screen.getByRole('button', { name: '刷新状态' })).toBeTruthy()
  })

  it('renders SettingsGroup with title, action, card container, and description', () => {
    const { container } = render(
      <SettingsGroup
        title="连接方式"
        action={<button type="button">重置</button>}
        description="修改将在保存后生效"
      >
        <SettingsRow title="自动连接" control={<input type="checkbox" aria-label="自动连接" />} />
      </SettingsGroup>,
    )
    expect(screen.getByText('连接方式')).toBeTruthy()
    expect(screen.getByRole('button', { name: '重置' })).toBeTruthy()
    expect(screen.getByText('修改将在保存后生效')).toBeTruthy()
    expect(container.querySelector(`.${css.card!}`)).toBeTruthy()
  })

  it('renders SettingsRow with title, badge, description, control, alignTop, and extra content', () => {
    const { container } = render(
      <SettingsRow
        title="启用中继"
        badge={<span>推荐</span>}
        description="通过 TLS 中继加密连接"
        control={<button type="button">切换</button>}
        alignTop
      >
        <div>附加说明</div>
      </SettingsRow>,
    )
    const row = container.querySelector(`.${css.row!}`)!
    expect(row.classList.contains(css.rowTop!)).toBe(true)
    expect(screen.getByText('启用中继')).toBeTruthy()
    expect(screen.getByText('推荐')).toBeTruthy()
    expect(screen.getByText('通过 TLS 中继加密连接')).toBeTruthy()
    expect(screen.getByRole('button', { name: '切换' })).toBeTruthy()
    expect(screen.getByText('附加说明')).toBeTruthy()
  })

  it('renders SettingsFieldRow with htmlFor label association, reset action, hint, and error alert', () => {
    render(
      <SettingsFieldRow
        label="STUN 服务器"
        htmlFor="stun-input"
        badge={<span>高级</span>}
        reset={<button type="button">恢复默认</button>}
        hint="每行填写一个 STUN/TURN URL"
        error="地址格式无效"
      >
        <SettingsTextarea id="stun-input" mono aria-invalid="true" defaultValue="invalid" />
      </SettingsFieldRow>,
    )
    const input = screen.getByLabelText('STUN 服务器') as HTMLTextAreaElement
    expect(input.tagName).toBe('TEXTAREA')
    expect(input.classList.contains(css.textarea!)).toBe(true)
    expect(input.classList.contains(css.textareaMono!)).toBe(true)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('高级')).toBeTruthy()
    expect(screen.getByRole('button', { name: '恢复默认' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('地址格式无效')
    expect(screen.getByText('每行填写一个 STUN/TURN URL')).toBeTruthy()
  })

  it('renders SettingsFieldRow non-label heading and description alias when htmlFor is omitted', () => {
    render(
      <SettingsFieldRow label="只读字段" description="仅展示">
        <span>value</span>
      </SettingsFieldRow>,
    )
    expect(screen.getByText('只读字段').tagName).toBe('SPAN')
    expect(screen.getByText('仅展示')).toBeTruthy()
  })

  it('renders SettingsDirtyBar only when dirty or visible, and wires discard/save/busy/disabled states', () => {
    const onDiscard = vi.fn()
    const onSave = vi.fn()
    const view = render(<SettingsDirtyBar dirty={false} onDiscard={onDiscard} onSave={onSave} />)
    expect(screen.queryByRole('region')).toBeNull()

    view.rerender(<SettingsDirtyBar dirty onDiscard={onDiscard} onSave={onSave} />)
    const region = screen.getByRole('region', { name: '有未保存的更改' })
    expect(region.querySelector('[data-state="warning"]')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '放弃' }))
    expect(onDiscard).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: '保存更改' }))
    expect(onSave).toHaveBeenCalledOnce()

    view.rerender(
      <SettingsDirtyBar
        visible
        message="Unsaved edits"
        discardLabel="Discard"
        saveLabel="Save"
        saveDisabled
        onDiscard={onDiscard}
        onSave={onSave}
      />,
    )
    expect(screen.getByRole('region', { name: 'Unsaved edits' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Discard' })).toHaveProperty('disabled', false)
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)

    view.rerender(
      <SettingsDirtyBar
        dirty
        busy
        onDiscard={onDiscard}
        onSave={onSave}
      />,
    )
    expect(screen.getByRole('button', { name: '放弃' })).toHaveProperty('disabled', true)
    const saveButton = screen.getByRole('button', { name: '保存更改' })
    expect(saveButton).toHaveProperty('disabled', true)
    expect(saveButton.getAttribute('aria-busy')).toBe('true')
  })

  it('uses official theme tokens and elevation rules in SettingsLayout.module.css', () => {
    expect(layoutCss).toContain('max-width: 720px;')
    expect(layoutCss).toContain('var(--dsw-radius-md)')
    expect(layoutCss).toContain('var(--dsw-alias-settings-card-fill')
    expect(layoutCss).toContain('0.5px solid var(--dsw-alias-border-l2)')
    expect(layoutCss).toContain('0.5px solid var(--dsw-alias-border-l1)')
    expect(layoutCss).toContain('var(--dsw-menu-backdrop-filter)')
    expect(layoutCss).toContain('var(--dsw-shadow-lv2)')
    expect(layoutCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })
})
