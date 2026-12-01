/**
 * Settings shell and ownerless-copy plugin, browser half: renders the
 * `sidebar.settings` occupant — panel chrome, section navigation, and the
 * onboarding stage — and registers everything on the Settings pages that
 * belongs to no single feature: the trigger/header chrome content,
 * local-document action, General and Interface sections, desktop close-window
 * row, `settings` dictionaries, and the Host release change confirmation.
 * Feature-owned rows and sections stay with their features.
 * Export discipline: packages/client/AGENTS.md.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the remoteAccess service merge (ctx.remoteAccess).
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
// Type-only: pulls the ctx.remote merge and its fixed Host facts.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
// Type-only: pulls the ctx.modules merge.
import type {} from '@deepseek-ai/dsh-client-modules/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import { closeTopModal } from '@deepseek-ai/dsh-client-ui-primitives'
// Type-only: the settings slot declarations plus the ctx.configForms Context
// merge. Cross-plugin collaboration goes through the service, never a value
// import (client bundle purity gate).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls ctx.locale into this program.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-product-analytics/client'
import type {
  SettingsOnboardingStep, SettingsRootInjected, SettingsSectionRow,
} from './shell-contract.ts'
import { SettingsNavigationService } from './settings-navigation.ts'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { createSettingsShellStore } from './shell-store.ts'
import { SettingsRoot } from './SettingsRoot.tsx'
import { DesktopUpdateBadge } from './DesktopUpdateIndicator.tsx'
import type { DesktopUpdateBridge } from '../types.ts'
import { DesktopChannelSource } from './desktop-channel-source.ts'
import { DesktopChannelRow, DesktopChannelToast } from './DesktopChannelRow.tsx'
import { DesktopUpdateSource } from './desktop-update-source.ts'
import { CloseLabel, HeaderContent, TriggerContent } from './chrome.tsx'
import { GeneralSection } from './GeneralSection.tsx'
import { InterfaceSection } from './InterfaceSection.tsx'
import { ConversationSection } from './ConversationSection.tsx'
import { FeaturesSection } from './FeaturesSection.tsx'
import { WhaleAssistantRow } from './WhaleAssistantRow.tsx'
import { CloseBehaviorRow } from './CloseBehaviorRow.tsx'
import { AutoStartDesktopRow } from './AutoStartDesktopRow.tsx'
import { ApprovalPopupRow } from './ApprovalPopupRow.tsx'
import { ProjectRow, type ProjectRowInjected } from './ProjectRow.tsx'
import { RemoteWorkspaceRow } from './RemoteWorkspaceRow.tsx'
import { DshImRow } from './DshImRow.tsx'
import { AcpAgentsRow } from './AcpAgentsRow.tsx'
import { PetSection, type PetSectionInjected } from './PetSection.tsx'
import { AboutSection, type AboutSectionInjected } from './AboutSection.tsx'
import { HarnessRestartRow } from './HarnessRestartRow.tsx'
import { canPersistCloseBehavior, desktopShell } from './desktop-shell.ts'
import { SettingsSectionView } from './SettingsSectionView.tsx'
import { CurrentVersionRow } from './CurrentVersionRow.tsx'
import { DeveloperToolsRow, type DeveloperToolsRowInjected } from './DeveloperToolsRow.tsx'
import { SettingsDocumentAction } from './SettingsDocumentAction.tsx'
import type { SettingsDocumentActionInjected } from './SettingsDocumentAction.tsx'
import { SettingsDocumentStore } from './settings-document-store.ts'
import { HostReleasePrompt, type HostReleasePromptInjected } from './HostReleasePrompt.tsx'
import { en, ja, es, fr, de, ru, pt, zh, type SettingsKey } from './locales.ts'

export type {
  CloseLabelProps, HeaderContentProps, TriggerContentProps,
} from './chrome.tsx'
export type {
  GeneralSectionComponentProps,
} from './GeneralSection.tsx'
export type {
  InterfaceSectionComponentProps,
} from './InterfaceSection.tsx'
export type { HarnessRestartRowProps } from './HarnessRestartRow.tsx'
export type { AboutSectionProps } from './AboutSection.tsx'
export type { PetSectionProps } from './PetSection.tsx'
export type { SettingsDocumentActionInjected, SettingsDocumentActionProps } from './SettingsDocumentAction.tsx'
export type { SettingsDocumentState } from './settings-document-store.ts'
export { SettingsDocumentStore } from './settings-document-store.ts'
export type { SettingsNavigation, SettingsNavigationSnapshot } from './settings-navigation.ts'
export type { SettingsKey } from './locales.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Shared client service for opening and closing the existing Settings shell. */
    settingsNavigation: import('./settings-navigation.ts').SettingsNavigation
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Shell chrome + shell-owned General section copy. */
    settings: SettingsKey
  }
}

/** Dictionary namespace owned by this plugin (shell chrome + General copy). */
const NS = 'settings'

/**
 * Required services (cordis fiber inject). The target slots are declared by
 * ui-settings' apply, whose activation order relative to this one is NOT
 * constrained; registrations depend on their slots through `slots.inject()`.
 */
export const inject = ['slots', 'locale', 'connection', 'remote', 'remote.settings', 'remote.session', 'configForms', 'shortcuts', 'modules', 'remoteAccess']

/** The session, Workspace and navigation faces the Project switch reads, typed locally. */
interface ProjectLeadServices {
  sessions: {
    retain(sessionId: string, options: { source: 'mainView' }): { ready: Promise<unknown>; release(): void }
    list: { getSnapshot(): { byId: Record<string, {
      id: string
      cwd?: string
      retainedBy: { mainView?: number }
      presentation?: { owner?: string; workingDirectory?: string }
    }> } }
  }
  workspaces: { list: { getSnapshot(): { items: readonly { workspaceId: string; path: string }[] } } }
  uiWorkspace: { openWorkspace(workspaceId: string): Promise<void>; openNoDirectory(): Promise<void> }
}

/**
 * Register the `settings` dictionaries, the chrome content, and the General
 * section, each once its slot declaration is on the ledger.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  const settingsNavigation = new SettingsNavigationService(ctx)
  // Turning Project off restarts Harness without it, so leaving the Projects
  // panel or a legacy Project Lead avoids stranding the user on an unlisted view.
  const leaveProjectPanel = (): void => {
    const layout = ctx.get('layout' as never) as {
      panelInfo?: { getSnapshot(): { activePanelId: string | null } }
      selectPanel?: (panelId: string | null) => void
    } | undefined
    if (layout?.panelInfo?.getSnapshot().activePanelId === 'projects') {
      layout.selectPanel?.(null)
    }
  }
  let leaveProjectLead: (() => Promise<void>) | undefined
  ctx.inject(['sessions', 'workspaces', 'uiWorkspace'], (scope: ClientContext) => {
    const services = scope as unknown as ProjectLeadServices
    scope.effect(() => {
      leaveProjectLead = async () => {
        const lead = Object.values(services.sessions.list.getSnapshot().byId)
          .find(session => (session.retainedBy.mainView ?? 0) > 0 && session.presentation?.owner === 'project')
        if (lead === undefined) return
        const directory = lead.presentation?.workingDirectory ?? lead.cwd
        const workspace = services.workspaces.list.getSnapshot().items.find(item => item.path === directory)
        await (workspace === undefined
          ? services.uiWorkspace.openNoDirectory()
          : services.uiWorkspace.openWorkspace(workspace.workspaceId))
        // Let the new Session finish opening: the restart that follows would
        // otherwise find its requests in flight and stop to ask for confirmation.
        const opened = Object.values(services.sessions.list.getSnapshot().byId)
          .find(session => (session.retainedBy.mainView ?? 0) > 0 && session.id !== lead.id)
        if (opened === undefined) return
        const reference = services.sessions.retain(opened.id, { source: 'mainView' })
        try { await reference.ready } finally { reference.release() }
      }
      return () => { leaveProjectLead = undefined }
    }, 'ui-settings-general: Project Lead exit')
  })
  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item', id: 'developer-tools', order: 15, locale: NS,
    inject: (): DeveloperToolsRowInjected => ({
      hooks: { developerTools: ctx.configForms.developerTools.enabled },
      setEnabled: async (enabled) => {
        const settings = ctx.configForms.get<{ enabled: boolean }>('ui-settings')
        const previous = settings.getSnapshot().value?.enabled
        const timestamp = Date.now()
        await ctx.configForms.developerTools.setEnabled(enabled)
        if (previous !== undefined && previous !== enabled && settings.getSnapshot().value?.enabled === enabled) {
          ctx.get('productAnalytics')?.track('code_work_view_toggle', { is_enabled: enabled }, timestamp)
        }
      },
    }),
  }, DeveloperToolsRow))
  // Version information follows the core preferences.
  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item', id: 'current-version', order: 100, locale: NS,
  }, CurrentVersionRow))
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-settings-general: dictionaries')
  const connection = ctx.get('connection') as ConnectionHandle
  const carrier = (globalThis as typeof globalThis & { dshDesktop?: { protocolVersion: number; updates?: DesktopUpdateBridge } }).dshDesktop
  const desktopUpdate = new DesktopUpdateSource(carrier?.protocolVersion === 1 ? carrier.updates : undefined)
  ctx.effect(() => () => { desktopUpdate.dispose() }, 'ui-settings-general: desktop update carrier')
  const channelBridge = carrier?.protocolVersion === 1 ? carrier.updates?.channels : undefined
  if (channelBridge !== undefined) {
    const channel = new DesktopChannelSource(channelBridge)
    ctx.effect(() => () => { channel.dispose() }, 'ui-settings-general: desktop channel')
    ctx.slots.inject('settings.general.item', () => ctx.slots.register({
      name: 'settings.general.item', id: 'desktop-update-channel', order: 95, locale: NS,
      inject: () => ({ hooks: { channel: channel.store }, select: (value: 'nightly' | 'stable') => channel.select(value) }),
    }, DesktopChannelRow))
    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'desktop-channel-toast', locale: NS,
      inject: () => ({ hooks: { channel: channel.store },
        dismiss: (sequence: number) => { channel.dismissNotice(sequence) }, openConfiguration: () => { desktopUpdate.open() } }),
    }, DesktopChannelToast))
  }

  ctx.slots.inject('sidebar.toggle.badge', () => ctx.slots.register({
    name: 'sidebar.toggle.badge', locale: NS,
    inject: () => ({ hooks: { desktopUpdate: desktopUpdate.store, connectionState: connection.state } }),
  }, DesktopUpdateBadge))

  // Copy freshness is framework-owned: components read the standard `t`
  // seat, and the nav label is a thunk the owner resolves per render — no
  // locale/change re-registration wiring.
  const t = ctx.locale.bind(NS)
  // The shared ConfigForm mirror updates after document commits and reconnects.
  const documentController = ctx.remote.$host.isLoopback
    ? new SettingsDocumentStore(ctx, ctx.configForms.describe())
    : undefined
  const documentInjected = documentController === undefined
    ? undefined
    : (): SettingsDocumentActionInjected => ({
      controller: documentController,
      hooks: { snapshot: documentController.store },
    })
  ctx.effect(() => () => { documentController?.dispose() }, 'ui-settings-general: document action directory')
  // The settings shell: this package occupies the sidebar-owned hole and
  // declares the settings slots. Ledger → nav-row projection as an observable
  // source (uSES contract: getSnapshot returns the cached rows until the
  // ledger version moves). Labels may be locale-following thunks, so the cache
  // key includes the locale revision and subscribers ride both sources.
  let rowsVersion = -1
  let rowsRevision = -1
  let rows: readonly SettingsSectionRow[] = []
  let onboardingVersion = -1
  let onboardingSteps: readonly SettingsOnboardingStep[] = []
  const shellInjected = (): SettingsRootInjected => ({
    openDesktopUpdate: () => { desktopUpdate.open() },
    reconnect: () => { connection.reconnect() },
    openSettings: sectionId => { settingsNavigation.open(sectionId) },
    closeSettings: () => { settingsNavigation.close() },
    hooks: {
      shortcuts: ctx.shortcuts.catalog,
      desktopUpdate: desktopUpdate.store,
      connectionState: connection.state,
      navigation: settingsNavigation,
      sections: {
        getSnapshot: () => {
          const version = ctx.slots.getVersion('settings.section')
          const revision = ctx.locale.getSnapshot().revision
          if (version !== rowsVersion || revision !== rowsRevision) {
            rowsVersion = version
            rowsRevision = revision
            rows = ctx.slots.entries('settings.section')
              .map(e => ({
                /* v8 ignore next -- list-slot registration requires id (SlotCore rejects an entry without one) */
                id: e.options.id ?? '',
                order: e.options.order ?? 0,
                label: resolveSlotLabel(e.options.label) ?? '',
              }))
              .sort((a, b) => a.order - b.order)
          }
          return rows
        },
        subscribe: (listener) => {
          const offLedger = ctx.slots.subscribe('settings.section', listener)
          const offLocale = ctx.locale.subscribe(listener)
          return () => {
            offLedger()
            offLocale()
          }
        },
      },
      onboardingSteps: {
        getSnapshot: () => {
          const version = ctx.slots.getVersion('settings.onboarding')
          if (version !== onboardingVersion) {
            onboardingVersion = version
            onboardingSteps = ctx.slots.entries('settings.onboarding')
              .map(e => ({
                /* v8 ignore next -- list-slot registration requires id */
                id: e.options.id ?? '',
                order: e.options.order ?? 0,
              }))
              .sort((a, b) => a.order - b.order)
          }
          return onboardingSteps
        },
        subscribe: listener => ctx.slots.subscribe('settings.onboarding', listener),
      },
      launcherOccupied: {
        getSnapshot: () => ctx.slots.entries('settings.launcher').length > 0,
        subscribe: listener => ctx.slots.subscribe('settings.launcher', listener),
      },
    },
  })
  // The settings shell reads this host's configuration, so it follows access to its description.
  ctx.remoteAccess.whenAccess('settings/describe', () =>
    ctx.slots.inject('sidebar.settings', () => {
      const shellHandle = createSettingsShellStore()
      const shellInstance = shellHandle.create()
      const shellStore: typeof shellHandle = { ...shellHandle, create: () => shellInstance }
      // One dialog state, two surfaces: the SettingsNavigation service is the
      // public open/close channel and the panel's render source, while the
      // declared store is the command surface the settings.open shortcut
      // resolves into. Mirror each direction so neither can drift.
      let bridging = false
      const mirrorFromStore = () => {
        if (bridging) return
        const state = shellInstance.getSnapshot()
        bridging = true
        try {
          if (state.open) settingsNavigation.open(state.activeId)
          else settingsNavigation.close()
        } finally {
          bridging = false
        }
        }
      const mirrorToStore = () => {
        if (bridging) return
        const state = settingsNavigation.getSnapshot()
        const current = shellInstance.getSnapshot()
        bridging = true
        try {
          if (state.open) {
            if (state.sectionId !== undefined) {
              if (!current.open || current.activeId !== state.sectionId) {
                shellInstance.actions.openSection(state.sectionId)
        }
            } else if (!current.open) shellInstance.actions.open()
          } else if (current.open || current.activeId !== undefined) {
            shellInstance.actions.close()
        }
        } finally {
          bridging = false
        }
        }
      const offStore = shellInstance.subscribe(mirrorFromStore)
      const offNavigation = settingsNavigation.subscribe(mirrorToStore)
      const disposeCommand = ctx.shortcuts.register({
        id: 'settings.open' as ShortcutCommandId, label: () => t('shortcut.open'), aliases: ['settings', 'preferences'],
        defaults: {
          'desktop:macos': { code: 'Comma', modifiers: ['primary'] },
          'desktop:windows': { code: 'Comma', modifiers: ['primary'] },
          'desktop:linux': { code: 'Comma', modifiers: ['primary'] },
          'web:macos': { code: 'Comma', modifiers: ['primary', 'alt'] },
          'web:windows': { code: 'Comma', modifiers: ['primary', 'alt'] },
        },
        regions: ['page', 'editable', 'terminal'], modals: ['settings'],
        resolve: ({ modal }) => {
          if (modal !== null && modal !== 'settings') return { status: 'blocked', reason: 'modal' }
          return { status: 'handled', run: () => {
            if (modal === 'settings') closeTopModal(document)
            else shellInstance.actions.open()
          } }
        },
      })

      const disposeSlot = ctx.slots.register({
        name: 'sidebar.settings',
        locale: NS,
        store: shellStore,
        children: {
          'settings.launcher': { kind: 'single', scope: 'root' },
          'settings.notice': { kind: 'single', scope: 'root' },
          'settings.trigger': { kind: 'single', scope: 'root' },
          'settings.header': { kind: 'single', scope: 'root' },
          'settings.action': { kind: 'list', scope: 'root' },
          'settings.close': { kind: 'single', scope: 'root' },
          'settings.section.icon': { kind: 'list', scope: 'root', inline: true },
          'settings.onboarding': { kind: 'list', scope: 'root' },
        },
        inject: shellInjected,
      }, SettingsRoot)
      return () => { offStore(); offNavigation(); disposeCommand(); disposeSlot() }
    }))

  ctx.slots.inject('settings.trigger', () =>
    ctx.slots.register({ name: 'settings.trigger', locale: NS }, TriggerContent))
  ctx.slots.inject('settings.header', () =>
    ctx.slots.register({ name: 'settings.header', locale: NS }, HeaderContent))
  if (documentInjected !== undefined) {
    ctx.slots.inject('settings.action', () => ctx.slots.register({
      name: 'settings.action',
      id: 'open-document',
      order: 0,
      locale: NS,
      inject: documentInjected,
    }, SettingsDocumentAction))
  }
  ctx.slots.inject('settings.close', () =>
    ctx.slots.register({ name: 'settings.close', locale: NS }, CloseLabel))
  // Every surface that shows a settings page renders it through this Factory, which declares `settings.section`.
  ctx.slots.registerFactory({
    name: 'settings.section.view', scope: 'root',
    children: { 'settings.section': { kind: 'list', scope: 'root' } },
  }, SettingsSectionView)
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'general',
    order: 0,
    label: () => t('general.nav'),
    locale: NS,
    children: { 'settings.general.item': { kind: 'list', scope: 'root' } },
  }, GeneralSection))
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'interface',
    order: 6,
    label: () => t('interface.nav'),
    locale: NS,
    children: { 'settings.interface.item': { kind: 'list', scope: 'root' } },
  }, InterfaceSection))
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'conversation',
    order: 7,
    label: () => t('conversation.nav'),
    locale: NS,
    children: { 'settings.conversation.item': { kind: 'list', scope: 'root' } },
  }, ConversationSection))
  if (canPersistCloseBehavior()) {
    // Built-in features are desktop mounts; a plain browser has none to switch.
    ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section',
      id: 'features',
      order: 30,
      label: () => t('features.nav'),
      locale: NS,
      children: { 'settings.features.item': { kind: 'list', scope: 'root' } },
    }, FeaturesSection))
    ctx.slots.inject('settings.general.item', () => ctx.slots.register({
      name: 'settings.general.item',
      id: 'close-behavior',
      order: 25,
      locale: NS,
    }, CloseBehaviorRow))
    ctx.slots.inject('settings.general.item', () => ctx.slots.register({
      name: 'settings.general.item',
      id: 'auto-start-desktop',
      order: 26,
      locale: NS,
    }, AutoStartDesktopRow))
    ctx.slots.inject('settings.general.item', () => ctx.slots.register({
      name: 'settings.general.item',
      id: 'approval-popup',
      order: 27,
      locale: NS,
    }, ApprovalPopupRow))
    ctx.slots.inject('settings.features.item', () => ctx.slots.register({
      name: 'settings.features.item',
      id: 'project',
      order: 79,
      locale: NS,
      inject: (): ProjectRowInjected => ({
        leaveProjectLead: async () => {
          leaveProjectPanel()
          await leaveProjectLead?.()
        },
      }),
    }, ProjectRow))
    ctx.slots.inject('settings.features.item', () => ctx.slots.register({
      name: 'settings.features.item',
      id: 'dsh-im',
      order: 80,
      locale: NS,
    }, DshImRow))
    ctx.slots.inject('settings.features.item', () => ctx.slots.register({
      name: 'settings.features.item',
      id: 'remote-workspace',
      order: 81,
      locale: NS,
    }, RemoteWorkspaceRow))
    ctx.slots.inject('settings.features.item', () => ctx.slots.register({
      name: 'settings.features.item',
      id: 'acp-agents',
      order: 82,
      locale: NS,
    }, AcpAgentsRow))
    ctx.slots.inject('settings.features.item', () => ctx.slots.register({
      name: 'settings.features.item',
      id: 'whale-assistant',
      order: 78,
      locale: NS,
    }, WhaleAssistantRow))
  }
  // The desktop-only Harness auto-recovery row: registered only when the
  // desktop bridge exposes both config directions — a plain browser has no
  // Harness process to restart. Feature-owned rows keep their earlier orders.
  const shell = desktopShell()
  if (shell?.getConfig && shell.saveConfig) {
    ctx.slots.inject('settings.general.item', () => ctx.slots.register({
      name: 'settings.general.item',
      id: 'harness-restart',
      order: 100,
      locale: NS,
    }, HarnessRestartRow))
  }
  // The desktop pet's own section: registered only when the bridge can
  // route settings writes through the pet manager (plain browsers have no
  // pet overlay). Always reachable — the whale-assistant toggle lives here
  // because the whale plugin's own section disappears while it is disabled.
  if (shell?.getConfig && shell.saveConfig && shell.saveLive2dPetSettings) {
    const petInjected = (): PetSectionInjected => ({
      // The look picker rides the session model catalog (image-capable
      // routes), the same source the Models vision picker uses.
      modelCatalog: () => ctx.remote.session.modelCatalog(),
    })
    ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section',
      id: 'pet',
      order: 40,
      label: () => t('pet.nav'),
      locale: NS,
      // Pet-adjacent feature blocks (the whale assistant's own fields live in
      // her plugin) mount under the 助理 group through this child seat.
      children: { 'settings.pet.item': { kind: 'list', scope: 'root' } },
      inject: petInjected,
    }, PetSection))
  }
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'about',
    order: 90,
    label: () => t('about.nav'),
    locale: NS,
    inject: (): AboutSectionInjected => carrier?.protocolVersion === 1 && carrier.updates !== undefined
      ? { openDesktopUpdate: () => { desktopUpdate.open() } }
      : {},
  }, AboutSection))
  // The page's module system applies no plugin update from another Host release; this dialog offers the reload.
  const releasePromptInjected = (): HostReleasePromptInjected => ({
    dismissRelease: () => { ctx.modules.entries.dismissRelease() },
    reloadPage: () => {
      if (shell === null) {
        globalThis.location.reload()
        return
      }
      if (shell.reloadPage === undefined) {
        ctx.logger.error(new Error('ui-settings-general: desktop page reload bridge is unavailable'))
        return
      }
      void shell.reloadPage().catch((error: unknown) => { ctx.logger.error(error) })
    },
    hooks: { releaseChange: ctx.modules.entries.releaseChange },
  })
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'host-release-change', locale: NS, inject: releasePromptInjected,
  }, HostReleasePrompt))
}
