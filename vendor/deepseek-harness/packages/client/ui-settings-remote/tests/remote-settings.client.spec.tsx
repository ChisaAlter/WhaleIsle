// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { apply, inject } from '../src/client/index.ts'
import { GatewaySettingsTab } from '../src/client/GatewaySettingsTab.tsx'
import { RemoteSettingsSection, type RemoteSettingsSectionProps, type RemoteSettingsTabEntry } from '../src/client/RemoteSettingsSection.tsx'
import type { GatewaySettingsTabProps } from '../src/client/GatewaySettingsTab.tsx'
import type { RemotePatch, RemoteSnapshot } from '../src/client/desktop-shell.ts'
import { en, zh, type RemoteLocaleKey } from '../src/client/locales.ts'

usePinnedBrowserLanguages('zh-CN')
afterEach(() => {
  cleanup()
  delete (window as Window & { shell?: unknown }).shell
})

const t = ((key: RemoteLocaleKey, vars?: Record<string, string>): string => {
  let text: string = en[key]
  for (const [name, value] of Object.entries(vars ?? {})) text = text.replaceAll(`{${name}}`, value)
  return text
}) as GatewaySettingsTabProps['t']

// `satisfies` keeps every field's definite type so mock echoes like
// `patch.remoteRelayUrl ?? SNAP.relayUrl` stay assignable under
// exactOptionalPropertyTypes.
const SNAP = {
  enabled: true,
  listening: true,
  port: 3180,
  mode: 'lan',
  bindAddress: '0.0.0.0',
  lanTls: false,
  addresses: ['10.0.0.4'],
  relayUrl: 'https://relay.example',
  defaultRelayUrl: 'relay.whaleisle.net:443',
  relayTokenSet: true,
  relayConfigured: true,
  urls: [],
  devices: [],
} satisfies RemoteSnapshot

async function bench() {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  return { ctx, slots: ctx.get('slots') as SlotRegistry, locale }
}

function renderGateway(overrides: Partial<GatewaySettingsTabProps> = {}) {
  const props = {
    close: () => {},
    t,
    getRemote: vi.fn(async () => SNAP),
    saveRemote: vi.fn(async () => SNAP),
    rotateRemoteToken: vi.fn(async () => SNAP),
    ...overrides,
  } as GatewaySettingsTabProps
  render(<GatewaySettingsTab {...props} />)
  return props
}

function declareShell(slots: SlotRegistry): () => void {
  return slots.register({
    name: 'root',
    children: {
      'sidebar.footer.action': { kind: 'list', scope: 'root' },
      'settings.section': { kind: 'list', scope: 'root' },
    },
  } as never, () => null)
}

describe('ui-settings-remote settings section', () => {
  it('registers Settings → Remote with a gateway tab when shell is present', async () => {
    const b = await bench()
    declareShell(b.slots)
    ;(window as Window & { shell?: unknown }).shell = {
      getRemote: vi.fn(async () => SNAP),
      saveRemote: vi.fn(async () => SNAP),
      rotateRemoteToken: vi.fn(async () => SNAP),
      revokeRemotePairingLink: vi.fn(async () => SNAP),
      unbindRemoteDevice: vi.fn(async () => SNAP),
      renameRemoteDevice: vi.fn(async () => SNAP),
    }
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const section = b.slots.entries('settings.section').find(entry => entry.options.id === 'remote')
    expect(section?.component).toBe(RemoteSettingsSection)
    expect(section?.options).toMatchObject({ id: 'remote', order: 18 })
    expect(b.slots.spec('settings.remote.tab')).toMatchObject({ kind: 'list', scope: 'root' })
    const gateway = b.slots.entries('settings.remote.tab')[0]!
    expect(gateway.component).toBe(GatewaySettingsTab)
    expect(gateway.options).toMatchObject({ id: 'gateway', order: 0 })
    await b.ctx.fiber.dispose()
  })
})

describe('GatewaySettingsTab', () => {
  it('offers v2 retired credentials only as collapsed cleanup and clears them', async () => {
    const snapshot = { ...SNAP, protocol: 'chisacode-v2', legacyRelayTokenSet: true }
    const saveRemote = vi.fn(async () => ({ ...snapshot, legacyRelayTokenSet: false }))
    renderGateway({ getRemote: vi.fn(async () => snapshot), saveRemote })
    const disclosure = await screen.findByRole('button', { name: en.legacyConfiguration })
    expect(disclosure.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByLabelText(en.relayToken)).toBeNull()
    fireEvent.click(disclosure)
    fireEvent.click(await screen.findByRole('button', { name: en.relayTokenClear }))
    await waitFor(() => { expect(saveRemote).toHaveBeenCalledWith({ remoteRelayToken: '' }) })
    expect(await screen.findByText(en.legacyEmpty)).toBeTruthy()
  })

  it('labels the relay as Server and selects it when no mode has been saved', async () => {
    expect(zh.modeRelay).toBe('服务器')
    expect(en.modeRelay).toBe('Server')
    renderGateway({ getRemote: vi.fn(async () => ({ relayConfigured: true, urls: [], devices: [] })) })
    const server = await screen.findByRole('tab', { name: 'Server' })
    await waitFor(() => { expect(server.getAttribute('aria-selected')).toBe('true') })
    expect(screen.getByRole('tab', { name: en.modeLan }).getAttribute('aria-selected')).toBe('false')
  })

  it('orders connection mode before relay host and legacy credentials', async () => {
    renderGateway()
    const root = await screen.findByLabelText(en.relayUrl).then(el => el.closest('[data-dsh-remote-gateway]')!)
    const text = root.textContent || ''
    const modeAt = text.indexOf(en.mode)
    const urlAt = text.indexOf(en.relayUrl)
    const tokenAt = text.indexOf(en.relayToken)
    expect(modeAt).toBeGreaterThanOrEqual(0)
    expect(urlAt).toBeGreaterThan(modeAt)
    expect(tokenAt).toBeGreaterThan(urlAt)
  })

  it('resets the relay origin draft to the desktop default and saves through SettingsDirtyBar', async () => {
    const saveRemote = vi.fn(async (patch: RemotePatch) => ({
      ...SNAP,
      relayUrl: patch.remoteRelayUrl ?? SNAP.relayUrl,
      relayConfigured: Boolean((patch.remoteRelayUrl ?? SNAP.relayUrl) && SNAP.relayTokenSet),
    }))
    renderGateway({
      getRemote: vi.fn(async () => ({
        ...SNAP,
        relayUrl: '',
        relayTokenSet: false,
        relayConfigured: false,
      })),
      saveRemote,
    })
    const urlInput = await screen.findByLabelText(en.relayUrl) as HTMLInputElement
    const resetButton = screen.getByRole('button', { name: en.relayUseDefault }) as HTMLButtonElement
    expect(resetButton.disabled).toBe(false)
    fireEvent.click(resetButton)
    expect(urlInput.value).toBe(SNAP.defaultRelayUrl)
    expect(resetButton.disabled).toBe(true)
    expect(saveRemote).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: en.saveChanges }))
    await waitFor(() => {
      expect(saveRemote).toHaveBeenCalledWith({ remoteRelayUrl: SNAP.defaultRelayUrl })
    })
  })

  it('shows relayNeedsBoth when neither credential exists (T2)', async () => {
    renderGateway({
      getRemote: vi.fn(async () => ({
        ...SNAP,
        relayUrl: '',
        relayTokenSet: false,
        relayConfigured: false,
      })),
    })
    expect(await screen.findByText(en.relayNeedsBoth)).toBeTruthy()
    const relay = await screen.findByRole('tab', { name: en.modeRelay }) as HTMLButtonElement
    expect(relay.disabled).toBe(true)
  })

  it('shows relayNeedsToken when only URL is set (T3)', async () => {
    const blocked = vi.fn(async () => SNAP)
    renderGateway({
      getRemote: vi.fn(async () => ({
        ...SNAP,
        relayUrl: 'https://relay.example',
        relayTokenSet: false,
        relayConfigured: false,
      })),
      saveRemote: blocked,
    })
    expect(await screen.findByText(en.relayNeedsToken)).toBeTruthy()
    const relay = await screen.findByRole('tab', { name: en.modeRelay }) as HTMLButtonElement
    expect(relay.disabled).toBe(true)
    fireEvent.click(relay)
    expect(blocked).not.toHaveBeenCalled()
  })

  it('shows the LAN plaintext credential warning only while LAN mode is selected', async () => {
    const saveRemote = vi.fn(async (patch: RemotePatch) => ({
      ...SNAP,
      mode: patch.remoteMode ?? SNAP.mode,
    }))
    renderGateway({ saveRemote })
    // SNAP starts in LAN mode: the warning is already visible on entry.
    expect(await screen.findByText(en.lanPlaintextWarning)).toBeTruthy()
    fireEvent.click(await screen.findByRole('tab', { name: en.modeRelay }))
    await waitFor(() => { expect(saveRemote).toHaveBeenCalledWith({ remoteMode: 'relay' }) })
    await waitFor(() => { expect(screen.queryByText(en.lanPlaintextWarning)).toBeNull() })
    fireEvent.click(await screen.findByRole('tab', { name: en.modeLan }))
    await waitFor(() => { expect(saveRemote).toHaveBeenCalledWith({ remoteMode: 'lan' }) })
    expect(await screen.findByText(en.lanPlaintextWarning)).toBeTruthy()
  })

  it('keeps the LAN credential warning off when a relay-mode snapshot loads', async () => {
    renderGateway({ getRemote: vi.fn(async () => ({ ...SNAP, mode: 'relay' as const })) })
    await screen.findByLabelText(en.relayUrl)
    expect(screen.queryByText(en.lanPlaintextWarning)).toBeNull()
  })

  it('switches to relay when credentials exist (T4/T5)', async () => {
    const saveRemote = vi.fn(async (patch: RemotePatch) => ({
      ...SNAP,
      mode: patch.remoteMode ?? SNAP.mode,
    }))
    renderGateway({ saveRemote })
    const group = await screen.findByRole('tablist', { name: en.mode })
    const tabs = within(group).getAllByRole('tab')
    expect(tabs).toHaveLength(2)
    fireEvent.click(await screen.findByRole('tab', { name: en.modeRelay }))
    await waitFor(() => { expect(saveRemote).toHaveBeenCalledWith({ remoteMode: 'relay' }) })
  })

  it('combines port, relay URL, and relay token edits into one saveRemote call and supports Discard', async () => {
    const saveRemote = vi.fn(async (patch: RemotePatch) => ({
      ...SNAP,
      port: patch.remotePort ?? SNAP.port,
      relayUrl: patch.remoteRelayUrl ?? SNAP.relayUrl,
      relayTokenSet: patch.remoteRelayToken === '' ? false : SNAP.relayTokenSet,
      relayConfigured: patch.remoteRelayToken === '' ? false : SNAP.relayConfigured,
    }))
    renderGateway({ saveRemote })
    const urlInput = await screen.findByLabelText(en.relayUrl) as HTMLInputElement
    const tokenInput = screen.getByLabelText(en.relayToken) as HTMLInputElement
    const portInput = screen.getByLabelText(en.port) as HTMLInputElement

    expect(screen.queryByRole('button', { name: en.save })).toBeNull()
    expect(screen.queryByRole('button', { name: en.saveChanges })).toBeNull()

    fireEvent.change(urlInput, { target: { value: 'https://relay.example/discard' } })
    fireEvent.change(portInput, { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: en.saveChanges }))
    await screen.findByRole('alert')
    expect(portInput.getAttribute('aria-invalid')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: en.discardChanges }))
    expect(urlInput.value).toBe(SNAP.relayUrl)
    expect(portInput.value).toBe(String(SNAP.port))
    expect(portInput.getAttribute('aria-invalid')).toBeNull()
    expect(screen.queryByRole('button', { name: en.saveChanges })).toBeNull()
    expect(saveRemote).not.toHaveBeenCalled()

    fireEvent.change(urlInput, { target: { value: 'https://relay.example/path' } })
    fireEvent.change(tokenInput, { target: { value: 'a'.repeat(32) } })
    fireEvent.change(portInput, { target: { value: '3200' } })
    fireEvent.click(screen.getByRole('button', { name: en.saveChanges }))
    await waitFor(() => {
      expect(saveRemote).toHaveBeenCalledExactlyOnceWith({
        remoteRelayUrl: 'https://relay.example/path',
        remoteRelayToken: 'a'.repeat(32),
        remotePort: 3200,
      })
    })
    await waitFor(() => { expect(screen.queryByRole('button', { name: en.saveChanges })).toBeNull() })
  })

  it('explains encryption without a LAN TLS control even for a legacy TLS snapshot', async () => {
    const saveRemote = vi.fn(async () => SNAP)
    renderGateway({ saveRemote, getRemote: vi.fn(async () => ({ ...SNAP, lanTls: true })) })
    await screen.findByLabelText(en.bindScope)
    expect(screen.getByText(en.lanTlsHint)).toBeTruthy()
    expect(screen.queryByRole('radio', { name: en.transportTls })).toBeNull()
    expect(screen.queryByRole('radio', { name: en.transportPlain })).toBeNull()
    expect(saveRemote).not.toHaveBeenCalled()
  })

  it('marks a saved bind address missing from the live NIC scan as unavailable', async () => {
    renderGateway({
      getRemote: vi.fn(async () => ({ ...SNAP, bindAddress: '172.24.64.1', addresses: ['10.0.0.4'] })),
    })
    const select = await screen.findByLabelText(en.bindScope)
    await waitFor(() => {
      expect(select.textContent).toContain('172.24.64.1')
      expect(select.textContent).toContain(en.bindUnavailable)
    })
  })

  it('rotates the pairing token through rotateRemoteToken', async () => {
    const rotateRemoteToken = vi.fn(async () => SNAP)
    renderGateway({ rotateRemoteToken })
    fireEvent.click(await screen.findByRole('button', { name: en.rotateTokenConfirm }))
    await waitFor(() => { expect(rotateRemoteToken).toHaveBeenCalled() })
  })

  it.each(['null', 'unavailable', 'rejected', 'service-error'] as const)('keeps the token draft after a %s save result without reporting success', async (outcome) => {
    let resolveSave: (value: RemoteSnapshot | null) => void = () => {}
    let rejectSave: (error: Error) => void = () => {}
    const saveRemote = vi.fn((_patch: RemotePatch) => new Promise<RemoteSnapshot | null>((resolve, reject) => {
      resolveSave = resolve
      rejectSave = reject
    }))
    renderGateway({ saveRemote })
    const token = await screen.findByLabelText(en.relayToken) as HTMLInputElement
    const draft = 'a'.repeat(32)
    fireEvent.change(token, { target: { value: draft } })
    const save = screen.getByRole('button', { name: en.saveChanges }) as HTMLButtonElement
    const discard = screen.getByRole('button', { name: en.discardChanges }) as HTMLButtonElement
    fireEvent.click(save)
    expect(saveRemote).toHaveBeenCalledExactlyOnceWith({ remoteRelayToken: draft })
    expect(save.disabled).toBe(true)
    expect(discard.disabled).toBe(true)
    expect(save.getAttribute('aria-busy')).toBe('true')
    expect(screen.getByRole('button', { name: en.saveChanges })).toBe(save)
    expect(token.disabled).toBe(true)
    expect(token.value).toBe(draft)
    fireEvent.click(save)
    expect(saveRemote).toHaveBeenCalledTimes(1)
    await act(async () => {
      if (outcome === 'rejected') rejectSave(new Error('write failed'))
      else resolveSave(outcome === 'null' ? null : outcome === 'unavailable' ? { available: false } : { ...SNAP, error: 'gateway stopped' })
    })
    const alert = await screen.findByRole('alert')
    const expected = outcome === 'rejected' ? t('statusError', { message: 'write failed' })
      : outcome === 'service-error' ? t('savedServiceError', { message: 'gateway stopped' }) : en.error
    expect(alert.textContent).toBe(expected)
    expect(alert.getAttribute('data-tone')).toBe('error')
    expect(screen.queryByText(en.saved)).toBeNull()
    expect(token.value).toBe(draft)
    expect(token.disabled).toBe(false)
    expect(save.disabled).toBe(false)
    expect(discard.disabled).toBe(false)
    expect(save.getAttribute('aria-busy')).toBeNull()
    expect(token.closest('[data-dsh-remote-gateway]')!.contains(alert)).toBe(false)
    expect(token.value).toBe(draft)
    expect(screen.getByRole('button', { name: en.saveChanges })).toBe(save)
  })

  it('clears the token draft only after a healthy save result', async () => {
    let resolveSave: (value: RemoteSnapshot) => void = () => {}
    const saveRemote = vi.fn((_patch: RemotePatch) => new Promise<RemoteSnapshot>((resolve) => { resolveSave = resolve }))
    renderGateway({ saveRemote })
    const token = await screen.findByLabelText(en.relayToken) as HTMLInputElement
    fireEvent.change(token, { target: { value: 'b'.repeat(32) } })
    fireEvent.click(screen.getByRole('button', { name: en.saveChanges }))
    expect(token.value).toBe('b'.repeat(32))
    expect(screen.queryByText(en.saved)).toBeNull()
    await act(async () => { resolveSave(SNAP) })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(en.saved)).toBeNull()
    expect(token.value).toBe('')
    expect(screen.queryByRole('button', { name: en.saveChanges })).toBeNull()
  })

  it('keeps port validation after dismissing its Toast and clears it for a valid save', async () => {
    let resolveSave: (value: RemoteSnapshot) => void = () => {}
    const saveRemote = vi.fn((_patch: RemotePatch) => new Promise<RemoteSnapshot>((resolve) => { resolveSave = resolve }))
    renderGateway({ saveRemote })
    const port = await screen.findByLabelText(en.port) as HTMLInputElement
    fireEvent.change(port, { target: { value: '1' } })
    const save = screen.getByRole('button', { name: en.saveChanges }) as HTMLButtonElement
    fireEvent.click(save)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(en.portInvalid)
    expect(alert.getAttribute('data-tone')).toBe('error')
    expect(port.getAttribute('aria-invalid')).toBe('true')
    expect(port.title).toBe(en.portInvalid)
    expect(saveRemote).not.toHaveBeenCalled()
    expect(port.closest('[data-dsh-remote-gateway]')!.contains(alert)).toBe(false)
    expect(port.getAttribute('aria-invalid')).toBe('true')
    expect(port.value).toBe('1')
    fireEvent.change(port, { target: { value: '3200' } })
    fireEvent.click(save)
    expect(saveRemote).toHaveBeenCalledExactlyOnceWith({ remotePort: 3200 })
    expect(port.getAttribute('aria-invalid')).toBeNull()
    expect(port.title).toBe('')
    expect(save.getAttribute('aria-busy')).toBe('true')
    await act(async () => { resolveSave({ ...SNAP, port: 3200 }) })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(en.saved)).toBeNull()
    expect(port.value).toBe('3200')
    expect(screen.queryByRole('button', { name: en.saveChanges })).toBeNull()
  })

  it('keeps a retry control after an initial read failure and recovers without stale feedback', async () => {
    const getRemote = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(SNAP)
    renderGateway({ getRemote })
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(t('statusError', { message: 'offline' }))
    const retry = screen.getByRole('button', { name: en.retry }) as HTMLButtonElement
    expect(retry.disabled).toBe(false)
    expect(screen.getByRole('button', { name: en.retry })).toBe(retry)
    fireEvent.click(retry)
    await screen.findByLabelText(en.relayUrl)
    expect(getRemote).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: en.retry })).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('saves and resets optional STUN/TURN iceServers via SettingsDirtyBar', async () => {
    const saveRemote = vi.fn(async (patch: RemotePatch) => ({
      ...SNAP,
      iceServers: patch.remoteIceServers ?? [],
    }))
    renderGateway({ saveRemote })
    const input = await screen.findByLabelText(en.iceServers) as HTMLTextAreaElement
    const reset = screen.getByRole('button', { name: en.iceServersReset }) as HTMLButtonElement
    expect(reset.disabled).toBe(true)

    fireEvent.change(input, { target: { value: 'stun:stun.cloudflare.com:3478' } })
    expect(reset.disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: en.saveChanges }))
    await waitFor(() => {
      expect(saveRemote).toHaveBeenCalledWith({
        remoteIceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
      })
    })
    await waitFor(() => { expect(screen.queryByRole('button', { name: en.saveChanges })).toBeNull() })

    fireEvent.click(reset)
    expect(input.value).toBe('')
    expect(reset.disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: en.saveChanges }))
    await waitFor(() => {
      expect(saveRemote).toHaveBeenCalledWith({ remoteIceServers: [] })
    })
  })

  it('hides legacy configuration cleanup when chisacode-v2 has no retired token', async () => {
    renderGateway({
      getRemote: vi.fn(async () => ({ ...SNAP, protocol: 'chisacode-v2', legacyRelayTokenSet: false })),
    })
    await screen.findByLabelText(en.relayUrl)
    expect(screen.queryByRole('button', { name: en.legacyConfiguration })).toBeNull()
  })

  it('renders gateway status overview across active, disabled, and error snapshots', async () => {
    renderGateway({
      getRemote: vi.fn(async () => ({
        ...SNAP,
        mode: 'relay' as const,
        activeTransportMode: 'p2p' as const,
        port: 6767,
        devices: [
          { id: 'd1', name: 'Phone 1' },
          { id: 'd2', name: 'Phone 2' },
        ],
      })),
    })
    const statusCard = await screen.findByText(en.statusRunning).then(el => el.closest('[data-dsh-remote-status]')!)
    expect(statusCard.textContent).toContain(en.transportP2p)
    expect(statusCard.textContent).toContain(t('statusDevices', { count: '2' }))
    expect(statusCard.textContent).toContain(en.statusE2ee)

    cleanup()
    renderGateway({
      getRemote: vi.fn(async () => ({ ...SNAP, enabled: false, listening: false })),
    })
    const offCard = await screen.findByText(en.statusOff).then(el => el.closest('[data-dsh-remote-status]')!)
    expect(offCard.textContent).toContain(en.statusOffHint)

    cleanup()
    renderGateway({
      getRemote: vi.fn(async () => ({ ...SNAP, error: 'EADDRINUSE' })),
    })
    const errCard = await screen.findByText(en.statusFault).then(el => el.closest('[data-dsh-remote-status]')!)
    expect(errCard.querySelector('[data-tone="danger"]')).toBeTruthy()
  })

  it('shows SettingsDirtyBar only when dirty and submits single-line inputs on Enter', async () => {
    const saveRemote = vi.fn(async (patch: RemotePatch) => ({
      ...SNAP,
      relayUrl: patch.remoteRelayUrl ?? SNAP.relayUrl,
      port: patch.remotePort ?? SNAP.port,
    }))
    renderGateway({ saveRemote })

    const urlInput = await screen.findByLabelText(en.relayUrl) as HTMLInputElement
    const portInput = screen.getByLabelText(en.port) as HTMLInputElement

    expect(screen.queryByRole('region', { name: en.dirtyMessage })).toBeNull()
    fireEvent.keyDown(urlInput, { key: 'Enter' })
    expect(saveRemote).not.toHaveBeenCalled()

    fireEvent.change(urlInput, { target: { value: 'custom.example:443' } })
    expect(screen.getByRole('region', { name: en.dirtyMessage })).toBeTruthy()
    fireEvent.keyDown(urlInput, { key: 'Enter' })
    await waitFor(() => {
      expect(saveRemote).toHaveBeenCalledWith({ remoteRelayUrl: 'custom.example:443' })
    })
    await waitFor(() => { expect(screen.queryByRole('region', { name: en.dirtyMessage })).toBeNull() })

    fireEvent.change(portInput, { target: { value: '6868' } })
    expect(screen.getByRole('region', { name: en.dirtyMessage })).toBeTruthy()
    fireEvent.keyDown(portInput, { key: 'Enter' })
    await waitFor(() => {
      expect(saveRemote).toHaveBeenCalledWith({ remotePort: 6868 })
    })
  })

  it('validates invalid STUN/TURN configuration with aria-invalid and portaled error Toast', async () => {
    const saveRemote = vi.fn(async (patch: RemotePatch) => ({
      ...SNAP,
      iceServers: patch.remoteIceServers ?? [],
    }))
    renderGateway({ saveRemote })

    const input = await screen.findByLabelText(en.iceServers) as HTMLTextAreaElement

    fireEvent.change(input, { target: { value: 'http://invalid.example' } })
    fireEvent.click(screen.getByRole('button', { name: en.saveChanges }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(en.iceServersInvalid)
    expect(alert.getAttribute('data-tone')).toBe('error')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.title).toBe(en.iceServersInvalid)
    expect(input.closest('[data-dsh-remote-gateway]')!.contains(alert)).toBe(false)
    expect(saveRemote).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: 'stun:stun.cloudflare.com:3478' } })
    expect(input.getAttribute('aria-invalid')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en.saveChanges }))
    await waitFor(() => {
      expect(saveRemote).toHaveBeenCalledWith({
        remoteIceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
      })
    })
  })

  it('preserves dirty text drafts when switching connection mode immediately', async () => {
    const saveRemote = vi.fn(async (patch: RemotePatch) => ({
      ...SNAP,
      mode: patch.remoteMode ?? SNAP.mode,
    }))
    renderGateway({ saveRemote })
    const urlInput = await screen.findByLabelText(en.relayUrl) as HTMLInputElement
    fireEvent.change(urlInput, { target: { value: 'unsaved.example:443' } })
    fireEvent.click(screen.getByRole('tab', { name: en.modeRelay }))
    await waitFor(() => { expect(saveRemote).toHaveBeenCalledWith({ remoteMode: 'relay' }) })
    expect(urlInput.value).toBe('unsaved.example:443')
    expect(screen.getByRole('region', { name: en.dirtyMessage })).toBeTruthy()
  })
})

describe('RemoteSettingsSection', () => {
  it('switches between Gateway and Channels via SegmentedTabs using click and keyboard', async () => {
    const rows: readonly RemoteSettingsTabEntry[] = [
      { id: 'gateway', order: 0, label: en.gatewayTab },
      { id: 'channels', order: 10, label: en.channelsTab },
    ]
    const renderSlot = vi.fn((_slot: string, _props: unknown, options?: { only?: string }) => (
      <div data-testid={`slot-${options?.only ?? 'none'}`}>{options?.only}</div>
    ))
    const sectionProps = {
      close: () => {},
      t,
      useTabs: (selector => selector(rows)) as RemoteSettingsSectionProps['useTabs'],
      renderSlot: renderSlot as RemoteSettingsSectionProps['renderSlot'],
    } as RemoteSettingsSectionProps
    render(<RemoteSettingsSection {...sectionProps} />)

    expect(screen.getByRole('heading', { level: 2, name: en.title })).toBeTruthy()
    expect(screen.getByText(en.intro)).toBeTruthy()

    const gatewayTab = screen.getByRole('tab', { name: en.gatewayTab })
    const channelsTab = screen.getByRole('tab', { name: en.channelsTab })
    expect(gatewayTab.getAttribute('aria-selected')).toBe('true')
    expect(channelsTab.getAttribute('aria-selected')).toBe('false')
    expect(screen.getByTestId('slot-gateway')).toBeTruthy()
    expect(screen.queryByTestId('slot-channels')).toBeNull()

    fireEvent.keyDown(gatewayTab, { key: 'ArrowRight' })
    expect(channelsTab.getAttribute('aria-selected')).toBe('true')
    const channelsPanel = document.getElementById(channelsTab.getAttribute('aria-controls')!)!
    const gatewayPanel = document.getElementById(gatewayTab.getAttribute('aria-controls')!)!
    expect(channelsPanel.hidden).toBe(false)
    expect(gatewayPanel.hidden).toBe(true)
    expect(screen.getByTestId('slot-channels')).toBeTruthy()

    fireEvent.click(gatewayTab)
    expect(gatewayTab.getAttribute('aria-selected')).toBe('true')
    expect(gatewayPanel.hidden).toBe(false)
    expect(channelsPanel.hidden).toBe(true)
  })
})
