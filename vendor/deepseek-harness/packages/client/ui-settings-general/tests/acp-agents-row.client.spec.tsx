// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { allowAllAccess, contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { AcpAgentsRow } from '../src/client/AcpAgentsRow.tsx'
import type { AcpAgentsRowProps } from '../src/client/AcpAgentsRow.tsx'
import { en, zh } from '../src/client/locales.ts'

const panelInfoStub = ((selector: (s: unknown) => unknown) => selector({ activePanelId: null })) as never
const resourceStub = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as never

afterEach(() => {
  cleanup()
  delete (window as Window & { shell?: unknown }).shell
})

const unusedHook = (() => { throw new Error('unused by AcpAgentsRow') }) as never

function mount(dict: Record<string, string> = en) {
  const props: AcpAgentsRowProps = {
    ...allowAllAccess,
    useContextMenu: contextMenuHook(),
    usePanelInfo: panelInfoStub,
    useResource: resourceStub,
    useSessions: unusedHook,
    useSessionStatus: unusedHook,
    useSessionRetainInfo: () => undefined,
    useWorkspaces: unusedHook,
    t: (key, params) => (dict[key] ?? key).replace(/\{(\w+)\}/g, (_match, name: string) => String(params?.[name] ?? '')),
  }
  render(<AcpAgentsRow {...props} />)
}

describe('AcpAgentsRow', () => {
  it('renders off by default and persists the toggle through saveConfig', async () => {
    const saveConfig = vi.fn(async () => ({ acpAgentsEnabled: true }))
    ;(window as Window & { shell?: unknown }).shell = {
      getConfig: async () => ({ acpAgentsEnabled: false }),
      saveConfig,
    }
    mount()
    const toggle = screen.getByRole('switch', { name: 'External agents (ACP)' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(toggle).toHaveProperty('disabled', true)
    await waitFor(() => { expect(toggle).toHaveProperty('disabled', false) })
    fireEvent.click(toggle)
    expect(saveConfig).toHaveBeenCalledWith({ acpAgentsEnabled: true })
    expect(screen.getByRole('switch', { name: 'External agents (ACP)' }).getAttribute('aria-checked')).toBe('true')
  })

  it('loads the enabled state from the desktop config', async () => {
    ;(window as Window & { shell?: unknown }).shell = {
      getConfig: async () => ({ acpAgentsEnabled: true }),
      saveConfig: async () => ({}),
    }
    mount()
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'External agents (ACP)' }).getAttribute('aria-checked')).toBe('true')
    })
  })

  it('shows localized copy without a per-row restart hint in both locales', async () => {
    ;(window as Window & { shell?: unknown }).shell = {
      getConfig: async () => ({ acpAgentsEnabled: false }),
      saveConfig: async () => ({}),
    }
    mount(zh)
    expect(screen.getByText('外部智能体（ACP）')).toBeTruthy()
    expect(screen.queryByText(/自动重启 Harness/)).toBeNull()

    cleanup()
    mount()
    expect(screen.getByText('External agents (ACP)')).toBeTruthy()
    expect(screen.queryByText(/restarts the Harness/)).toBeNull()
  })

  it('stays off when the desktop config cannot be read', async () => {
    ;(window as Window & { shell?: unknown }).shell = {
      getConfig: async () => { throw new Error('unavailable') },
      saveConfig: async () => ({}),
    }
    mount()
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'External agents (ACP)' }).getAttribute('aria-checked')).toBe('false')
    })
  })
})

for (const failure of ['cancelled', 'rejected'] as const) {
  it(`restores the ACP switch and shows feedback when saving is ${failure}`, async () => {
    ;(window as Window & { shell?: unknown }).shell = {
      getConfig: async () => ({ acpAgentsEnabled: false }),
      saveConfig: async () => {
        if (failure === 'rejected') throw new Error('write failed')
        return { acpAgentsEnabled: false, restartCancelled: true }
      },
    }
    mount()
    const toggle = screen.getByRole('switch', { name: 'External agents (ACP)' })
    await waitFor(() => { expect(toggle).toHaveProperty('disabled', false) })
    fireEvent.click(toggle)
    await waitFor(() => { expect(toggle.getAttribute('aria-checked')).toBe('false') })
    await waitFor(() => { expect(toggle).toHaveProperty('disabled', false) })
    expect(screen.getByText(failure === 'rejected' ? en['feedback.saveError'].replace('{message}', 'write failed') : en['feedback.restartCancelled'])).toBeTruthy()
  })
}
