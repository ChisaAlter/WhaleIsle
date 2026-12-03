/**
 * Models-page extension slots — the extension seats through which plugins
 * distributed outside this package add UI to the Models settings section
 * without editing it.
 *
 * `settings.models.provider-card` is keyed by the row's owning settings
 * namespace (`ProviderDirectoryEntry.settingsNs`): an adapter family's
 * companion plugin registers one entry under the family's namespace and
 * receives every card of that family — shipped, added, and hand-declared rows
 * alike — while the section never learns what the namespace means. Keying on
 * the namespace follows `settings.plugin.item`, and the key domain stays the
 * open string space because hand-declared route ids are user-chosen at
 * runtime.
 *
 * `settings.models.header` and `settings.models.provider-card.extras` are open
 * ordered lists so cross-cutting plugins (such as DeepSeek Account and Wisle
 * Cloud sync/routing) compose cleanly above the OAuth box and inside every
 * provider card without colliding with single-owner or namespace-keyed seats.
 *
 * TYPE HOME RATIONALE: the Models section declares these slots at runtime,
 * and a plugin registering an extension already depends on this package for
 * the declaration. The types therefore live with their declarer.
 */

import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type { ProviderDirectoryEntry } from './store.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /**
     * Ordered extension area above the provider cards and OAuth header control
     * (e.g. account sign-in or status headers). Without a registrant the area
     * renders nothing.
     */
    'settings.models.header': { kind: 'list'; scope: 'root'; owner: ModelsHeaderOwnerProps }
    /**
     * One provider card's adapter extension area, dispatched with
     * `entryKey = settingsNs` on every card that renders a directory row: a
     * saved row's card (its first-run setup posture included) and the
     * add-provider draft card. The hand-declared draft card has no directory
     * row yet, so it dispatches nothing until saved. Without a registrant the
     * area renders nothing.
     */
    'settings.models.provider-card': { kind: 'keyed'; scope: 'root'; owner: ProviderCardExtrasOwnerProps }
    /**
     * Ordered extension area inside every provider card (including featured OAuth
     * cards, setup cards, add-provider drafts, and saved rows) for cross-plugin
     * controls without colliding with `settings.models.provider-card`. Without a
     * registrant the area renders nothing.
     */
    'settings.models.provider-card.extras': { kind: 'list'; scope: 'root'; owner: ProviderCardExtrasOwnerProps }
    /** Optional account login choice before the credential editor. */
    'settings.models.sign-in': { kind: 'single'; scope: 'root'; owner: { complete: () => void; useApiKey: () => void } }
    /**
     * Ordered extension area after the provider rows and the add controls.
     * Without a registrant the area renders nothing.
     */
    'settings.models.footer': { kind: 'list'; scope: 'root'; owner: ModelsFooterOwnerProps }
  }
}

/** Owner share of the header area (the section supplies nothing). */
export interface ModelsHeaderOwnerProps {
  /** Marker field: header owner props are intentionally empty. */
  children?: never
}

/** Owner share of one provider-card extension occurrence. */
export interface ProviderCardExtrasOwnerProps {
  /** The card's directory row (route id, display name, settings address, live state). */
  provider: ProviderDirectoryEntry
  /** Whether any layer configures this provider (its profile resolves); `false` while the add-provider draft edits a dormant row. */
  configured: boolean
  /** Whether the row's referenced api-key credential is confirmed configured (the page's credential join). */
  keyConfigured: boolean
  /** Whether an OAuth credential record is currently configured for this provider. */
  oauthConfigured?: boolean
}

/** Owner share of the footer area (the section supplies nothing). */
export interface ModelsFooterOwnerProps {
  /** Marker field: footer owner props are intentionally empty. */
  children?: never
}
