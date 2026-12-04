/**
 * Models settings section: the provider rows joined from the configurable
 * directory, settings namespaces, and credential states, with one editor
 * card at a time. Rows retain the account-first order supplied by the store
 * and expose only confirmed API-key state through accessible
 * solid configured or missing dots. A whole-section provider without a
 * configured key renders as its open setup card instead of a row, but only in
 * the first-run posture — no provider on the page can serve requests yet — and
 * only until the user closes that card. The add flow is one card behind one
 * button: a mode switch chooses between adopting a dormant directory provider
 * (the catalog selector over the provider editor) and declaring a custom model
 * API (the create form). A panel mounts the first time its mode is shown and
 * stays mounted, hidden, while the card is open and its mode stays offered,
 * so switching modes discards neither draft and an unvisited mode costs
 * nothing; the switch holds still while either panel has a write or an
 * endpoint interrogation in flight, since a switch underneath one would
 * orphan the answer. Each card kind owns its own open state, so closing one
 * never discards a draft in another. Every
 * mutation writes through the wire, while a provider removal first requires
 * confirmation; the page re-renders from pushed invalidations or the
 * post-apply reload.
 */

import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, IconPlusOutlineRegular, IconRefreshOutline16, Modal, SegmentedControl, SettingsPage, SettingsPageHeader, SettingsSelect, StateDot, Tag, Toast, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { LlmNativeAuth, SettingsNamespaceView } from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: pulls this package's SlotMap merge (Models child slots) and shared owner contract.
import type { ProviderCardExtrasOwnerProps } from './slot-contract.ts'
import { CustomProviderCard } from './CustomProviderCard.tsx'
import { deriveKeyRef, protocolChoices, providerUsable, reasoningLevelChoices } from './store.ts'
import type { ModelsSettingsStore, ProviderRow } from './store.ts'
import { activateOAuthProvider, type ModelsOperations } from './operations.ts'
import type { SettingsSchemaOperations } from './schema-operations.ts'
import { ProviderEditor, type ProviderEditorProps } from './ProviderEditor.tsx'
import { ProviderOAuthControl } from './ProviderOAuthControl.tsx'
import { localizeProviderError } from './provider-error.ts'
import { protocolLabel } from './protocol-label.ts'
import { VISION_FALLBACK_NS, VisionModelPicker, type VisionPickerApi } from './VisionModelPicker.tsx'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Injected dependencies of {@link ModelsSection} (slot `inject`). */
export interface ModelsSectionInjected {
  /** The page store (loaded on mount, refreshed on pushed invalidations). */
  controller: ModelsSettingsStore
  hooks: {
    /** Page snapshot bound by the UI renderer as useSnapshot. */
    snapshot: ModelsSettingsStore['store']
  }
  /** The Host operations the section and its cards invoke. */
  operations: ModelsOperations
  /** Settings schema and immutable path callbacks. */
  schema: SettingsSchemaOperations
  /** Section copy. */
  t: (key: keyof typeof en) => string
  /** Leftover vision-fallback picker wire; omit to hide the row. */
  visionApi?: VisionPickerApi
}

/**
 * The two ways the add card gains a provider: adopt a directory row the
 * adapter already knows, or declare a route it does not.
 */
type AddMode = 'catalog' | 'custom'

const CHATGPT_PROVIDER = 'openai'

function editorOAuthProps(row: ProviderRow | undefined): Pick<ProviderEditorProps, 'oauthKey' | 'oauthFlow' | 'oauthCredential'> {
  if (row === undefined || row.entry.provider === CHATGPT_PROVIDER) return {}
  return {
    ...row.oauthKey === undefined ? {} : { oauthKey: row.oauthKey },
    ...row.oauthFlow === undefined ? {} : { oauthFlow: row.oauthFlow },
    ...row.oauthCredential === undefined ? {} : { oauthCredential: row.oauthCredential },
  }
}

/** The child slots this section declares and dispatches (see ./slot-contract.ts). */
type ModelsChildSlots =
  | 'settings.models.header'
  | 'settings.models.provider-card'
  | 'settings.models.provider-card.extras'
  | 'settings.models.footer'

/** The child-slot dispatch function the renderer binds for the section. */
type ModelsRenderSlot = PropsRenderSlots<ModelsChildSlots>['renderSlot']

/**
 * Props delivered by the slot outlet: the inject face spread flat (the
 * renderer erases the share boundary at the render call) plus the child-slot
 * dispatch seat. The seat is required: the renderer binds it at the render
 * call itself — unlike the inject face it is never absent at runtime — and a
 * direct render that forgets it fails to compile instead of mounting nothing.
 */
export type ModelsSectionProps = Partial<InjectFace<ModelsSectionInjected>> & PropsRenderSlots<ModelsChildSlots>

type ModelsSectionFace = InjectFace<ModelsSectionInjected>

/** Provider identity shared by row actions and confirmation copy. */
export interface ProviderIdentity {
  /** Stable provider route id. */
  provider: string
  /** Human-facing provider name. */
  displayName: string
}

/** One existing row or dormant directory entry addressed by an editor action. */
interface EditorTarget extends ProviderIdentity {
  settingsNs: string
  settingsPath: readonly string[]
  /** Writable credential identified under this page's conventional reference. */
  credentialRef?: string
  /** The adapter reports this route as one it does not ship (see {@link ProviderEditorProps.declared}). */
  declared?: boolean
  /** The route's catalog endpoint (see {@link ProviderEditorProps.defaultBaseURL}). */
  defaultBaseURL?: string
  /** Environment used to construct an endpoint (see {@link ProviderEditorProps.baseURLEnv}). */
  baseURLEnv?: readonly string[]
  /** The route's native authentication (see {@link ProviderEditorProps.nativeAuth}). */
  nativeAuth?: LlmNativeAuth
}

/** A dormant directory row the add card can adopt, with its registered namespace. */
interface AddableRow {
  row: ProviderRow
  namespace: SettingsNamespaceView
}

/** The catalog draft the add card shows: its editor target and the namespace that takes the write. */
interface CatalogDraft {
  target: EditorTarget
  namespace: SettingsNamespaceView
}

/** Values that vary around the shared provider-editor rendering. */
interface ProviderEditorRenderProps extends Pick<
  ProviderEditorProps,
  'namespace' | 'schema' | 'operations' | 't' | 'readOnly' | 'onClose' | 'onAuthorizationChange'
  | 'hideTitle' | 'initialCustomizedOpen'
> {
  target: EditorTarget
  row: ProviderRow
}

/**
 * Build concise scannable metadata tokens for one configured provider card.
 * @param row - directory-joined row state.
 * @param target - derived editor target for defaults.
 * @param namespace - owning settings namespace snapshot.
 * @param schema - schema path helper.
 * @param t - localized copy accessor.
 * @returns ordered metadata labels (protocol, host, model count, key posture).
 */
function providerRowSummary(
  row: ProviderRow,
  target: EditorTarget,
  namespace: SettingsNamespaceView,
  schema: SettingsSchemaOperations,
  t: (key: keyof typeof en) => string,
): string[] {
  const parts: string[] = []
  const profile = schema.getPath(namespace.value, target.settingsPath)
  const record = typeof profile === 'object' && profile !== null && !Array.isArray(profile)
    ? profile as Record<string, unknown>
    : undefined
  const api = typeof record?.['api'] === 'string' && record['api'].length > 0
    ? record['api']
    : undefined
  if (api !== undefined) {
    parts.push(protocolLabel(t, api))
  }
  const rawBaseUrl = typeof record?.['baseURL'] === 'string' && record['baseURL'].length > 0
    ? record['baseURL']
    : target.defaultBaseURL
  if (rawBaseUrl !== undefined) {
    let host = rawBaseUrl
    try {
      const parsed = new URL(rawBaseUrl)
      if (parsed.host.length > 0) host = parsed.host
    } catch {
      // Keep non-URL overrides verbatim so unusual endpoints stay visible.
    }
    parts.push(host)
  } else if (row.entry.declared === true && row.entry.error === undefined) {
    parts.push(t('summaryMissingBaseUrl'))
  }
  const customModels = Array.isArray(record?.['models']) ? record['models'] : undefined
  const modelCount = customModels !== undefined && customModels.length > 0
    ? customModels.length
    : row.entry.provider === 'deepseek-account' && row.accountModels !== undefined && row.accountModels.length > 0
      ? row.accountModels.length
      : undefined
  if (modelCount !== undefined) {
    parts.push(t('summaryModelCount').replace('{count}', () => String(modelCount)))
  } else if (row.entry.declared !== true) {
    parts.push(t('summaryDefaultCatalog'))
  }
  if (row.entry.provider === 'deepseek-account') {
    const overrides = record?.['modelOverrides']
    const overrideCount = typeof overrides === 'object' && overrides !== null && !Array.isArray(overrides)
      ? Object.keys(overrides).length
      : 0
    parts.push(overrideCount > 0
      ? t('summaryAccountCustomized').replace('{count}', () => String(overrideCount))
      : t('summaryAccountManaged'))
  }
  if (row.oauthCredential?.configured === true) {
    parts.push(row.entry.provider === CHATGPT_PROVIDER ? t('oauthChatGptSubscription') : t('summaryOAuthAuth'))
  }
  if (row.credential?.configured === true) {
    parts.push(t(row.credential.source === 'env' ? 'summaryEnvAuth' : 'summaryApiKeyAuth'))
  } else if (row.apiKeyEnv !== undefined && row.credential?.configured === false && row.oauthCredential?.configured !== true) {
    parts.push(t('summaryNoKey'))
  }
  return parts
}

/** Render an editor for either the setup posture or an expanded provider row. */
function renderProviderEditor({ target, row, ...props }: ProviderEditorRenderProps): ReactNode {
  return (
    <ProviderEditor
      provider={target.provider}
      displayName={target.displayName}
      settingsPath={target.settingsPath}
      configured={row.configured}
      {...target.declared === true ? { declared: true } : {}}
      {...target.defaultBaseURL === undefined ? {} : { defaultBaseURL: target.defaultBaseURL }}
      {...target.baseURLEnv === undefined ? {} : { baseURLEnv: target.baseURLEnv }}
      {...target.nativeAuth === undefined ? {} : { nativeAuth: target.nativeAuth }}
      {...row.credential === undefined ? {} : { credential: row.credential }}
      {...row.credentialChecks === undefined ? {} : { credentialChecks: row.credentialChecks }}
      {...editorOAuthProps(row)}
      {...row.accountModels === undefined ? {} : { catalogModels: row.accountModels }}
      {...props}
    />
  )
}

/**
 * Remove one user-added provider and its page-managed credential. Credential
 * removal comes first so a second-step failure leaves the provider row visible
 * and the whole operation safely retryable; both unsets are idempotent.
 * The settings removal names the profile rather than rebuilding its whole
 * namespace from a partial view.
 * @param operations - the page's Host operations.
 * @param controller - the page store to refresh.
 * @param target - the provider's settings address and optional managed credential.
 * @returns the failure message, or undefined once the write and reload landed.
 */
export async function removeProviderProfile(
  operations: ModelsOperations,
  controller: ModelsSettingsStore,
  target: { settingsNs: string; settingsPath: readonly string[]; credentialRef?: string },
): Promise<string | undefined> {
  if (target.credentialRef !== undefined) {
    const credential = await operations.removeCredential(target.credentialRef)
    if (credential !== undefined) return credential
  }
  const written = await operations.writeSettings(
    target.settingsNs,
    [{ op: 'unset', path: [...target.settingsPath] }],
    undefined,
  )
  if (written.kind !== 'written') return written.message
  await controller.load()
  return undefined
}

/**
 * Whether a whole-section provider still needs its first key: an unconfigured
 * credential opens the setup card instead of showing a row. This is the
 * first-run posture alone — a user who can already reach some provider gets an
 * ordinary row with the missing-key dot, since nothing here is blocking them.
 * @param row - the joined provider row.
 * @param anyUsable - whether any joined row can already serve requests.
 * @returns whether to render the setup card.
 */
export function needsSetup(row: ProviderRow, anyUsable: boolean): boolean {
  if (anyUsable || row.entry.provider === 'deepseek-account') return false
  if (row.entry.settingsPath.length > 0) return false
  return row.credential?.configured !== true
}

/**
 * The provider-card seat's credential fact: the reference this page would use
 * for the row — the profile's `apiKeyEnv`, or the page's derived
 * `<ROUTE>_API_KEY` while the profile names none — confirmed configured. The
 * derived half is what keeps the seat consistent with the editor on the
 * add-provider draft, whose dormant row names no reference yet.
 */
function keyConfiguredOf(row: ProviderRow): boolean {
  return row.apiKeyEnv !== undefined
    ? row.credential?.configured === true
    : row.derivedCredential?.configured === true
}

function providerCardOwnerProps(row: ProviderRow): ProviderCardExtrasOwnerProps {
  return {
    provider: row.entry,
    configured: row.configured,
    keyConfigured: keyConfiguredOf(row),
    ...row.oauthCredential === undefined ? {} : { oauthConfigured: row.oauthCredential.configured },
  }
}

function renderProviderCardSeats(row: ProviderRow, renderSlot: ModelsRenderSlot): ReactNode {
  const owner = providerCardOwnerProps(row)
  return (
    <>
      {renderSlot('settings.models.provider-card', owner, { entryKey: row.entry.settingsNs })}
      {renderSlot('settings.models.provider-card.extras', owner)}
    </>
  )
}

function targetOf(row: ProviderRow): EditorTarget {
  const managedRef = deriveKeyRef(row.entry.provider)
  const credentialRef = row.apiKeyEnv === managedRef
    && row.credential?.configured === true
    && row.credential.writable
    ? managedRef
    : undefined
  return {
    provider: row.entry.provider,
    displayName: row.entry.displayName,
    settingsNs: row.entry.settingsNs,
    settingsPath: row.entry.settingsPath,
    ...credentialRef === undefined ? {} : { credentialRef },
    // Only declared routes may expose route-owned fields.
    ...row.entry.declared === true ? { declared: true } : {},
    ...row.entry.defaultBaseURL === undefined ? {} : { defaultBaseURL: row.entry.defaultBaseURL },
    ...row.entry.baseURLEnv === undefined ? {} : { baseURLEnv: row.entry.baseURLEnv },
    ...row.entry.nativeAuth === undefined ? {} : { nativeAuth: row.entry.nativeAuth },
  }
}

/** Stable visible and accessible identity for one provider target. */
export function providerTargetLabel(target: ProviderIdentity): string {
  return target.provider === target.displayName
    ? target.provider
    : `${target.displayName} (${target.provider})`
}

/** Replace the one provider placeholder in localized destructive-action copy. */
export function providerCopy(template: string, target: ProviderIdentity): string {
  return template.replace('{provider}', () => providerTargetLabel(target))
}

/**
 * Render the Models section content column.
 * @param props - slot-delivered injected dependencies.
 * @returns the section, or null while the shell has not injected yet.
 */
export function ModelsSection(props: ModelsSectionProps): ReactNode {
  const { controller, useSnapshot, operations, schema, t, visionApi, renderSlot } = props
  if (
    controller === undefined || useSnapshot === undefined || operations === undefined
    || schema === undefined || t === undefined
  ) return null
  return (
    <Loaded
      injected={{
        controller,
        useSnapshot,
        operations,
        schema,
        t,
        ...visionApi === undefined ? {} : { visionApi },
      }}
      renderSlot={renderSlot}
    />
  )
}

function Loaded({ injected, renderSlot }: { injected: ModelsSectionFace; renderSlot: ModelsRenderSlot }): ReactNode {
  const { controller, operations, schema, t, visionApi } = injected
  const snapshot = injected.useSnapshot(value => value)
  const state = { ...snapshot, rows: snapshot.rows.map(row => row.entry.provider === 'deepseek-account'
    ? { ...row, entry: { ...row.entry, displayName: t('deepSeekAccount') } } : row) }
  /** A new or failed surface waits for a current snapshot; background refreshes preserve its drafts. */
  const [hasReadySnapshot, setHasReadySnapshot] = useState(state.status === 'ready')
  if (state.status === 'ready' && !hasReadySnapshot) setHasReadySnapshot(true)
  if (state.status === 'error' && hasReadySnapshot) setHasReadySnapshot(false)
  const [editing, setEditing] = useState<EditorTarget | undefined>(undefined)
  const [addOpen, setAddOpen] = useState(false)
  const [addMode, setAddMode] = useState<AddMode>('catalog')
  /** The modes shown since the add card opened; each keeps its panel mounted. */
  const [visited, setVisited] = useState<ReadonlySet<AddMode>>(() => new Set())
  /** Whether each add panel has a write or an interrogation in flight. */
  const [catalogBusy, setCatalogBusy] = useState(false)
  const [customBusy, setCustomBusy] = useState(false)
  /** Base of the add card's tab and panel ids, plus page section landmarks. */
  const addId = useId()
  const sectionId = useId()
  const [deleteTarget, setDeleteTarget] = useState<EditorTarget | undefined>(undefined)
  const [deleting, setDeleting] = useState(false)
  const [deleteFailure, setDeleteFailure] = useState<string | undefined>(undefined)
  const [deleteFailureDismissed, setDeleteFailureDismissed] = useState(false)
  const [deleteFailureSequence, setDeleteFailureSequence] = useState(0)
  const [savedTarget, setSavedTarget] = useState<ProviderIdentity | undefined>(undefined)
  const [savedSequence, setSavedSequence] = useState(0)
  const [loadErrorDismissed, setLoadErrorDismissed] = useState(false)
  const [loadErrorSequence, setLoadErrorSequence] = useState(0)
  useEffect(() => { setLoadErrorDismissed(false) }, [state.status, state.error])
  const [dismissedSetup, setDismissedSetup] = useState<ReadonlySet<string>>(() => new Set())

  const announceSaved = (target: ProviderIdentity): void => {
    // Announced only once the refreshed directory is in the snapshot the
    // notice reads its name from: an apply can rename the route, and the
    // target captured when the card opened still carries the old name.
    void controller.load().then(() => {
      setSavedSequence(sequence => sequence + 1)
      setSavedTarget(target)
    })
  }

  /**
   * Close the add card whole. The catalog target is forgotten with it, since
   * `editing` doubles as the row editor's target once the card is closed and a
   * refresh could otherwise open the row of a provider the draft never saved.
   * The busy flags reset here because a panel that closes itself on success
   * unmounts before it can report idle.
   */
  const closeAdd = (): void => {
    setEditing(undefined)
    setAddOpen(false)
    setCatalogBusy(false)
    setCustomBusy(false)
  }

  const closeEditor = (changed: boolean, target: ProviderIdentity): void => {
    closeAdd()
    if (changed) announceSaved(target)
  }

  /**
   * Close a setup card, which owns none of the state above: the row-editor
   * and add cards each own one of those, so clearing them here would discard
   * a draft the user opened beside this card. Dismissal is this card's own —
   * the provider falls back to an ordinary row for the rest of the session,
   * and reopens through Edit.
   */
  const closeSetup = (changed: boolean, target: ProviderIdentity): void => {
    setDismissedSetup(previous => new Set([...previous, target.provider]))
    if (changed) announceSaved(target)
  }

  const closeDelete = (): void => {
    if (deleting) return
    setDeleteTarget(undefined)
    setDeleteFailure(undefined)
    setDeleteFailureDismissed(false)
  }

  const confirmDelete = (): void => {
    /* v8 ignore next -- the action only renders with a target and is disabled while a deletion is pending */
    if (deleteTarget === undefined || deleting) return
    setDeleting(true)
    setDeleteFailureSequence(sequence => sequence + 1)
    setDeleteFailure(undefined)
    setDeleteFailureDismissed(false)
    void removeProviderProfile(operations, controller, deleteTarget)
      .then((failure) => {
        if (failure !== undefined) {
          setDeleteFailure(failure)
          return
        }
        setDeleteTarget(undefined)
      })
      .catch((error: unknown) => { setDeleteFailure(error instanceof Error ? error.message : String(error)) })
      .finally(() => { setDeleting(false) })
  }

  if (state.status === 'idle') void controller.load()
  if (state.status === 'error') {
    /* v8 ignore next -- an error status always carries text; the fallback satisfies the nullable type */
    const errorText = state.error ?? ''
    const retryLoad = (): void => {
      setLoadErrorDismissed(false)
      setLoadErrorSequence(sequence => sequence + 1)
      void controller.load()
    }
    return (
      <SettingsPage className={styles['section']}>
        <SettingsPageHeader
          title={t('title')}
          description={t('intro')}
          actions={(
            <Tooltip label={`${t('loadFailed')}: ${errorText}`} portal>
              <Button
                size="sm"
                shape="pill"
                variant="outline"
                icon={<IconRefreshOutline16 />}
                aria-label={t('retry')}
                onClick={retryLoad}
              />
            </Tooltip>
          )}
        />
        {!loadErrorDismissed && <Toast key={loadErrorSequence} tone="error" text={`${t('loadFailed')}: ${errorText}`} holdMs={null}
          dismissLabel={t('close')} actions={[{ label: t('retry'), onClick: retryLoad }]} onDone={() => { setLoadErrorDismissed(true) }} />}
      </SettingsPage>
    )
  }
  if (!hasReadySnapshot && state.status !== 'ready') {
    return (
      <SettingsPage className={styles['section']}>
        <SettingsPageHeader title={t('title')} description={t('intro')} />
      </SettingsPage>
    )
  }

  // The saved provider as the directory currently names it. The route id is
  // what the apply cannot change, so it is what the notice is keyed by; a row
  // the same apply removed keeps the captured identity, since nothing newer
  // exists to name it with.
  const savedRow = savedTarget === undefined
    ? undefined
    : state.rows.find(row => row.entry.provider === savedTarget.provider)
  const savedIdentity = savedRow === undefined
    ? savedTarget
    : { provider: savedRow.entry.provider, displayName: savedRow.entry.displayName }

  // One fact decides both first-run postures on this page and the onboarding
  // step: whether the user already has a provider to talk to.
  const anyUsable = state.rows.some(providerUsable)
  const configured = state.rows.filter(row => row.configured)
  const configurable = state.rows.filter(row => state.namespaces.has(row.entry.settingsNs))
  const addable: AddableRow[] = state.rows.flatMap((row) => {
    const namespace = state.namespaces.get(row.entry.settingsNs)
    return namespace === undefined || row.configured ? [] : [{ row, namespace }]
  })
  // Hand-declared routes live in the pi-ai namespace, which is also the only
  // one whose schema names the protocols one may speak; without it mounted
  // there is nothing to declare and the mode is not offered.
  const piAi = state.namespaces.get('llm-pi-ai')
  const chatGpt = piAi === undefined ? undefined : configurable.find(
    row => row.entry.provider === CHATGPT_PROVIDER && row.entry.settingsNs === piAi.ns,
  )
  const completeChatGptSignIn = async (): Promise<void> => {
    // Authorization can outlive an unrelated edit. Use the current revision,
    // and never replace a provider that was configured while the browser was open.
    const latest = controller.store.getSnapshot()
    const row = latest.rows.find(candidate => candidate.entry.provider === CHATGPT_PROVIDER)
    const namespace = row === undefined ? undefined : latest.namespaces.get(row.entry.settingsNs)
    if (row === undefined || namespace === undefined || row.configured) {
      await controller.load()
      return
    }
    const written = await activateOAuthProvider(operations, namespace.ns, row.entry.settingsPath, namespace.revision)
    if (written.kind !== 'written') {
      await controller.load()
      throw new Error(written.kind === 'conflict' ? t('conflict') : written.message)
    }
    await controller.load()
  }
  const protocols = protocolChoices(piAi, schema)
  const reasoningLevels = reasoningLevelChoices(piAi, schema)
  // Each mode is offered while its namespace is mounted and enabled while it
  // has something to offer; the card shows the chosen mode where both are
  // offered, else the only one there is. A mode's panel is mounted while it is
  // the shown mode or has been shown since the card opened — derived, so a
  // refresh that changes which modes are offered can never leave the card
  // without a panel.
  const catalogOffered = configurable.length > 0
  const catalogEnabled = addable.length > 0
  const customOffered = piAi !== undefined
  const customEnabled = protocols.length > 0
  const bothOffered = catalogOffered && customOffered
  const mode: AddMode = bothOffered ? addMode : customOffered ? 'custom' : 'catalog'
  const mounted = (candidate: AddMode): boolean => mode === candidate || visited.has(candidate)
  const switchLocked = catalogBusy || customBusy
  // The catalog draft: the row the user chose, kept through a refresh that
  // adopts or withdraws it elsewhere so a typed key is never discarded, for as
  // long as its namespace can still take the write; else the first row still
  // addable, since the mode can be entered by a refresh as well as by the
  // switch and the button only picks a target when it opens the card.
  const draft = ((): CatalogDraft | undefined => {
    if (!addOpen || !catalogOffered) return undefined
    const kept = editing === undefined ? undefined : state.namespaces.get(editing.settingsNs)
    if (editing !== undefined && kept !== undefined) return { target: editing, namespace: kept }
    const first = addable[0]
    return first === undefined ? undefined : { target: targetOf(first.row), namespace: first.namespace }
  })()
  // The draft's directory row, for the card extension seat. A refresh can drop
  // the row mid-draft (the route was adopted or withdrawn elsewhere); the
  // draft card stays while the seat simply has no row to dispatch.
  const addRow = draft === undefined
    ? undefined
    : state.rows.find(row => row.entry.provider === draft.target.provider)

  const usableCount = configured.filter(providerUsable).length
  const issueCount = configured.filter(row => row.entry.error !== undefined).length
  const canOpenAdd = !addOpen && (catalogOffered || customOffered)

  return (
    <SettingsPage className={styles['section']}>
      <SettingsPageHeader
        title={t('title')}
        description={t('intro')}
        badges={configured.length > 0
          ? (
            <>
              <Tag tone="neutral">{t('providersCount').replace('{count}', () => String(configured.length))}</Tag>
              {usableCount > 0
                ? <Tag tone="success">{t('providersReadyCount').replace('{count}', () => String(usableCount))}</Tag>
                : null}
              {issueCount > 0
                ? <Tag tone="danger">{t('providersIssueCount').replace('{count}', () => String(issueCount))}</Tag>
                : null}
            </>
          )
          : undefined}
        actions={canOpenAdd
          ? (
            <Button size="sm" shape="pill" variant="outline"
              icon={<IconPlusOutlineRegular size={16} />}
              className={styles['addButton']}
              disabled={!state.writable || state.status !== 'ready' || (!catalogEnabled && !customEnabled)}
              onClick={() => {
                if (controller.store.getSnapshot().status !== 'ready') return
                const first = addable[0]
                const initial: AddMode = catalogEnabled ? 'catalog' : 'custom'
                setSavedTarget(undefined)
                setEditing(first === undefined ? undefined : targetOf(first.row))
                setAddMode(initial)
                setVisited(new Set([initial]))
                setAddOpen(true)
              }}
            >
              {t('add')}
            </Button>
          )
          : undefined}
      />
      {!state.writable && state.status === 'ready' ? <p className={styles['notice']}>{t('readOnly')}</p> : null}
      <section className={styles['sectionGroup']} aria-labelledby={`${sectionId}-accounts`}>
        <h3 id={`${sectionId}-accounts`} className={styles['sectionGroupTitle']}>{t('sectionAccounts')}</h3>
        <div className={styles['sectionGroupStack']}>
          {renderSlot('settings.models.header', {})}
          {chatGpt?.oauthKey !== undefined && chatGpt.oauthFlow !== undefined
            ? (
              <ProviderOAuthControl
                provider={CHATGPT_PROVIDER}
                title={t('oauthChatGptSubscription')}
                oauthKey={chatGpt.oauthKey}
                oauthFlow={chatGpt.oauthFlow}
                {...chatGpt.oauthCredential === undefined ? {} : { oauthCredential: chatGpt.oauthCredential }}
                hasApiKeyConflict={chatGpt.credential?.configured === true}
                disabled={!state.writable}
                extras={renderSlot('settings.models.provider-card.extras', providerCardOwnerProps(chatGpt))}
                operations={operations}
                t={t}
                onAuthorized={completeChatGptSignIn}
                onSignedOut={() => controller.load()}
              />
            )
            : null}
        </div>
      </section>
      {addOpen || configured.length > 0
        ? (
          <section className={styles['sectionGroup']} aria-labelledby={`${sectionId}-providers`}>
            <h3 id={`${sectionId}-providers`} className={styles['sectionGroupTitle']}>{t('sectionProviders')}</h3>
            <div className={styles['sectionGroupStack']}>
              {addOpen
                ? (
                  <div className={styles['addBlock']}>
            <div className={styles['addCard']}>
              <div className={styles['addModes']}>
                {bothOffered
                  ? (
                    <SegmentedControl
                      id={addId}
                      label={t('addMode')}
                      value={mode}
                      disabled={switchLocked}
                      options={[
                        {
                          value: 'catalog',
                          label: t('addCatalog'),
                          disabled: !catalogEnabled,
                          ...catalogEnabled ? {} : { title: t('addCatalogExhausted') },
                        },
                        {
                          value: 'custom',
                          label: t('addCustom'),
                          disabled: !customEnabled,
                          ...customEnabled ? {} : { title: t('addCustomUnavailable') },
                        },
                      ]}
                      onChange={(next) => {
                        setAddMode(next)
                        setVisited(previous => new Set([...previous, next]))
                      }}
                    />
                  )
                  : (
                    // One mode alone has no switch to name it, so the card
                    // carries the mode as its title instead.
                    <div className={styles['editorHeader']}>
                      <span className={styles['editorTitle']}>{t(mode === 'catalog' ? 'addCatalog' : 'addCustom')}</span>
                    </div>
                  )}
                <p className={styles['advancedHint']}>
                  {t(mode === 'catalog' ? 'addCatalogHint' : 'addCustomHint')}
                </p>
              </div>
              {mounted('catalog') && draft !== undefined
                ? (
                  <div
                    id={`${addId}-catalog-panel`}
                    {...bothOffered ? { role: 'tabpanel', 'aria-labelledby': `${addId}-catalog` } : {}}
                    hidden={mode !== 'catalog'}
                    className={styles['addPanel']}
                  >
                    <div className={styles['field']}>
                      <span className={styles['fieldLabel']}>{t('provider')}</span>
                      <SettingsSelect
                        variant="block"
                        value={draft.target.provider}
                        aria-label={t('provider')}
                        disabled={catalogBusy}
                        onChange={(id) => {
                          const picked = addable.find(candidate => candidate.row.entry.provider === id)
                          /* v8 ignore next -- the selector only lists addable rows */
                          if (picked === undefined) return
                          setEditing(targetOf(picked.row))
                        }}
                        options={addable.map(({ row }) => ({ id: row.entry.provider, label: row.entry.displayName }))}
                      />
                    </div>
                    <ProviderEditor
                      key={draft.target.provider}
                      provider={draft.target.provider}
                      displayName={draft.target.displayName}
                      hideTitle
                      configured={addRow?.configured ?? false}
                      namespace={draft.namespace}
                      schema={schema}
                      settingsPath={draft.target.settingsPath}
                      operations={operations}
                      {...draft.target.defaultBaseURL === undefined ? {} : { defaultBaseURL: draft.target.defaultBaseURL }}
                      {...draft.target.baseURLEnv === undefined ? {} : { baseURLEnv: draft.target.baseURLEnv }}
                      {...draft.target.nativeAuth === undefined ? {} : { nativeAuth: draft.target.nativeAuth }}
                      {...addRow?.credentialChecks === undefined ? {} : { credentialChecks: addRow.credentialChecks }}
                      {...editorOAuthProps(addRow)}
                      t={t}
                      readOnly={!state.writable}
                      onAuthorizationChange={() => controller.load()}
                      onClose={(changed) => { closeEditor(changed, draft.target) }}
                      onBusyChange={setCatalogBusy}
                    />
                    {addRow === undefined
                      ? null
                      : renderProviderCardSeats(addRow, renderSlot)}
                  </div>
                )
                : null}
              {mounted('custom') && piAi !== undefined
                ? (
                  <div
                    id={`${addId}-custom-panel`}
                    {...bothOffered ? { role: 'tabpanel', 'aria-labelledby': `${addId}-custom` } : {}}
                    hidden={mode !== 'custom'}
                    className={styles['addPanel']}
                  >
                    <CustomProviderCard
                      taken={state.rows.map(row => row.entry.provider)}
                      protocols={protocols}
                      reasoningLevels={reasoningLevels}
                      revision={piAi.revision}
                      operations={operations}
                      t={t}
                      readOnly={!state.writable}
                      onClose={(changed) => {
                        closeAdd()
                        if (changed) void controller.load()
                      }}
                      onBusyChange={setCustomBusy}
                    />
                  </div>
                )
                : null}
            </div>
          </div>
                )
                : null}
              {configured.length > 0
                ? (
                  <ul className={styles['rows']}>
        {configured.map((row) => {
          const target = targetOf(row)
          const namespace = state.namespaces.get(target.settingsNs)
          /* v8 ignore next -- the join marks a row configured only when its namespace resolved */
          if (namespace === undefined) return null
          const error = row.entry.error === undefined
            ? null
            : (
              <div className={styles['rowErrorBanner']}>
                <p role="alert" className={styles['error']}>{localizeProviderError(row.entry.error, t)}</p>
              </div>
            )
          if (needsSetup(row, anyUsable) && !dismissedSetup.has(row.entry.provider)) {
            // First-run posture: the provider exists but has no key — the
            // setup card IS its presence on the page, until the user closes it.
            return (
              <li key={row.entry.provider} className={styles['setupCard']}>
                {error}
                {renderProviderEditor({
                  target,
                  row,
                  namespace,
                  schema,
                  operations,
                  t,
                  readOnly: !state.writable,
                  onAuthorizationChange: () => controller.load(),
                  onClose: (changed) => { closeSetup(changed, target) },
                })}
                {renderProviderCardSeats(row, renderSlot)}
              </li>
            )
          }
          const open = !addOpen && editing?.provider === row.entry.provider
          const credentialConfigured = row.credential?.configured === true
          const credentialMissing = !credentialConfigured
            && row.apiKeyEnv !== undefined
            && row.credential?.configured === false
          const summaryParts = providerRowSummary(row, target, namespace, schema, t)
          return (
            <li key={row.entry.provider} className={styles['rowCard']}>
              <div className={styles['rowHead']}>
                <div className={styles['rowTitleBlock']}>
                  <span className={styles['rowIdentity']}>
                    <span className={styles['rowName']}>{row.entry.displayName}</span>
                    {/* Only the adapter can tell a hand-declared route from a
                        shipped one it also has a stored profile for, so the tag
                        follows its answer and stays off when it gives none. */}
                    {row.entry.declared === true
                      ? <Tag tone="neutral">{t('customTag')}</Tag>
                      : null}
                    {/* An empty saved catalog stays editable without claiming sign-in. */}
                    {(row.entry.provider === 'deepseek-account' && row.accountAvailable === true)
                      || (row.apiKeyEnv === undefined && row.oauthCredential?.configured === true)
                      ? (
                        <span className={styles['accountStatus']}>
                          <StateDot state="done" size={8} />
                          {t('accountSignedIn')}
                        </span>
                      )
                      : null}
                    {credentialConfigured
                      ? (
                        <span
                          className={`${styles['credentialDot']} ${styles['credentialDotConfigured']}`}
                          role="img"
                          aria-label={t('credentialConfigured')}
                          title={t('credentialConfigured')}
                        />
                      )
                      : credentialMissing
                        ? (
                          <span
                            className={`${styles['credentialDot']} ${styles['credentialDotMissing']}`}
                            role="img"
                            aria-label={t('credentialMissing')}
                            title={t('credentialMissing')}
                          />
                        )
                        : null}
                  </span>
                  {summaryParts.length > 0
                    ? (
                      <span className={styles['rowMeta']}>
                        {summaryParts.join(' · ')}
                      </span>
                    )
                    : null}
                </div>
                <span className={styles['rowActions']}>
                  <Button size="sm" shape="pill" variant="outline"
                    aria-label={providerCopy(t('editProvider'), target)}
                    aria-expanded={open}
                    disabled={!open && state.status !== 'ready'}
                    onClick={() => {
                      if (!open && controller.store.getSnapshot().status !== 'ready') return
                      setSavedTarget(undefined)
                      // One card at a time: the add card closes with whatever
                      // it held, since closing either card would otherwise
                      // discard the other's draft.
                      setAddOpen(false)
                      setEditing(open ? undefined : target)
                    }}
                  >
                    {t(open ? 'collapse' : 'edit')}
                  </Button>
                  {row.removable
                    ? (
                      <Button size="sm" shape="pill"
                        className={styles['dangerButton']}
                        aria-label={providerCopy(t('removeProvider'), target)}
                        disabled={!state.writable || state.status !== 'ready'}
                        onClick={() => {
                          if (controller.store.getSnapshot().status !== 'ready') return
                          setSavedTarget(undefined)
                          setDeleteFailure(undefined)
                          setDeleteTarget(target)
                        }}
                      >
                        {t('remove')}
                      </Button>
                    )
                    : null}
                </span>
              </div>
              {error}
              {renderProviderCardSeats(row, renderSlot)}
              {open
                ? renderProviderEditor({
                  target,
                  row,
                  namespace,
                  schema,
                  operations,
                  t,
                  readOnly: !state.writable,
                  hideTitle: true,
                  initialCustomizedOpen: row.entry.error !== undefined,
                  onAuthorizationChange: () => controller.load(),
                  onClose: (changed) => { closeEditor(changed, target) },
                })
                : null}
            </li>
          )
        })}
                  </ul>
                )
                : null}
            </div>
          </section>
        )
        : null}
      <section className={styles['sectionGroup']} aria-labelledby={`${sectionId}-routing`}>
        <h3 id={`${sectionId}-routing`} className={styles['sectionGroupTitle']}>{t('sectionRouting')}</h3>
        <div className={styles['sectionGroupStack']}>
          {visionApi === undefined
            ? null
            : (
              <VisionModelPicker
                api={visionApi}
                t={t}
                namespace={state.namespaces.get(VISION_FALLBACK_NS)}
                writable={state.writable}
                onSaved={() => { void controller.load() }}
              />
            )}
          {renderSlot('settings.models.footer', {})}
        </div>
      </section>
      {savedIdentity === undefined
        ? null
        : (
          <Toast
            key={savedSequence}
            tone="success"
            text={providerCopy(t('savedProvider'), savedIdentity)}
            onDone={() => { setSavedTarget(undefined) }}
          />
        )}
      <Modal
        open={deleteTarget !== undefined}
        onClose={closeDelete}
        title={deleteTarget === undefined ? '' : providerCopy(t('deleteTitle'), deleteTarget)}
        closeLabel={t('close')}
        description={deleteTarget === undefined
          ? ''
          : providerCopy(
            deleteTarget.credentialRef === undefined
              ? t('deleteDescription')
              : t('deleteDescriptionWithCredential'),
            deleteTarget,
          )}
        className={styles['deleteDialog']}
        footer={(
          <>
            <Button shape="pill" variant="outline" data-modal-autofocus disabled={deleting} onClick={closeDelete}>
              {t('cancel')}
            </Button>
            <Button
              shape="pill" variant="outline"
              className={styles['deleteConfirm']}
              disabled={deleting}
              loading={deleting}
              feedback={deleteTarget !== undefined && deleting ? providerCopy(t('deleting'), deleteTarget) : undefined}
              onClick={confirmDelete}
            >
              {deleteTarget === undefined
                ? ''
                : providerCopy(t('deleteConfirm'), deleteTarget)}
            </Button>
          </>
        )}
      >
        {deleteFailure === undefined || deleteFailureDismissed
          ? null
          : <Toast key={deleteFailureSequence} tone="error" text={deleteFailure} holdMs={9000} onDone={() => { setDeleteFailureDismissed(true) }} />}
      </Modal>
    </SettingsPage>
  )
}
