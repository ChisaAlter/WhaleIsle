/** Pure domain view models and input parsers for the Gateway settings tab. */

import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteIceServer, RemoteSnapshot, RemoteTransportMode } from './desktop-shell.ts'
import type { RemoteLocaleKey } from './locales.ts'

/** Locale lookup function bound to the `settings.remote` namespace. */
export type GatewayTranslator = PropsLocale<'settings.remote'>['t']

/** Valid STUN/TURN URI syntax accepted by WebRTC ICE configuration. */
export const ICE_URL_RE = /^(?:stuns?|turns?):[^\s\0]{1,512}$/i

/** Semantic tone driving the gateway status overview dot and badge. */
export type GatewayStatusTone = 'success' | 'warning' | 'danger' | 'neutral'

/** Derived read-only status summary rendered at the top of Gateway settings. */
export interface GatewayStatusView {
  tone: GatewayStatusTone
  headline: string
  modeBadge: string
  metaText: string
}

/** Dirty state per editable gateway input field, driving button emphasis. */
export interface GatewayDirtyFlags {
  relayUrl: boolean
  relayToken: boolean
  port: boolean
  iceServers: boolean
}

/** Current draft strings held by Gateway settings inputs. */
export interface GatewayDraftValues {
  relayUrl: string
  relayToken: string
  port: string
  iceServers: string
}

const TRANSPORT_LABEL_KEYS: Readonly<Record<RemoteTransportMode, RemoteLocaleKey>> = {
  p2p: 'transportP2p',
  turn: 'transportTurn',
  relay: 'transportRelay',
  lan: 'modeLan',
}

/**
 * Serialize persisted ICE server entries into an editable textarea draft.
 * @param servers - configured STUN/TURN entries from the gateway snapshot.
 * @returns line-delimited URIs or formatted JSON when credentials are present.
 */
export function formatIceServersDraft(servers: readonly RemoteIceServer[] | undefined): string {
  if (servers === undefined || servers.length === 0) return ''
  const hasCredentials = servers.some(s => Boolean(s.username || s.credential || Array.isArray(s.urls)))
  if (hasCredentials) return JSON.stringify(servers, null, 2)
  return servers.map(s => (Array.isArray(s.urls) ? s.urls.join('\n') : s.urls)).join('\n')
}

/**
 * Parse a STUN/TURN textarea draft from either newline URIs or a JSON array.
 * @param raw - user draft text.
 * @returns validated server entries, or null when syntax is invalid.
 */
export function parseIceServersDraft(raw: string): RemoteIceServer[] | null {
  const trimmed = raw.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (!Array.isArray(parsed)) return null
      const out: RemoteIceServer[] = []
      for (const item of parsed) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return null
        const rec = item as Record<string, unknown>
        const urls = rec.urls
        const urlStrings = Array.isArray(urls)
          ? urls.filter((u): u is string => typeof u === 'string')
          : null
        const urlList = typeof urls === 'string'
          ? [urls.trim()]
          : Array.isArray(urls) && urlStrings !== null && urlStrings.length === urls.length
            ? urlStrings.map(u => u.trim())
            : null
        if (!urlList || urlList.length === 0 || urlList.some(u => !ICE_URL_RE.test(u))) return null
        const firstUrl = urlList[0]
        const next: RemoteIceServer = { urls: urlList.length === 1 && firstUrl !== undefined ? firstUrl : urlList }
        if (typeof rec.username === 'string' && rec.username) next.username = rec.username
        if (typeof rec.credential === 'string' && rec.credential) next.credential = rec.credential
        out.push(next)
      }
      return out
    } catch {
      return null
    }
  }
  const lines = trimmed.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const out: RemoteIceServer[] = []
  for (const line of lines) {
    if (!ICE_URL_RE.test(line)) return null
    out.push({ urls: line })
  }
  return out
}

/**
 * Explain why Relay is unavailable, or return the ready-state mode description.
 * @param snap - latest remote snapshot.
 * @param t - locale lookup.
 * @returns localized mode description.
 */
export function modeDescription(snap: RemoteSnapshot, t: GatewayTranslator): string {
  if (snap.relayConfigured) return t('modeDesc')
  const hasUrl = Boolean(snap.relayUrl)
  const hasToken = Boolean(snap.relayTokenSet)
  if (hasUrl && !hasToken) return t('relayNeedsToken')
  if (!hasUrl && hasToken) return t('relayNeedsUrl')
  return t('relayNeedsBoth')
}

function resolveStatusLead(snap: RemoteSnapshot, isLan: boolean, t: GatewayTranslator): {
  tone: GatewayStatusTone
  headline: string
} {
  if (snap.error) return { tone: 'danger', headline: t('statusFault') }
  if (!snap.enabled) return { tone: 'neutral', headline: t('statusOff') }
  if (snap.starting) return { tone: 'warning', headline: t('statusStarting') }
  if (!snap.listening) return { tone: 'warning', headline: t('statusStopped') }
  if (!isLan && snap.relayError) return { tone: 'warning', headline: t('statusRelayRetrying') }
  if (!isLan && snap.relayConnected === false) return { tone: 'warning', headline: t('statusRelayConnecting') }
  if (isLan && snap.lanReady === false) return { tone: 'warning', headline: t('statusStarting') }
  return { tone: 'success', headline: t('statusRunning') }
}

/**
 * Derive the top status summary card model from the latest remote snapshot.
 * @param snap - latest remote snapshot.
 * @param t - locale lookup.
 * @returns status tone, headline, transport/mode badge, and compact metadata.
 */
export function deriveGatewayStatus(snap: RemoteSnapshot, t: GatewayTranslator): GatewayStatusView {
  const isLan = snap.mode === 'lan'
  const { tone, headline } = resolveStatusLead(snap, isLan, t)
  const activeMode = snap.activeTransportMode
  const modeBadge = activeMode && activeMode in TRANSPORT_LABEL_KEYS
    ? t(TRANSPORT_LABEL_KEYS[activeMode])
    : isLan
      ? t('modeLan')
      : t('modeRelay')

  if (!snap.enabled) {
    return { tone, headline, modeBadge, metaText: t('statusOffHint') }
  }

  const relayHost = !isLan ? (snap.relayUrl || snap.defaultRelayUrl || '') : ''
  const portText = snap.port ? t('statusPort', { port: String(snap.port) }) : ''
  const deviceCount = snap.devices?.length ?? 0
  const devicesText = deviceCount > 0
    ? t('statusDevices', { count: String(deviceCount) })
    : t('statusNoDevices')
  const metaText = [relayHost, portText, devicesText].filter(Boolean).join(' · ')
  return { tone, headline, modeBadge, metaText }
}

/**
 * Compare current editable drafts against the saved snapshot.
 * @param snap - latest saved remote snapshot.
 * @param drafts - current draft values from controlled inputs.
 * @returns per-field dirty booleans.
 */
export function deriveGatewayDirty(snap: RemoteSnapshot, drafts: GatewayDraftValues): GatewayDirtyFlags {
  return {
    relayUrl: drafts.relayUrl.trim() !== (snap.relayUrl || '').trim(),
    relayToken: drafts.relayToken.trim().length > 0,
    port: drafts.port.trim() !== String(snap.port ?? 3180),
    iceServers: drafts.iceServers.trim() !== formatIceServersDraft(snap.iceServers).trim(),
  }
}
