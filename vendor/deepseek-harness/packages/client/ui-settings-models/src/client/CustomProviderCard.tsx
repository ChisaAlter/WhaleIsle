/**
 * The card that declares a provider pi-ai does not ship — a gateway, a
 * self-hosted server, or a provider newer than the installed catalog.
 *
 * This is a create, not an edit, which is why it is its own form rather than
 * the provider editor with extra fields: the route id is being *chosen* here,
 * and the settings address does not exist until it is. It renders as the
 * custom-API panel of the section's add card; the card's mode switch names it
 * when both modes are offered, and with the custom mode alone the card shows
 * this form directly. One `settings.mutate` sets the whole profile at
 * `providers.<route>`; the key travels separately through `credentials/set`
 * under the reference the profile records, exactly as an existing provider's
 * key does.
 *
 * The three fields a hand-declared route cannot default — endpoint, protocol,
 * and at least one model — are required here rather than at load, so the
 * failure names the field while the user is still looking at it.
 *
 * There is deliberately no provider-scoped reasoning-effort control, here or
 * on the editor card: effort is a per-MODEL capability, and the models under
 * one provider disagree about it, so a provider-scoped control can only be set
 * to a value some of them reject. Each model row declares its own
 * `reasoningEfforts` instead, and the composer's model picker offers each
 * model those levels.
 */

import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { Input, SettingsSelect, Toast, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { apiKeyFailure } from './apiKey.ts'
import { ApiKeyInput } from './ApiKeyInput.tsx'
import { CompatEditor, filterCompatForProtocol } from './CompatEditor.tsx'
import { ConnectionTestControl } from './ConnectionTestControl.tsx'
import { EditorFooter } from './EditorFooter.tsx'
import { HeadersEditor } from './HeadersEditor.tsx'
import { ModelListEditor } from './ModelListEditor.tsx'
import type { ModelDraft } from './ModelListEditor.tsx'
import { validateDeclaredModels } from './ModelReasoningEfforts.tsx'
import { deriveKeyRef } from './store.ts'
import { protocolLabel } from './protocol-label.ts'
import { protocolNeedsKey, protocolReasoningLevels } from './protocol-rules.ts'
import type { ModelsOperations } from './operations.ts'
import type { en, ModelsKey } from './locales.ts'
import styles from './ModelsSection.module.css'

/** The settings namespace a hand-declared provider is written into. */
const NS = 'llm-pi-ai'

/**
 * A route id usable as a settings key AND as the stem of a credential name.
 * The leading letter is the second half of that: `deriveKeyRef` uppercases the
 * id and replaces every non-alphanumeric run with `_`, and a credential
 * reference is a POSIX shell identifier, which cannot start with a digit. A
 * digit-leading id passes every check this card makes and then fails at the
 * credential seam with a raw regular expression the user cannot act on.
 */
const ROUTE_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

/**
 * Endpoint examples for protocols whose SDK expects a different base than an
 * OpenAI-compatible `/v1`: Anthropic's SDK appends `/v1/messages`, and the
 * Gemini protocol expects the API version in the base URL.
 */
const BASE_URL_PLACEHOLDERS: Readonly<Record<string, ModelsKey>> = {
  'anthropic-messages': 'customAnthropicBaseUrlPlaceholder',
  'google-generative-ai': 'customGeminiBaseUrlPlaceholder',
}

function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/** Props of {@link CustomProviderCard}. */
export interface CustomProviderCardProps {
  /** Route ids already declared, so the card refuses to shadow one. */
  taken: readonly string[]
  /** Wire protocols the adapter can serve, in the order it reports them. */
  protocols: readonly string[]
  /** Reasoning levels the adapter's schema accepts, in escalation order; empty shows no reasoning control. */
  reasoningLevels: readonly string[]
  /**
   * Revision of the `llm-pi-ai` user section this card opened at, sent with
   * the create so a route another tab declared meanwhile is a refusal rather
   * than a silent overwrite of its whole profile.
   */
  revision: number
  /** The Host operations this card writes and interrogates through. */
  operations: ModelsOperations
  /** Section copy. */
  t: (key: keyof typeof en) => string
  /** Disable writes (read-only settings provider). */
  readOnly: boolean
  /** Close the card; `changed` reports whether a provider was created. */
  onClose: (changed: boolean) => void
  /**
   * Called once per change with whether the create or the list's endpoint
   * interrogation is in flight, so the owner can hold its surface still.
   */
  onBusyChange?: (busy: boolean) => void
}

/**
 * Render the custom-provider creation card.
 * @param props - existing routes, protocol choices, wire faces, and copy.
 * @returns the creation card.
 */
export function CustomProviderCard(props: CustomProviderCardProps): ReactNode {
  const { taken, protocols, reasoningLevels, operations, t, onBusyChange } = props
  // The write is checked against the revision on which this draft was opened.
  const [openedAt] = useState(() => props.revision)
  const [route, setRoute] = useState('')
  const errorId = useId()
  const [displayName, setDisplayName] = useState('')
  const [baseURL, setBaseURL] = useState('')
  const [protocol, setProtocol] = useState(protocols[0] ?? '')
  const [keyDraft, setKeyDraft] = useState('')
  const [headers, setHeaders] = useState<Readonly<Record<string, string>> | undefined>(undefined)
  const [headersError, setHeadersError] = useState<string | undefined>(undefined)
  const [compat, setCompat] = useState<Record<string, unknown> | undefined>(undefined)
  const [models, setModels] = useState<readonly ModelDraft[]>([])
  const [busy, setBusy] = useState(false)
  const [listBusy, setListBusy] = useState(false)
  useEffect(() => { onBusyChange?.(busy || listBusy) }, [busy, listBusy, onBusyChange])
  const [failure, setFailure] = useState<string | undefined>(undefined)
  const [failureDismissed, setFailureDismissed] = useState(false)
  const [failureSequence, setFailureSequence] = useState(0)
  /**
   * The profile write landed. Only the key write can still be outstanding, so
   * the fields that describe the provider are settled and the retry path is
   * the credential alone.
   */
  const [committed, setCommitted] = useState(false)
  const disabled = props.readOnly || busy
  /** Everything but the key stops being editable once the provider exists. */
  const profileDisabled = disabled || committed

  const routeInvalid = route.length > 0 && !ROUTE_PATTERN.test(route)
  const routeTaken = taken.includes(route)
  const normalizedBaseURL = baseURL.trim()
  const baseUrlInvalid = baseURL.length > 0 && !isHttpUrl(normalizedBaseURL)
  // Rows are checked by the same per-row validator the editor cards use, so a
  // bad row is named by its position here too. Capacities have route-level
  // fallbacks; what a route cannot default is at least one model. Every row of
  // this hand-declared route edits its reasoning levels, so they are checked too.
  const reasoning = protocolReasoningLevels(protocol, reasoningLevels)
  const modelFailure = validateDeclaredModels(models, reasoning.levelsOnly ? reasoning.levels : undefined)
  // A blank key is a legal choice only where the protocol can authenticate without one.
  const keyMissing = protocolNeedsKey(protocol) && keyDraft.trim().length === 0
  const keyFailure = keyMissing ? 'keyRequired' as const : apiKeyFailure(keyDraft)
  // The typed key with paste whitespace removed. A blank field yields an empty
  // string, which the create path reads as "no key supplied" — a route may
  // legitimately authenticate through the provider's own ambient discovery.
  const keyValue = keyDraft.trim()
  const ready = route.length > 0 && !routeInvalid && !routeTaken
    && normalizedBaseURL.length > 0 && !baseUrlInvalid && models.length > 0 && modelFailure === undefined
    && keyFailure === undefined && headersError === undefined
  // The first unmet gate explains the disabled commit action in its tooltip.
  const hint = failure !== undefined || ready
    // The key field prints its own failure directly beneath itself, so a card
    // blocked only by the key stays silent here rather than answering with the
    // next unmet gate — which is satisfied, and reads as a second, false fault.
    || keyFailure !== undefined
    || headersError !== undefined
    // Same for the route id, and it must be tested rather than assumed: the
    // fallback arm below reads "no models yet", so an unmet route gate would
    // fall through to it and contradict the filled-in list right above.
    || route.length === 0 || routeInvalid || routeTaken || baseUrlInvalid
    ? undefined
    : normalizedBaseURL.length === 0
      ? t('customNeedsBaseUrl')
      : modelFailure !== undefined
        ? `${t('model')} ${String(modelFailure.index + 1)}: ${t(modelFailure.key)}`
        : t('customNeedsModels')

  /** Perform the create, returning a failure message or undefined. */
  const createOnce = async (): Promise<string | undefined> => {
    const keyRef = deriveKeyRef(route)
    const storesKey = keyValue.length > 0
    if (!committed) {
      const effectiveCompat = filterCompatForProtocol(compat, protocol)
      const profile = {
        ...displayName.length === 0 ? {} : { displayName },
        // The profile names the conventional reference only when this card is
        // about to store a key, matching the editor: a route declared with the
        // key left blank keeps its provider-native auth path (a credential
        // chain, ADC) instead of resolving a reference nothing ever sets.
        ...storesKey ? { apiKeyEnv: keyRef } : {},
        api: protocol,
        baseURL: normalizedBaseURL,
        ...headers === undefined ? {} : { headers },
        ...effectiveCompat === undefined ? {} : { compat: effectiveCompat },
        models: models.map(model => ({ ...model })),
      }
      // `taken` is a snapshot too, so the id check alone cannot see a route
      // declared after this card opened; the revision makes that race a
      // `settings-conflict` instead of a write over the other profile.
      const written = await operations.writeSettings(
        NS,
        [{ op: 'set', path: ['providers', route], value: profile as JsonValue }],
        openedAt,
      )
      if (written.kind !== 'written') {
        return written.kind === 'conflict' ? t('conflict') : written.message
      }
      // The provider now exists. A retry after the key write below fails must
      // not re-run this mutate: the revision it holds is the one this write
      // just superseded, so the Host would answer `settings-conflict` and the
      // key could never be stored from this card at all.
      setCommitted(true)
    }
    if (storesKey) {
      const stored = await operations.storeCredential(keyRef, keyValue)
      // The profile landed; saying the key did not is the only honest report,
      // and the retry above now goes straight back to this write.
      if (stored !== undefined) return stored
    }
    return undefined
  }

  const create = async (): Promise<void> => {
    setBusy(true)
    setFailure(undefined)
    setFailureDismissed(false)
    setFailureSequence(sequence => sequence + 1)
    try {
      const outcome = await createOnce()
      if (outcome !== undefined) {
        setFailure(outcome)
        return
      }
      props.onClose(true)
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles['editor']}>
      <div className={styles['fieldGrid2']}>
        <div className={styles['field']}>
          <span className={styles['fieldLabel']}>{t('customRoute')}</span>
          <Tooltip label={t(routeInvalid ? 'customRouteInvalid' : 'customRouteTaken')} disabled={!routeInvalid && !routeTaken} portal side="bottom">
            <Input variant="form"
              className={styles['input']}
              type="text"
              value={route}
              placeholder="acme-gateway"
              aria-label={t('customRoute')}
              aria-invalid={routeInvalid || routeTaken}
              aria-describedby={routeInvalid || routeTaken ? `${errorId}-route` : undefined}
              disabled={profileDisabled}
              onChange={(event) => { setRoute(event.target.value) }}
            />
          </Tooltip>
        </div>
        <div className={styles['field']}>
          <span className={styles['fieldLabel']}>{t('customDisplayName')}</span>
          <Input variant="form"
            className={styles['input']}
            type="text"
            value={displayName}
            placeholder={route.length === 0 ? t('customDisplayName') : route}
            aria-label={t('customDisplayName')}
            disabled={profileDisabled}
            onChange={(event) => { setDisplayName(event.target.value) }}
          />
        </div>
      </div>
      {/* A rejected id reads as a fault, not as guidance — the same split the
          key field below already makes between its failure and its hint. */}
      <p className={styles['advancedHint']}>{t('customRouteHint')}</p>
      {routeInvalid || routeTaken ? <span className={styles['visuallyHidden']} id={`${errorId}-route`}>{t(routeInvalid ? 'customRouteInvalid' : 'customRouteTaken')}</span> : null}
      <div className={styles['endpointProtocolGrid']}>
        <div className={styles['field']}>
          <span className={styles['fieldLabel']}>{t('baseUrl')}</span>
          <Tooltip label={t('customBaseUrlInvalid')} disabled={!baseUrlInvalid} portal side="bottom">
            <Input variant="form"
              className={styles['input']}
              type="text"
              value={baseURL}
              placeholder={t(BASE_URL_PLACEHOLDERS[protocol] ?? 'customBaseUrlPlaceholder')}
              aria-label={t('baseUrl')}
              aria-invalid={baseUrlInvalid}
              aria-describedby={baseUrlInvalid ? `${errorId}-baseUrl` : undefined}
              disabled={profileDisabled}
              onChange={(event) => { setBaseURL(event.target.value) }}
            />
          </Tooltip>
        </div>
        <div className={styles['field']}>
          <span className={styles['fieldLabel']}>{t('customApi')}</span>
          <SettingsSelect
            variant="block"
            aria-label={t('customApi')}
            value={protocol}
            disabled={profileDisabled}
            onChange={setProtocol}
            options={protocols.map(choice => ({ id: choice, label: protocolLabel(t, choice) }))}
          />
        </div>
      </div>
      {baseUrlInvalid ? <span className={styles['visuallyHidden']} id={`${errorId}-baseUrl`}>{t('customBaseUrlInvalid')}</span> : null}
      <div className={styles['field']}>
        <span className={styles['fieldLabel']}>{t('keyInput')}</span>
        <ConnectionTestControl
          probe={{
            settingsNs: NS,
            baseURL: normalizedBaseURL,
            api: protocol,
            ...keyValue.length === 0 ? {} : { apiKey: keyValue },
          }}
          blockedReason={normalizedBaseURL.length === 0
            ? 'customNeedsBaseUrl'
            : baseUrlInvalid
              ? 'customBaseUrlInvalid'
              : keyFailure === 'keyBlank' ? 'keyBlankNew' : keyFailure}
          disabled={profileDisabled}
          operations={operations}
          t={t}
          leading={(
            <Tooltip label={keyFailure === undefined ? '' : t(keyFailure === 'keyBlank' ? 'keyBlankNew' : keyFailure)} disabled={keyFailure === undefined} portal side="bottom">
              <ApiKeyInput
                t={t}
                value={keyDraft}
                placeholder={t('keyPlaceholder')}
                aria-label={t('keyInput')}
                aria-invalid={keyFailure !== undefined}
                aria-describedby={keyFailure === undefined ? undefined : `${errorId}-key`}
                required={protocolNeedsKey(protocol)}
                disabled={disabled}
                onChange={(event) => { setKeyDraft(event.target.value) }}
              />
            </Tooltip>
          )}
        />
        {/* A create card has no stored key to keep, so the blank case says
            what a blank field means here instead: this route may authenticate
            through the provider's own ambient discovery or OAuth. A key the
            protocol requires is a requirement still to meet, not a fault. */}
        {keyFailure === undefined
          ? null
          : <span className={styles['visuallyHidden']} id={`${errorId}-key`}>{t(keyFailure === 'keyBlank' ? 'keyBlankNew' : keyFailure)}</span>}
      </div>
      <ModelListEditor
        models={models}
        onChange={setModels}
        reasoningLevels={reasoning.levels}
        reasoningLevelsOnly={reasoning.levelsOnly}
        probe={{
          settingsNs: NS,
          baseURL: normalizedBaseURL,
          api: protocol,
          ...keyValue.length === 0 ? {} : { apiKey: keyValue },
        }}
        probeBlocked={baseUrlInvalid
          ? 'customBaseUrlInvalid'
          : keyFailure === 'keyBlank' ? 'keyBlankNew' : keyFailure}
        operations={operations}
        t={t}
        disabled={profileDisabled}
        onBusyChange={setListBusy}
      />
      <div className={styles['advancedSubgroup']}>
        <span className={styles['advancedSubgroupTitle']}>{t('advancedOptionsTitle')}</span>
        <HeadersEditor
          headers={headers}
          t={t}
          disabled={profileDisabled}
          onChange={(next, err) => {
            setHeaders(next)
            setHeadersError(err)
          }}
        />
        <CompatEditor
          compat={compat}
          protocol={protocol}
          t={t}
          disabled={profileDisabled}
          onChange={setCompat}
        />
      </div>
      {failure !== undefined && !failureDismissed
        ? <Toast key={failureSequence} tone="error" text={failure} holdMs={9000} onDone={() => { setFailureDismissed(true) }} />
        : null}
      {/* Only the gates with something to say render; the route-id gate has its
          own field-level hint, so its blocked state would print an empty line. */}
      <EditorFooter
        t={t}
        busy={busy}
        submitDisabled={disabled || !ready}
        submitLabelKey="create"
        submitBusyLabelKey="creating"
        submitHint={failure ?? (routeInvalid || routeTaken ? t(routeInvalid ? 'customRouteInvalid' : 'customRouteTaken')
          : baseUrlInvalid ? t('customBaseUrlInvalid')
            : keyFailure !== undefined ? t(keyFailure === 'keyBlank' ? 'keyBlankNew' : keyFailure)
              : headersError ?? hint)}
        onCancel={() => { props.onClose(committed) }}
        onSubmit={() => { void create() }}
      />
    </div>
  )
}
