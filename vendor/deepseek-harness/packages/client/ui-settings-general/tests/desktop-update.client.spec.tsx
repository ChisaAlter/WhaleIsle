// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { DesktopUpdateIndicator } from '../src/client/DesktopUpdateIndicator.tsx'
import type { DesktopUpdateBridge, DesktopUpdatePresentation } from '../src/types.ts'
import { DesktopUpdateSource } from '../src/client/desktop-update-source.ts'
import { en, zh } from '../src/client/locales.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

type SettingsTranslate = PropsLocale<'settings'>['t']

function translate(dictionary: typeof zh | typeof en): SettingsTranslate {
  const messages: Readonly<Record<string, string>> = dictionary
  return (key, params) => Object.entries(params ?? {})
    .reduce((message, [name, value]) => message.replaceAll(`{${name}}`, String(value)),
      messages[key] ?? key)
}

function fixture() {
  let listener: ((state: DesktopUpdatePresentation) => void) | undefined
  const status = Promise.withResolvers<DesktopUpdatePresentation>()
  const unsubscribe = vi.fn()
  const open = vi.fn(async () => {})
  const bridge: DesktopUpdateBridge = {
    status: () => status.promise,
    open,
    subscribe: (next) => { listener = next; return unsubscribe },
  }
  const source = new DesktopUpdateSource(bridge)
  const subscribe = (notify: () => void) => source.store.subscribe(notify)
  const snapshot = () => source.store.getSnapshot()
  function Indicator({ hidden = false, dictionary = zh }: {
    hidden?: boolean
    dictionary?: typeof zh | typeof en
  }) {
    const state = useSyncExternalStore(subscribe, snapshot)
    return <DesktopUpdateIndicator hidden={hidden} t={translate(dictionary)} view={state} onOpen={() => { source.open() }} />
  }
  const view = render(<Indicator />)
  const unmount = view.unmount
  view.unmount = () => { source.dispose(); unmount() }
  return { open, status, unsubscribe, view, Indicator, source, emit: async (state: DesktopUpdatePresentation) => {
    await act(async () => { listener?.(state) })
  } }
}

const available = { phase: 'available', version: '1.0.1' } as const

it('renders nothing outside the Desktop carrier', () => {
  const source = new DesktopUpdateSource(undefined)
  const view = render(<DesktopUpdateIndicator hidden={false} t={translate(zh)}
    view={source.store.getSnapshot()} onOpen={() => { source.open() }} />)
  source.open()
  source.dispose()
  expect(view.container.innerHTML).toBe('')
})

it('keeps the newest event, hides for connection priority, and invokes only the shell action', async () => {
  const f = fixture()
  try {
    await f.emit(available)
    await act(async () => { f.status.resolve({ phase: 'idle' }) })
    fireEvent.click(screen.getByRole('button', { name: '新版本' }))
    await act(async () => {})
    expect(f.open).toHaveBeenCalledOnce()
    f.view.rerender(<f.Indicator hidden />)
    expect(screen.queryByRole('button')).toBeNull()
    await f.emit({ phase: 'downloading', version: available.version, percent: 58 })
    f.view.rerender(<f.Indicator />)
    fireEvent.click(screen.getByRole('button', { name: '58%…' }))
    expect(f.open).toHaveBeenCalledTimes(2)
    await f.emit({ phase: 'error', version: available.version, failure: 'download' })
    const retry = screen.getByRole('button', { name: '重试更新' })
    fireEvent.focus(retry)
    expect((await screen.findByRole('tooltip')).textContent).toBe('下载更新失败，请重试。')
    fireEvent.click(screen.getByRole('button', { name: '重试更新' }))
    expect(f.open).toHaveBeenCalledTimes(3)
  } finally { f.view.unmount(); f.status.resolve(available) }
  expect(f.unsubscribe).toHaveBeenCalledOnce()
})

it('keeps bridge failures actionable and ignores status completion after unmount', async () => {
  const f = fixture()
  await act(async () => { f.status.reject(new Error('IPC unavailable')) })
  f.open.mockRejectedValueOnce(new Error('IPC unavailable'))
  fireEvent.click(screen.getByRole('button', { name: '重试更新' }))
  await act(async () => {})
  f.view.unmount()
  const late = fixture()
  late.view.unmount()
  await act(async () => { late.status.resolve(available) })
  expect(late.unsubscribe).toHaveBeenCalledOnce()
})

it('accepts initial status, coalesces actions, and ignores late events and action rejection after disposal', async () => {
  const f = fixture()
  const pending = Promise.withResolvers<undefined>()
  try {
    await act(async () => { f.status.resolve(available) })
    expect(screen.getByRole('button', { name: '新版本' })).toBeTruthy()
    await f.emit({ phase: 'verifying', version: available.version })
    f.source.open()
    expect(f.open).not.toHaveBeenCalled()
    await f.emit(available)
    f.open.mockImplementationOnce(() => pending.promise)
    act(() => { f.source.open(); f.source.open() })
    expect(f.open).toHaveBeenCalledOnce()
    const state = f.source.store.getSnapshot()
    f.view.unmount()
    f.source.open()
    await f.emit({ phase: 'error', version: available.version, failure: 'install' })
    await act(async () => { pending.reject(new Error('late IPC failure')) })
    expect(f.source.store.getSnapshot()).toBe(state)
  } finally { pending.resolve(undefined); f.status.resolve(available) }
})

it('keeps an event newer than an initial-status failure', async () => {
  const f = fixture()
  try {
    await f.emit(available)
    await act(async () => { f.status.reject(new Error('stale initial request')) })
    expect(f.source.store.getSnapshot().failed).toBe(false)
  } finally { f.view.unmount(); f.status.resolve(available) }
})

it('renders the same semantic update in the active Web locale', async () => {
  const f = fixture()
  try {
    await f.emit(available)
    expect(screen.getByRole('button', { name: '新版本' })).toBeTruthy()
    f.view.rerender(<f.Indicator dictionary={en} />)
    expect(screen.getByRole('button', { name: 'Update' })).toBeTruthy()
  } finally { f.view.unmount(); f.status.resolve(available) }
})

it('shows fallback progress and error details when the shell omits optional fields', async () => {
  const f = fixture()
  try {
    await f.emit({ phase: 'downloading' })
    const progress = screen.getByRole('button', { name: '0%…' })
    fireEvent.focus(progress)
    expect((await screen.findByRole('tooltip')).textContent).toBe('0%…')
    await f.emit({ phase: 'downloading', version: '1.0.1' })
    fireEvent.focus(screen.getByRole('button', { name: '0%…' }))
    expect((await screen.findByRole('tooltip')).textContent).toContain('1.0.1')
    await f.emit({ phase: 'error' })
    fireEvent.focus(screen.getByRole('button', { name: '重试更新' }))
    expect((await screen.findByRole('tooltip')).textContent).toBe('安装更新失败，请稍后重试。')
  } finally { f.view.unmount(); f.status.resolve({ phase: 'idle' }) }
})

it.each(['checking', 'verifying', 'installing'] as const)('shows the phase and complete version during %s in both locales', async (phase) => {
  const f = fixture()
  try {
    await f.emit({ phase, version: '0.1.7-alpha.2' })
    fireEvent.focus(screen.getByRole('button'))
    expect((await screen.findByRole('tooltip')).textContent).toBe(`${zh[`desktop.update.${phase}`]}：0.1.7-alpha.2`)
    f.view.rerender(<f.Indicator dictionary={en} />)
    fireEvent.focus(screen.getByRole('button'))
    expect((await screen.findByRole('tooltip')).textContent).toBe(`${en[`desktop.update.${phase}`]}: 0.1.7-alpha.2`)
  } finally { f.view.unmount(); f.status.resolve({ phase: 'idle' }) }
})

it.each([
  ['checking', '正在检查更新…'],
  ['verifying', '正在校验更新文件…'],
  ['installing', '正在准备重启…'],
] as const)('retains the state label when %s has no version', async (phase, label) => {
  const f = fixture()
  try {
    await f.emit({ phase })
    fireEvent.focus(screen.getByRole('button', { name: label }))
    expect((await screen.findByRole('tooltip')).textContent).toBe(label)
  } finally { f.view.unmount(); f.status.resolve({ phase: 'idle' }) }
})

it('localizes fullscreen timeout guidance and preserves the retry action', async () => {
  const f = fixture()
  const copy: string[] = []
  try {
    await f.emit({ phase: 'error', failure: 'fullscreen-timeout', version: available.version })
    for (const dictionary of [zh, en]) {
      f.view.rerender(<f.Indicator dictionary={dictionary} />)
      fireEvent.focus(screen.getByRole('button'))
      copy.push((await screen.findByRole('tooltip')).textContent ?? '')
    }
    expect(copy).toMatchInlineSnapshot(`
      [
        "无法退出全屏，请退出全屏后重试更新",
        "Could not exit fullscreen. Exit fullscreen, then retry the update.",
      ]
    `)
    fireEvent.click(screen.getByRole('button'))
    expect(f.open).toHaveBeenCalledOnce()
  } finally { f.view.unmount(); f.status.resolve(available) }
})


it('keeps a configuration error actionable while download progress continues', async () => {
  const f = fixture()
  await f.emit({ phase: 'idle', configurationError: 'format' })
  const error = screen.getByRole('button', { name: '配置不可用' })
  fireEvent.click(error)
  await act(async () => {})
  expect(f.open).toHaveBeenCalledOnce()
  await f.emit({ phase: 'downloading', percent: 58, configurationError: 'cleanup' })
  fireEvent.click(screen.getByRole('button', { name: '配置不可用' }))
  await act(async () => {})
  expect(f.open).toHaveBeenCalledTimes(2)
  f.view.unmount()
  f.status.resolve({ phase: 'idle' })
})

it('opens download status while the original download action remains pending and coalesces status clicks', async () => {
  const f = fixture()
  const download = Promise.withResolvers<undefined>()
  const statusDialog = Promise.withResolvers<undefined>()
  try {
    await act(async () => { f.status.resolve(available) })
    f.open.mockImplementationOnce(() => download.promise).mockImplementationOnce(() => statusDialog.promise)
    fireEvent.click(screen.getByRole('button', { name: '新版本' }))
    await f.emit({ phase: 'downloading', percent: 12, version: available.version })
    const progress = screen.getByRole('button', { name: '12%…' })
    fireEvent.click(progress)
    fireEvent.click(progress)
    expect(f.open).toHaveBeenCalledTimes(2)
    await act(async () => { download.resolve(undefined) })
    expect(progress.getAttribute('aria-disabled')).toBe('true')
    await act(async () => { statusDialog.resolve(undefined) })
    expect(progress.getAttribute('aria-disabled')).toBe('false')
  } finally {
    f.view.unmount()
    download.resolve(undefined)
    statusDialog.resolve(undefined)
  }
})

it('renders only an icon without inline text across all visible update states and keeps full tooltip copy', async () => {
  const states: Array<{
    name: string
    presentation: import('../src/types.ts').DesktopUpdatePresentation
    zh: { label: string; detail: string | RegExp }
    en: { label: string; detail: string | RegExp }
  }> = [
    {
      name: 'available',
      presentation: { phase: 'available', version: '1.0.1' },
      zh: { label: zh['desktop.update.available'], detail: `${zh['desktop.update.available']}：1.0.1` },
      en: { label: en['desktop.update.available'], detail: `${en['desktop.update.available']}: 1.0.1` },
    },
    {
      name: 'checking',
      presentation: { phase: 'checking', version: '1.0.1' },
      zh: { label: zh['desktop.update.checking'], detail: `${zh['desktop.update.checking']}：1.0.1` },
      en: { label: en['desktop.update.checking'], detail: `${en['desktop.update.checking']}: 1.0.1` },
    },
    {
      name: 'downloading',
      presentation: { phase: 'downloading', version: '1.0.1', percent: 58 },
      zh: { label: '58%…', detail: /58%[\s\S]*1\.0\.1/ },
      en: { label: '58%…', detail: /58%[\s\S]*1\.0\.1/ },
    },
    {
      name: 'verifying',
      presentation: { phase: 'verifying', version: '1.0.1' },
      zh: { label: zh['desktop.update.verifying'], detail: `${zh['desktop.update.verifying']}：1.0.1` },
      en: { label: en['desktop.update.verifying'], detail: `${en['desktop.update.verifying']}: 1.0.1` },
    },
    {
      name: 'installing',
      presentation: { phase: 'installing', version: '1.0.1' },
      zh: { label: zh['desktop.update.installing'], detail: `${zh['desktop.update.installing']}：1.0.1` },
      en: { label: en['desktop.update.installing'], detail: `${en['desktop.update.installing']}: 1.0.1` },
    },
    {
      name: 'ready',
      presentation: { phase: 'ready', version: '1.0.1' },
      zh: { label: zh['desktop.update.ready'], detail: `${zh['desktop.update.ready']}：1.0.1` },
      en: { label: en['desktop.update.ready'], detail: `${en['desktop.update.ready']}: 1.0.1` },
    },
    {
      name: 'error',
      presentation: { phase: 'error', version: '1.0.1', failure: 'download' },
      zh: { label: zh['desktop.update.retry'], detail: zh['desktop.update.downloadFailed'] },
      en: { label: en['desktop.update.retry'], detail: en['desktop.update.downloadFailed'] },
    },
    {
      name: 'configurationError',
      presentation: { phase: 'idle', configurationError: 'format' },
      zh: { label: zh['desktop.channel.unavailable'], detail: zh['desktop.update.configuration.format'] },
      en: { label: en['desktop.channel.unavailable'], detail: en['desktop.update.configuration.format'] },
    },
  ]

  for (const [locale, dictionary] of [['zh', zh], ['en', en]] as const) {
    const f = fixture()
    try {
      for (const item of states) {
        await f.emit(item.presentation)
        f.view.rerender(<f.Indicator dictionary={dictionary} />)
        const expected = item[locale]
        const button = screen.getByRole('button', { name: expected.label })
        expect(button.textContent, `${locale}/${item.name} textContent`).toBe('')
        expect(button.children).toHaveLength(1)
        fireEvent.focus(button)
        const tooltipText = (await screen.findByRole('tooltip')).textContent ?? ''
        if (typeof expected.detail === 'string') {
          expect(tooltipText, `${locale}/${item.name} tooltip`).toBe(expected.detail)
        } else {
          expect(tooltipText, `${locale}/${item.name} tooltip`).toMatch(expected.detail)
        }
      }
    } finally {
      f.view.unmount()
      f.status.resolve({ phase: 'idle' })
    }

    const failedFixture = fixture()
    try {
      await act(async () => { failedFixture.status.reject(new Error('IPC unavailable')) })
      failedFixture.view.rerender(<failedFixture.Indicator dictionary={dictionary} />)
      const button = screen.getByRole('button', { name: dictionary['desktop.update.retry'] })
      expect(button.textContent, `${locale}/failed textContent`).toBe('')
      expect(button.children).toHaveLength(1)
      fireEvent.focus(button)
      expect((await screen.findByRole('tooltip')).textContent).toBe(dictionary['desktop.update.retry'])
    } finally {
      failedFixture.view.unmount()
    }
  }
})
