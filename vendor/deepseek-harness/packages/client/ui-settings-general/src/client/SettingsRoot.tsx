/**
 * Settings shell root: the sidebar-foot trigger row plus the centered modal
 * panel (figma 501:29947, 1080x700) with the section nav rail. In browsers below
 * 768px the panel fills the viewport and the rail turns into a horizontal strip;
 * Windows and macOS desktop windows retain the rail (SettingsRoot.module.css).
 * The shell is
 * a pure composition face — slot-owned text (trigger label, panel title,
 * close label, sections) arrives from registrants through slots; accessible
 * names resolve from localized content (trigger: shell locale; dialog:
 * aria-labelledby the title node; close: visually-hidden slot text). The
 * SettingsNavigation service owns modal visibility and requested section
 * state, mirrored into the declared owner store for the shortcut command
 * surface;
 * the onboarding coordinator mounts exactly one ordered registrant while the
 * sessions-derived empty-Hero fact is active. Visible dialog chrome belongs
 * to the step, so a mounted-but-deciding step paints nothing here. Callers can
 * open the shell before this component mounts.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import {
  ConnectionIndicator, Tooltip, useModalLayer,
  IconAgentPresetOutline16, IconApiOutlineRegular, IconArchiveOutline20, IconBrowseOutline16, IconChartOutline16,
  IconCloseOutline16, IconDataOutline16, IconDeviceOutline16, IconSearchOutline16,
  IconInfoOutline16, IconLightOutline16, IconNewChatOutline16, IconPanelLeftOutline16,
  IconPluginPinwheelOutline16, IconRemoteConnectionOutlineMedium, IconServerOutline16, IconSettingsOutline16,
  IconSkillOutline16, IconSlidersTwoOutlineRegular, IconSparkle16, IconUserOutlineMedium, IconUsersOutlineRegular,
  IconWorkspaceTreeOutlineRegular,
  usePresence,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConnectionIndicatorState, PresenceState } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SettingsRootComponentProps, SettingsSectionRow } from './shell-contract.ts'
import css from './SettingsRoot.module.css'
import { DesktopUpdateIndicator } from './DesktopUpdateIndicator.tsx'
import { groupSections } from './settings-placement.ts'
import { indexSection, revealSetting, searchSettings, type SearchEntry } from './settings-search.ts'

const RECOVERY_CONFIRMATION_MS = 2_000

/** Minimum visible time for the connecting pill; shorter attempts read as flicker. */
const CONNECTING_MIN_VISIBLE_MS = 800

type NavIconComponent = (props: { size?: number | undefined }) => ReactNode

const NAV_ICONS: Readonly<Record<string, NavIconComponent>> = {
  general: IconSettingsOutline16,
  interface: IconPanelLeftOutline16,
  appearance: IconLightOutline16,
  conversation: IconNewChatOutline16,
  models: IconDataOutline16,
  'deepseek-apis': IconApiOutlineRegular,
  'agent-presets': IconAgentPresetOutline16,
  'acp-agents': IconUsersOutlineRegular,
  skills: IconSkillOutline16,
  mcp: IconServerOutline16,
  plugins: IconPluginPinwheelOutline16,
  market: IconBrowseOutline16,
  remote: IconDeviceOutline16,
  'remote-workspace': IconWorkspaceTreeOutlineRegular,
  pet: IconSparkle16,
  features: IconSlidersTwoOutlineRegular,
  about: IconInfoOutline16,
  'usage-stats': IconChartOutline16,
  // 20-native glyph in the rail's 16px icon slot, as on the Session row menu.
  'archived-sessions': IconArchiveOutline20,
  account: IconUserOutlineMedium,
  'remote-connection': IconRemoteConnectionOutlineMedium,
}

/** How long a search result stays highlighted after the jump. */
const HIT_HIGHLIGHT_MS = 1_600

/** Nav glyph by section id; unknown ids fall back to the settings gear. */
function navIcon(id: string) {
  const Icon = NAV_ICONS[id] ?? IconSettingsOutline16
  return <Icon size={16} />
}

type PanelProps = {
  rows: readonly SettingsSectionRow[]
  renderSlot: SettingsRootComponentProps['renderSlot']
  renderFactorySlot: SettingsRootComponentProps['renderFactorySlot']
  activeId: string | undefined
  motionState: PresenceState
  open: boolean
  onSelect: (id: string) => void
  onClose: () => void
  t: SettingsRootComponentProps['t']
}

/**
 * Body-portaled modal layer: full-viewport mask + centered panel. Close paths: the
 * header button, a mask click, and document-level Escape (mounted only while
 * open, so the listener lifetime is the panel's).
 */
function SettingsPanel({ rows, renderSlot, renderFactorySlot, activeId, motionState, open, onSelect, onClose, t }: PanelProps) {
  // Entries can unmount underneath the requested id, so the render-time
  // projection falls back to the first row when the id is gone.
  const active = rows.find(r => r.id === activeId)?.id ?? rows[0]?.id
  const titleId = useId()

  const panel = useRef<HTMLDivElement>(null)
  const options = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (options.current) options.current.scrollTop = 0 }, [active])
  // Register on the LOGICAL flag, not on this component's mount: Presence keeps
  // the panel mounted for the exit recipe, and a layer that stayed registered
  // through that window would keep the rest of the UI yielding keyboard input
  // (isBehindModal) after the shell was already logically closed.
  useModalLayer(panel, open, onClose)

  const groups = useMemo(() => groupSections(rows), [rows])
  const labelOf = useCallback((id: string) => rows.find(row => row.id === id)?.label ?? '', [rows])
  const [query, setQuery] = useState('')
  // The index renders every page once, hidden, from the first keystroke
  // until the panel closes; pages that load data re-index as they settle.
  const [indexing, setIndexing] = useState(false)
  const [entries, setEntries] = useState<readonly SearchEntry[]>([])
  const indexRoot = useRef<HTMLDivElement>(null)
  const [pending, setPending] = useState<string | null>(null)
  useEffect(() => { if (!open) { setQuery(''); setIndexing(false); setEntries([]) } }, [open])
  useEffect(() => {
    const root = indexRoot.current
    if (!indexing || root === null) return
    let timer = 0
    const read = () => {
      setEntries([
        ...rows.map(row => ({ sectionId: row.id, title: row.label, desc: '' })),
        ...[...root.querySelectorAll<HTMLElement>('[data-settings-index]')]
          .flatMap(page => indexSection(page.dataset.settingsIndex ?? '', page)),
      ])
    }
    read()
    const observer = new MutationObserver(() => { window.clearTimeout(timer); timer = window.setTimeout(read, 150) })
    observer.observe(root, { subtree: true, childList: true, characterData: true })
    return () => { observer.disconnect(); window.clearTimeout(timer) }
  }, [indexing, rows])
  const hits = useMemo(() => searchSettings(entries, query, labelOf).slice(0, 50), [entries, query, labelOf])
  const searching = query.trim() !== ''

  // After a result opens its page, find the setting there and flash it. The
  // flash outlives this effect (clearing `pending` re-runs it), so its timer
  // lives in a ref.
  const hitTimer = useRef(0)
  useEffect(() => () => { window.clearTimeout(hitTimer.current) }, [])
  useEffect(() => {
    if (pending === null || searching) return
    const page = options.current
    if (page === null) return
    let scroll = 0
    const frame = window.requestAnimationFrame(() => {
      const block = revealSetting(page, pending)
      if (block === null) { setPending(null); return }
      scroll = window.requestAnimationFrame(() => {
        setPending(null)
        block.scrollIntoView({ block: 'center' })
        block.setAttribute('data-dsh-settings-hit', '')
        window.clearTimeout(hitTimer.current)
        hitTimer.current = window.setTimeout(() => { block.removeAttribute('data-dsh-settings-hit') }, HIT_HIGHLIGHT_MS)
      })
    })
    return () => { window.cancelAnimationFrame(frame); window.cancelAnimationFrame(scroll) }
  }, [pending, searching, active])

  // Portalled beside #root like the Modal primitive: a covering surface mounted
  // inside the root would precede the columns' chrome in document order, so a
  // chrome row that declares window drag after it would override its subtraction.
  // Beside the root, base.css's `body > :not(#root)` rule subtracts it instead.
  return createPortal((
    <div
      className={css.overlay}
      role="presentation"
      data-dsh-motion="overlay"
      data-state={motionState}
      aria-hidden={open ? undefined : true}
    >
      <div className={css.mask} data-dsh-motion-part="mask" aria-hidden="true" onClick={onClose} />
      <div ref={panel} tabIndex={-1} data-shortcut-modal="settings" className={css.panel}
        data-dsh-motion-part="panel" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <nav className={css.nav}>
          <div className={css.navTitle} id={titleId} tabIndex={-1}
            data-modal-autofocus={active === undefined ? '' : undefined}>{renderSlot('settings.header', {})}</div>
          <div className={css.search}>
            <IconSearchOutline16 className={css.searchIcon} size={16} />
            <input
              type="search"
              className={css.searchInput}
              value={query}
              placeholder={t('search.placeholder')}
              aria-label={t('search.placeholder')}
              data-dsh-settings-search
              onChange={(event) => { setQuery(event.target.value); setIndexing(true) }}
            />
            {query !== '' && (
              <button type="button" className={css.searchClear} onClick={() => { setQuery('') }}>
                <IconCloseOutline16 size={12} />
                <span className={css.hiddenLabel}>{t('search.clear')}</span>
              </button>
            )}
          </div>
          <div className={css.navList}>
            {groups.map(group => (
              <div key={group.id} className={css.navGroup} role="group" aria-labelledby={`${titleId}-${group.id}`}>
                <div className={css.navGroupLabel} id={`${titleId}-${group.id}`}>{t(`nav.group.${group.id}`)}</div>
                {group.rows.map(row => (
                  <button
                    key={row.id}
                    type="button"
                    className={clsx(css.navCell, !searching && row.id === active && css.active)}
                    data-dsh-settings-section={row.id}
                    aria-current={!searching && row.id === active ? 'true' : undefined}
                    data-modal-autofocus={row.id === active ? '' : undefined}
                    onFocus={(event) => { event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }}
                    onClick={() => { setQuery(''); onSelect(row.id) }}
                  >
                    <span className={css.navIcon} aria-hidden="true">
                      {renderSlot('settings.section.icon', { size: 16, active: !searching && row.id === active }, {
                        only: row.id, fallback: navIcon(row.id),
                      })}
                    </span>
                    <span className={css.navLabel}>{row.label}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </nav>
        <div className={css.content}>
          <div className={css.header} data-dsh-modal-header="">
            <div className={css.actions}>{renderSlot('settings.action', {})}</div>
            <button type="button" className={css.close} data-dsh-settings-close onClick={onClose}>
              <IconCloseOutline16 size={14} />
              <span className={css.hiddenLabel}>{renderSlot('settings.close', {})}</span>
            </button>
          </div>
          <div ref={options} className={css.options} hidden={searching}>
            {active !== undefined && (
              <div key={active} data-dsh-motion="swap">
                {renderFactorySlot('settings.section.view', { id: active, close: onClose })}
              </div>
            )}
          </div>
          {searching && (
            <div className={css.results} role="region" aria-label={t('search.results')} data-dsh-settings-results>
              {hits.length === 0 && <p className={css.resultsEmpty}>{t('search.empty', { query: query.trim() })}</p>}
              {hits.map(hit => (
                <button
                  key={`${hit.sectionId}:${hit.title}`}
                  type="button"
                  className={css.result}
                  onClick={() => {
                    setQuery('')
                    if (hit.title !== labelOf(hit.sectionId)) setPending(hit.title)
                    onSelect(hit.sectionId)
                  }}
                >
                  <span className={css.resultTitle}>{hit.title}</span>
                  <span className={css.resultMeta}>
                    {labelOf(hit.sectionId)}{hit.desc !== '' ? ` · ${hit.desc}` : ''}
                  </span>
                </button>
              ))}
            </div>
          )}
          {indexing && (
            <div ref={indexRoot} className={css.index} hidden aria-hidden="true" {...{ inert: '' }}>
              {rows.map(row => (
                <div key={row.id} data-settings-index={row.id}>
                  {renderFactorySlot('settings.section.view', { id: row.id, close: onClose, indexOnly: true })}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  ), document.body)
}

/**
 * Render the settings trigger and panel.
 * @param props - composed slot props (contract/slots.ts).
 * @returns the settings shell element tree.
 */
export function SettingsRoot(props: SettingsRootComponentProps) {
  const {
    wide, reconnect, openSettings, closeSettings, useConnectionState, useNavigation,
    useSections, useOnboardingSteps, useLauncherOccupied, useSessions, renderSlot, renderFactorySlot, t,
    useDesktopUpdate, openDesktopUpdate, useShortcuts,
  } = props
  const shortcut = useShortcuts(rows => rows.find(row => row.id === 'settings.open'))
  const [completedOnboarding, setCompletedOnboarding] = useState<ReadonlySet<string>>(() => new Set())
  const [explicitOnboarding, setExplicitOnboarding] = useState<string | undefined>()
  const [showRecovery, setShowRecovery] = useState(false)
  const [holdConnecting, setHoldConnecting] = useState(false)
  const connectingShownAt = useRef<number | undefined>(undefined)
  const triggerButton = useRef<HTMLButtonElement | null>(null)
  const launcherRow = useRef<HTMLDivElement | null>(null)
  const navigation = useNavigation(state => state)
  const { open, sectionId: activeId } = navigation
  const wasOpen = useRef(open)
  const { mounted, state } = usePresence(open)
  const close = useCallback(() => { closeSettings() }, [closeSettings])
  const hasLauncher = useLauncherOccupied(occupied => occupied)
  const launcher = hasLauncher
    ? renderSlot('settings.launcher', {
      wide,
      settingsOpen: open,
      openSettings: (sectionId?: string) => { openSettings(sectionId) },
      ...(shortcut?.keys.length ? { settingsShortcut: { keys: shortcut.keys, aria: shortcut.aria } } : {}),
      openOnboarding: (id: string) => { close(); setExplicitOnboarding(id) },
    })
    : null
  const showLauncher = hasLauncher && launcher != null
  // The wide layout opens from the account launcher row, which is not the
  // trigger button useModalLayer captured, so that case needs the shell's own
  // return target. Without a launcher the hook's generic restore is already
  // correct (it returns focus to whichever control actually opened the shell),
  // and overriding it here would move focus away from that opener.
  useEffect(() => {
    if (!wasOpen.current || open) { wasOpen.current = open; return }
    // Ownership guard, matching useModalLayer's policy: if the close commit
    // left focus on a control that is not part of the retiring shell, another
    // surface already owns the keyboard and this preference must not steal it.
    const active = document.activeElement
    if (active instanceof HTMLElement && active.isConnected
      && active.closest('[aria-hidden="true"], [inert]') === null
      && active !== document.body
      && active.closest('[data-shortcut-modal="settings"]') === null) {
      wasOpen.current = open
      return
    }
    const launcherEntry = launcherRow.current?.querySelector('button')
    if (launcherEntry != null && launcherEntry.closest('[aria-hidden="true"], [inert]') === null) {
      launcherEntry.focus()
    }
    wasOpen.current = open
  }, [open])
  const openSection = useCallback((id: string) => {
    openSettings(id)
  }, [openSettings])

  // The ledger tick keeps the nav rows fresh: registrants re-register with
  // freshly localized text on locale change, and the trigger/header/close
  // seats re-render through their own outlets' subscriptions.
  const rows = useSections(s => s)
  const desktopUpdate = useDesktopUpdate(state => state)
  const connectionState = useConnectionState(state => state)
  const previousConnectionState = useRef(connectionState)
  const onboardingSteps = useOnboardingSteps(s => s)
  const onboardingActive = useSessions((state) => {
    const main = Object.values(state.byId)
      .find(session => (session.retainedBy.mainView ?? 0) > 0)
    return state.phase === 'ready' && (main === undefined || main.blank)
  })
  const onboardingStep = explicitOnboarding !== undefined
    ? onboardingSteps.find(step => step.id === explicitOnboarding)
    : onboardingActive
      ? onboardingSteps.find(step => !completedOnboarding.has(step.id))
      : undefined

  useEffect(() => {
    if (onboardingActive) return
    setCompletedOnboarding(new Set())
  }, [onboardingActive])

  const onboardingStepSeen = useRef(onboardingStep)
  // An onboarding step owns the viewport and marks `#root` inert. The panel portals
  // beside `#root`, outside that mark, so a step that appears while the panel is open
  // takes the panel down rather than leaving it focusable behind the onboarding mask.
  useEffect(() => {
    const appeared = onboardingStepSeen.current === undefined && onboardingStep !== undefined
    onboardingStepSeen.current = onboardingStep
    if (appeared && open) close()
  }, [onboardingStep, open, close])

  useLayoutEffect(() => {
    const previous = previousConnectionState.current
    previousConnectionState.current = connectionState
    if (connectionState !== 'connected') {
      setShowRecovery(false)
      return
    }
    if (previous !== 'disconnected' && previous !== 'connecting') return
    setShowRecovery(true)
  }, [connectionState])

  // The confirmation window starts when the recovered pill becomes visible,
  // which the connecting minimum-visible hold can delay past the transition.
  useLayoutEffect(() => {
    if (!showRecovery || holdConnecting) return
    const timeout = window.setTimeout(() => { setShowRecovery(false) }, RECOVERY_CONFIRMATION_MS)
    return () => { window.clearTimeout(timeout) }
  }, [showRecovery, holdConnecting])

  useLayoutEffect(() => {
    if (connectionState === 'connecting') {
      connectingShownAt.current = Date.now()
      return
    }
    const shownAt = connectingShownAt.current
    if (shownAt === undefined) return
    connectingShownAt.current = undefined
    const remaining = CONNECTING_MIN_VISIBLE_MS - (Date.now() - shownAt)
    if (remaining <= 0) return
    setHoldConnecting(true)
    const timeout = window.setTimeout(() => { setHoldConnecting(false) }, remaining)
    return () => {
      window.clearTimeout(timeout)
      setHoldConnecting(false)
    }
  }, [connectionState])

  const completeOnboardingStep = useCallback((id: string) => {
    if (explicitOnboarding === id) {
      setExplicitOnboarding(undefined)
      return
    }
    setCompletedOnboarding((previous) => {
      if (previous.has(id)) return previous
      return new Set([...previous, id])
    })
  }, [explicitOnboarding])

  let connectionIndicator: ConnectionIndicatorState | undefined
  if (connectionState === 'connecting' || holdConnecting) {
    connectionIndicator = 'connecting'
  } else if (connectionState === 'disconnected') {
    connectionIndicator = 'disconnected'
  } else if (showRecovery) {
    connectionIndicator = 'recovered'
  }

  return (
    <div className={clsx(css.root, !wide && css.railRoot)}>
      {showLauncher && <button type="button" hidden data-dsh-settings-trigger
        aria-expanded={open} onClick={() => { openSettings() }} />}
      <div className={css.noticeRow} hidden={!wide}><div className={css.notice}>{renderSlot('settings.notice', { openSettings })}</div></div>
      <div className={clsx(css.triggerRow, !wide && css.railRow)}>
        {showLauncher && <div ref={launcherRow} className={css.launcherRow}>{launcher}</div>}
        {!showLauncher && <Tooltip disabled={open} label={t('trigger')} shortcutKeys={shortcut?.keys}>
          <button
            ref={triggerButton}
            type="button"
            className={clsx(css.trigger, !wide && css.rail)}
            data-dsh-settings-trigger
            aria-label={t('trigger')}
            aria-keyshortcuts={shortcut?.aria}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => { openSettings() }}
          >
            {renderSlot('settings.trigger', { wide })}
          </button>
        </Tooltip>}
        <div className={css.statusSeat}>
          {connectionIndicator !== undefined && desktopUpdate.presentation?.phase !== 'installing'
            ? <ConnectionIndicator compact
              state={connectionIndicator}
              disconnectedLabel={t('connection.error')}
              connectingLabel={t('connection.connecting')}
              recoveredLabel={t('connection.connected')}
              reconnectActionLabel={t('connection.reconnect')}
              restartActionLabel={t('connection.restart')}
              onReconnect={reconnect}
            />
            : <DesktopUpdateIndicator hidden={false}
              t={t} view={desktopUpdate} onOpen={openDesktopUpdate} />}
        </div>
      </div>
      {mounted && (
        <SettingsPanel
          rows={rows}
          renderSlot={renderSlot}
          renderFactorySlot={renderFactorySlot}
          activeId={activeId}
          motionState={state}
          open={open}
          onSelect={openSection}
          onClose={close}
          t={t}
        />
      )}
      {/* Dialog chrome and `#root` inert ownership live inside each step's
          visible branch. A step still deciding (private facts loading)
          renders null, so nothing paints or blocks while it decides. */}
      {onboardingStep !== undefined && renderSlot('settings.onboarding', {
        stepId: onboardingStep.id,
        explicit: explicitOnboarding === onboardingStep.id,
        complete: () => { completeOnboardingStep(onboardingStep.id) },
        openSection,
      }, { only: onboardingStep.id })}
    </div>
  )
}
