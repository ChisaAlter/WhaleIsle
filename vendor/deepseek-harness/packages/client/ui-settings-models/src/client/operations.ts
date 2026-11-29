/**
 * The Host reads and writes the Models cards perform, as callbacks built in the
 * plugin body. Cards receive these instead of a context: the outcomes name what
 * a card renders — a stored view, a stale revision, a refusal message — so the
 * failure codes and Remote namespaces stay in the apply world.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {
  AuthorizationStreamEvent,
  LlmDiscoveredModel, LlmModelDiscoveryRequest,
  SettingsNamespaceView, SettingsPathOpView,
} from '@deepseek-ai/dsh-api-remotes/client'

/** Optional authorization remote namespace, tolerating mocked contexts that omit it. */
export type AuthorizationRemote = ClientContext['remote']['authorization']

/**
 * Safely resolve `remote.authorization` from either Cordis service lookup or a
 * plain test-double `ctx.remote` object without failing when absent.
 * @param ctx - plugin context or test-double context.
 * @returns the authorization remote namespace if mounted.
 */
export function authorizationRemoteOf(ctx: ClientContext): AuthorizationRemote | undefined {
  const get = (ctx as { get?: (name: string) => unknown }).get
  if (typeof get === 'function') {
    const fromGet = get.call(ctx, 'remote.authorization') as AuthorizationRemote | undefined
    if (fromGet !== undefined) return fromGet
    const reflect = (ctx as { reflect?: { props?: Record<string, unknown> } }).reflect
    if (reflect?.props?.['remote.authorization'] !== undefined) return undefined
  }
  return (ctx as { remote?: Partial<ClientContext['remote']> }).remote?.authorization
}

/** Allow only http(s) URLs when delegating to an external browser. */
function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

/** What one namespace write answered. */
export type SettingsWriteOutcome =
  /** Committed; the view carries the stored user subtree and the new revision. */
  | { readonly kind: 'written'; readonly view: SettingsNamespaceView }
  /**
   * The stored revision moved after the card read it, so the draft is stale.
   * The message stays for callers that report the Host diagnostic as it is.
   */
  | { readonly kind: 'conflict'; readonly message: string }
  /** Any other refusal, with the Host's own diagnostic. */
  | { readonly kind: 'refused'; readonly message: string }

/** What one endpoint interrogation answered. */
export type ModelDiscoveryOutcome =
  /** The candidates the provider disclosed, in its own order. */
  | { readonly kind: 'found'; readonly models: readonly LlmDiscoveredModel[] }
  /** The interrogation was refused, with the Host's own diagnostic. */
  | { readonly kind: 'refused'; readonly message: string }

/**
 * Normalize a discoverModels wire/stub payload to the candidate array the
 * picker maps over. The Host Remote returns `LlmDiscoveredModel[]`; some
 * carriers and desktop e2e stubs wrap that as `{ models: [...] }`, and a
 * models.dev catalog object is neither. A non-array must not reach `.map` /
 * `.filter`.
 * @param value - `response.value` from `remote.llm.discoverModels`.
 * @returns discovered model rows, or empty when the payload is not a list.
 */
export function discoveredModelsOf(value: unknown): readonly LlmDiscoveredModel[] {
  if (Array.isArray(value)) return value as readonly LlmDiscoveredModel[]
  if (value !== null && typeof value === 'object') {
    const models = (value as { models?: unknown }).models
    if (Array.isArray(models)) return models as readonly LlmDiscoveredModel[]
  }
  return []
}

/** The Host operations the Models page and its cards invoke. */
export interface ModelsOperations {
  /**
   * Store one credential literal under its reference.
   * @param ref - credential reference name.
   * @param value - the literal to store.
   * @returns the refusal message, or undefined once stored.
   */
  storeCredential(ref: string, value: string): Promise<string | undefined>
  /**
   * Remove one credential reference (idempotent).
   * @param ref - credential reference name.
   * @returns the refusal message, or undefined once removed.
   */
  removeCredential(ref: string): Promise<string | undefined>
  /**
   * Apply path operations to one settings namespace.
   * @param ns - settings namespace identity.
   * @param ops - ordered path operations against the stored section, as the
   * wire takes them (the Remote signature owns the array).
   * @param expectedRevision - revision the draft was opened at, or undefined to write unfenced.
   * @returns the write outcome the card renders from.
   */
  writeSettings(
    ns: string,
    ops: SettingsPathOpView[],
    expectedRevision: number | undefined,
  ): Promise<SettingsWriteOutcome>
  /**
   * Ask a provider endpoint what models it serves.
   * @param settingsNs - namespace whose adapter family answers.
   * @param request - endpoint facts as the form currently shows them.
   * @returns the candidates, or the refusal.
   */
  discoverModels(settingsNs: string, request: LlmModelDiscoveryRequest): Promise<ModelDiscoveryOutcome>
  /**
   * Start an interactive authorization flow and stream progress events until settlement or abort.
   * @param key - credential record key (`<scope>/<id>`).
   * @param method - authorization method id (e.g. `'oauth'`).
   * @param onEvent - callback receiving streamed notices, prompts, and terminal events.
   * @param signal - cancellation signal owned by the caller.
   */
  startAuthorization(
    key: string,
    method: string | undefined,
    onEvent: (event: AuthorizationStreamEvent) => void,
    signal: AbortSignal,
  ): Promise<void>
  /**
   * Submit or decline one interactive authorization prompt.
   * @param promptId - identifier from the `prompt` stream event.
   * @param answer - user input / chosen option id, or `null` to decline.
   * @returns the refusal message, or undefined once accepted.
   */
  respondAuthorizationPrompt(promptId: string, answer: string | null): Promise<string | undefined>
  /**
   * Cancel an in-flight authorization attempt for a credential key.
   * @param key - credential record key (`<scope>/<id>`).
   * @returns the refusal message, or undefined once cancelled.
   */
  cancelAuthorization(key: string): Promise<string | undefined>
  /**
   * Remove one stored credential record (such as an OAuth grant).
   * @param key - credential record key (`<scope>/<id>`).
   * @returns the refusal message, or undefined once removed.
   */
  removeCredentialRecord(key: string): Promise<string | undefined>
  /**
   * Open an external http(s) URL in the desktop shell browser or a browser tab.
   * @param url - external destination URL.
   */
  openExternalUrl(url: string): void
}

/**
 * Bind the page's Host operations to the plugin's own Remote namespaces.
 * @param ctx - the page plugin's context, which declares `remote.credentials`,
 * `remote.llm`, and `remote.settings` in its own `inject`.
 * @returns the callbacks the section and its cards are injected with.
 */
export function createModelsOperations(ctx: ClientContext): ModelsOperations {
  return {
    storeCredential: async (ref, value) => {
      const response = await ctx.remote.credentials.set(ref, value)
      return response.ok ? undefined : response.error.message
    },
    removeCredential: async (ref) => {
      const response = await ctx.remote.credentials.unset(ref)
      return response.ok ? undefined : response.error.message
    },
    writeSettings: async (ns, ops, expectedRevision) => {
      const response = await ctx.remote.settings.mutate(ns, ops, expectedRevision)
      if (response.ok) return { kind: 'written', view: response.value }
      const { code, message } = response.error
      return code === 'settings/conflict' ? { kind: 'conflict', message } : { kind: 'refused', message }
    },
    discoverModels: async (settingsNs, request) => {
      const response = await ctx.remote.llm.discoverModels(settingsNs, request)
      return response.ok
        ? { kind: 'found', models: discoveredModelsOf(response.value) }
        : { kind: 'refused', message: response.error.message }
    },
    startAuthorization: async (key, method, onEvent, signal) => {
      const authorization = authorizationRemoteOf(ctx)
      if (typeof authorization?.start !== 'function') {
        throw new Error('Authorization service is unavailable.')
      }
      if (signal.aborted) return
      const stream = authorization.start(key, method, signal)
      const dispose = (): void => {
        if (typeof (stream as { dispose?: unknown }).dispose === 'function') {
          (stream as { dispose: () => void }).dispose()
        }
      }
      const onAbort = (): void => { dispose() }
      const aborted = (): boolean => signal.aborted
      signal.addEventListener('abort', onAbort, { once: true })
      try {
        for await (const event of stream) {
          if (aborted()) break
          onEvent(event)
        }
      } catch (error) {
        if (aborted()) return
        throw error
      } finally {
        signal.removeEventListener('abort', onAbort)
        dispose()
      }
    },
    respondAuthorizationPrompt: async (promptId, answer) => {
      const authorization = authorizationRemoteOf(ctx)
      if (typeof authorization?.respondPrompt !== 'function') {
        return 'Authorization service is unavailable.'
      }
      const response = await authorization.respondPrompt(promptId, answer)
      return response.ok ? undefined : response.error.message
    },
    cancelAuthorization: async (key) => {
      const authorization = authorizationRemoteOf(ctx)
      if (typeof authorization?.cancel !== 'function') return undefined
      const response = await authorization.cancel(key)
      return response.ok ? undefined : response.error.message
    },
    removeCredentialRecord: async (key) => {
      const credentials = ctx.remote.credentials
      if (typeof credentials.deleteRecord !== 'function') {
        return 'Credential record deletion is unavailable.'
      }
      const response = await credentials.deleteRecord(key)
      return response.ok ? undefined : response.error.message
    },
    openExternalUrl: (url) => {
      if (!isSafeExternalUrl(url)) return
      const runtime = globalThis as {
        shell?: { openExternal?: (target: string) => unknown }
        window?: { open?: (target?: string, windowName?: string, features?: string) => unknown }
      }
      const openExternal = runtime.shell?.openExternal
      if (typeof openExternal === 'function') {
        void Promise.resolve(openExternal(url)).catch(() => undefined)
        return
      }
      runtime.window?.open?.(url, '_blank', 'noopener,noreferrer')
    },
  }
}

/** Persist the built-in provider defaults after its first successful OAuth login. */
export function activateOAuthProvider(
  operations: ModelsOperations,
  namespace: string,
  path: readonly string[],
  revision: number,
): Promise<SettingsWriteOutcome> {
  return operations.writeSettings(namespace, [{ op: 'set', path: [...path], value: {} }], revision)
}
