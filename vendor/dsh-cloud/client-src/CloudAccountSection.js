/**
 * Permanent `settings.section('account')` UI (`order: -10`):
 * - Signed out: delegates to `CloudAccountSignedOut` (Official vs Self-Hosted + PKCE / password).
 * - Signed in: identity (`user.id` + `activeTunnelTasks` array), Space list, paired devices
 *   (`{ localDevices, serverDevices }` + 6-state lifecycle + `foreign` replace/cancel + `'revoked'`),
 *   `.seal` trust policy (`trustMode` object guard + `lockedToEnforce`), and 30-day `standing-grant`
 *   management (`scope: 'read-only' | 'run'`).
 */

import * as React from 'react';
import { Button, Input, SettingsSelect, StateDot, Tag } from '@deepseek-ai/dsh-client-ui-primitives';
import { CloudAccountSignedOut } from './CloudAccountSignedOut.js';
import { TRUST_MODES, deviceStateNameOf, normalizeBillingSummary } from './cloud-store.js';

const h = React.createElement;

const DEVICE_STATE_KEYS = Object.freeze([
  'unpaired',
  'active',
  'signed-out',
  'foreign',
  'tombstone',
  'orphaned',
  'broken',
  'stopped',
]);

/**
 * Format localized Capy device state label.
 * @param {Function} t
 * @param {string} stateName
 * @returns {string}
 */
function formatDeviceState(t, stateName) {
  const key = DEVICE_STATE_KEYS.includes(stateName) ? stateName : 'unpaired';
  return t(`account.deviceState.${key}`);
}

/** @param {{ state: Record<string, any>, cloudStore: any, t: Function }} props */
function IdentityCard({ state, cloudStore, t }) {
  const user = state.user || {};
  const label = user.displayName || user.username || user.email || user.id || user.userId || '-';
  const serverLabel = state.serverMode === 'self-hosted'
    ? t('launcher.selfHosted')
    : t('launcher.officialCloud');
  const taskCount = Array.isArray(state.activeTunnelTasks)
    ? state.activeTunnelTasks.length
    : Number(state.activeTunnelTasks || 0);
  return h(
    'div',
    { className: 'dshc-card', 'data-cloud-section': 'identity' },
    h(
      'div',
      { className: 'dshc-rowBetween' },
      h(
        'div',
        { className: 'dshc-cardTitle' },
        h(StateDot, { state: state.tunnelConnected ? 'done' : 'idle' }),
        h('span', null, t('account.identityTitle')),
        h(Tag, { tone: 'outline' }, serverLabel),
      ),
      h(
        Button,
        { variant: 'ghost', size: 'sm', onClick: () => void cloudStore.signOut(), disabled: state.busy },
        t('account.signOut'),
      ),
    ),
    h('div', { className: 'dshc-row' }, h('strong', null, label), user.email ? h('span', { className: 'dshc-caption' }, user.email) : null),
    state.serverOrigin ? h('div', { className: 'dshc-caption dshc-mono' }, state.serverOrigin) : null,
    h(
      'div',
      { className: 'dshc-row dshc-caption' },
      h('span', null, state.tunnelConnected ? t('account.tunnelConnected') : t('account.tunnelDisconnected')),
      h('span', null, t('account.activeTasks', { count: taskCount })),
    ),
  );
}

/** @param {{ state: Record<string, any>, t: Function }} props */
function SpacesCard({ state, t }) {
  const spaces = Array.isArray(state.spaces) ? state.spaces : [];
  return h(
    'div',
    { className: 'dshc-card', 'data-cloud-section': 'spaces' },
    h('div', { className: 'dshc-cardTitle' }, t('account.spacesTitle')),
    spaces.length === 0
      ? h('div', { className: 'dshc-caption' }, t('account.spacesEmpty'))
      : h(
        'div',
        { className: 'dshc-list' },
        spaces.map((sp, index) => {
          const id = typeof sp === 'string' ? sp : (sp?.spaceId || sp?.id || String(index));
          const title = (typeof sp === 'object' && sp?.name) ? sp.name : id;
          const active = id === state.activeSpaceId;
          return h(
            'div',
            { key: id, className: 'dshc-listItem' },
            h('span', null, title),
            active ? h(Tag, { tone: 'outline' }, 'active') : null,
          );
        }),
      ),
  );
}

/** @param {{ state: Record<string, any>, cloudStore: any, t: Function }} props */
function DevicesCard({ state, cloudStore, t }) {
  const devices = Array.isArray(state.devices) ? state.devices : [];
  const spaceId = state.activeSpaceId || '';
  const currentDevState = deviceStateNameOf(state);
  const deviceReason = state.deviceState?.reason || '';

  return h(
    'div',
    { className: currentDevState === 'foreign' ? 'dshc-card dshc-cardWarn' : 'dshc-card', 'data-cloud-section': 'devices' },
    h(
      'div',
      { className: 'dshc-rowBetween' },
      h(
        'div',
        { className: 'dshc-cardTitle' },
        h('span', null, t('account.devicesTitle')),
        h(Tag, { tone: 'outline' }, formatDeviceState(t, currentDevState)),
      ),
      h(
        Button,
        {
          variant: 'ghost',
          size: 'sm',
          disabled: state.busy,
          onClick: () => void cloudStore.listDevices(spaceId ? { spaceId } : undefined),
        },
        t('account.devicesRefresh'),
      ),
    ),
    deviceReason ? h('div', { className: 'dshc-caption' }, deviceReason) : null,
    currentDevState === 'foreign'
      ? h(
        'div',
        { className: 'dshc-col', 'data-foreign-device-banner': 'true' },
        h('strong', null, t('account.foreignTitle')),
        h('div', { className: 'dshc-caption' }, t('account.foreignDesc')),
        h(
          'div',
          { className: 'dshc-row' },
          h(
            Button,
            {
              variant: 'primary',
              size: 'sm',
              disabled: state.busy,
              onClick: () => void cloudStore.confirmForeignDevice({ spaceId, action: 'replace' }),
            },
            t('account.foreignReplace'),
          ),
          h(
            Button,
            {
              variant: 'ghost',
              size: 'sm',
              disabled: state.busy,
              onClick: () => void cloudStore.confirmForeignDevice({ spaceId, action: 'cancel' }),
            },
            t('account.foreignCancel'),
          ),
        ),
      )
      : null,
    devices.length === 0
      ? h('div', { className: 'dshc-caption' }, t('account.devicesEmpty'))
      : h(
        'div',
        { className: 'dshc-list' },
        devices.map((dev, idx) => {
          const deviceId = dev?.deviceId || dev?.id || String(idx);
          const name = dev?.name || dev?.hostname || deviceId;
          const devState = dev?.state || 'active';
          return h(
            'div',
            { key: deviceId, className: 'dshc-listItem' },
            h(
              'div',
              { className: 'dshc-col' },
              h('span', null, name),
              h('span', { className: 'dshc-caption dshc-mono' }, `${deviceId} · ${formatDeviceState(t, devState)}`),
            ),
            h(
              Button,
              {
                variant: 'ghost',
                size: 'sm',
                disabled: state.busy || devState === 'tombstone',
                onClick: () => void cloudStore.revokeDevice({ deviceId, reason: 'revoked' }),
              },
              t('account.revokeDevice'),
            ),
          );
        }),
      ),
  );
}

/** @param {{ state: Record<string, any>, cloudStore: any, t: Function }} props */
function TrustAndGrantsCard({ state, cloudStore, t }) {
  const [scope, setScope] = React.useState('read-only');
  const [workspacePath, setWorkspacePath] = React.useState('');
  const [logicalRepoKey, setLogicalRepoKey] = React.useState('');
  const [label, setLabel] = React.useState('');
  const [ttlDays, setTtlDays] = React.useState('30');
  const grants = Array.isArray(state.standingGrants) ? state.standingGrants : [];
  const trust = state.trustMode || {};
  const effectiveTrustMode = trust.effectiveMode || trust.mode || 'enforce';
  const downgradeLocked = Boolean(trust.lockedToEnforce || trust.canDowngrade === false);
  const grantsLocked = trust.canIssueStandingGrant === false;

  const handleGrant = () => {
    if (grantsLocked) return;
    const parsed = Number.parseInt(ttlDays, 10);
    const clampedDays = Number.isFinite(parsed) ? Math.min(30, Math.max(1, parsed)) : 30;
    const trimmedPath = workspacePath.trim();
    const trimmedRepo = logicalRepoKey.trim();
    if (!trimmedPath && !trimmedRepo) return;
    void cloudStore.grantStanding({
      scope: scope === 'run' ? 'run' : 'read-only',
      ...(trimmedPath ? { workspacePath: trimmedPath } : {}),
      ...(trimmedRepo ? { logicalRepoKey: trimmedRepo } : {}),
      ttlDays: clampedDays,
      ...(label.trim() ? { label: label.trim() } : {}),
    });
    setWorkspacePath('');
    setLogicalRepoKey('');
    setLabel('');
  };

  return h(
    'div',
    { className: trust.tamperDetected ? 'dshc-card dshc-cardWarn' : 'dshc-card', 'data-cloud-section': 'trust-grants' },
    h(
      'div',
      { className: 'dshc-rowBetween' },
      h('div', { className: 'dshc-cardTitle' }, t('account.trustTitle')),
      h(Tag, { tone: 'outline', 'data-seal-status': trust.sealIntact === false ? 'tampered' : 'intact' },
        trust.tamperDetected || trust.sealIntact === false ? t('account.sealTampered') : t('account.sealIntact')),
    ),
    h('div', { className: 'dshc-caption' }, t('account.trustDesc')),
    downgradeLocked ? h('div', { className: 'dshc-error', 'data-trust-locked': 'true' }, trust.reason || t('account.lockedEnforce')) : null,
    h(
      'div',
      { className: 'dshc-row', role: 'group', 'aria-label': t('account.trustTitle') },
      TRUST_MODES.map((mode) => h(
        Button,
        {
          key: mode,
          variant: effectiveTrustMode === mode ? 'primary' : 'ghost',
          size: 'sm',
          'aria-pressed': effectiveTrustMode === mode,
          disabled: state.busy || (downgradeLocked && mode !== 'enforce'),
          onClick: () => void cloudStore.setTrustMode({ mode }),
        },
        t(`account.trust.${mode}`),
      )),
    ),
    h('div', { className: 'dshc-cardTitle', style: { marginTop: 4 } }, t('account.grantsTitle')),
    grants.length === 0
      ? h('div', { className: 'dshc-caption' }, t('account.grantsEmpty'))
      : h(
        'div',
        { className: 'dshc-list' },
        grants.map((grant, idx) => {
          const grantId = grant?.grantId || grant?.id || String(idx);
          const desc = grant?.label || grant?.pathPrefixes?.[0] || grant?.logicalRepoKey || grantId;
          const tier = grant?.allowedTier || grant?.scope || 'read-only';
          return h(
            'div',
            { key: grantId, className: 'dshc-listItem' },
            h(
              'div',
              { className: 'dshc-col' },
              h('span', null, desc),
              h('span', { className: 'dshc-caption dshc-mono' }, `${tier} · ${grantId}`),
            ),
            h(
              Button,
              {
                variant: 'ghost',
                size: 'sm',
                disabled: state.busy,
                onClick: () => void cloudStore.revokeStanding({ grantId }),
              },
              t('account.grantRevoke'),
            ),
          );
        }),
      ),
    h(
      'div',
      { className: 'dshc-row' },
      h(SettingsSelect, {
        variant: 'inline',
        portal: true,
        value: scope,
        options: [
          { id: 'read-only', label: t('account.grantScopeReadOnly') },
          { id: 'run', label: t('account.grantScopeRun') },
        ],
        onChange: (next) => setScope(next),
        'aria-label': t('account.grantScope'),
      }),
      h(Input, {
        className: 'dshc-grow',
        value: workspacePath,
        onChange: (e) => setWorkspacePath(e?.target ? e.target.value : String(e || '')),
        placeholder: t('account.grantPathPlaceholder'),
      }),
      h(Input, {
        style: { width: 140 },
        value: logicalRepoKey,
        onChange: (e) => setLogicalRepoKey(e?.target ? e.target.value : String(e || '')),
        placeholder: t('account.grantRepoPlaceholder'),
      }),
      h(Input, {
        style: { width: 120 },
        value: label,
        onChange: (e) => setLabel(e?.target ? e.target.value : String(e || '')),
        placeholder: t('account.grantLabelPlaceholder'),
      }),
      h(Input, {
        style: { width: 84 },
        value: ttlDays,
        onChange: (e) => setTtlDays(e?.target ? e.target.value : String(e || '')),
        placeholder: t('account.grantTtlPlaceholder'),
      }),
      h(
        Button,
        {
          variant: 'ghost',
          size: 'sm',
          disabled: state.busy || grantsLocked || (!workspacePath.trim() && !logicalRepoKey.trim()),
          onClick: handleGrant,
        },
        t('account.grantAdd'),
      ),
    ),
  );
}

/**
 * Format cents amount as currency string.
 * @param {number | null | undefined} cents
 * @param {string} [currency]
 * @returns {string}
 */
function formatBillingMoney(cents, currency = 'USD') {
  if (cents === null || cents === undefined || !Number.isFinite(Number(cents))) return '-';
  const numeric = Number(cents);
  const sign = numeric < 0 ? '-' : '';
  const formatted = (Math.abs(numeric) / 100).toFixed(2);
  const code = String(currency || 'USD').toUpperCase();
  if (code === 'CNY') return `${sign}¥${formatted}`;
  if (code === 'USD') return `${sign}$${formatted}`;
  return `${sign}${formatted} ${code}`;
}

/** @param {{ ledger: Array<Record<string, any>>, currency: string, t: Function }} props */
function BillingLedgerList({ ledger, currency, t }) {
  if (!Array.isArray(ledger) || ledger.length === 0) {
    return h('div', { className: 'dshc-caption', 'data-cloud-billing': 'ledger-empty' }, t('account.billingLedgerEmpty'));
  }
  return h(
    'div',
    { className: 'dshc-list', 'data-cloud-billing': 'ledger' },
    ledger.slice(0, 10).map((entry, idx) => {
      const id = String(entry?.id || idx);
      const desc = entry?.description || entry?.kind || id;
      return h(
        'div',
        { key: id, className: 'dshc-listItem', 'data-cloud-ledger-item': id },
        h(
          'div',
          { className: 'dshc-col' },
          h('span', null, desc),
          h('span', { className: 'dshc-caption dshc-mono' }, entry?.kind || 'usage'),
        ),
        h('span', { className: 'dshc-mono' }, formatBillingMoney(entry?.amountCents, currency)),
      );
    }),
  );
}

/** @param {{ state: Record<string, any>, cloudStore: any, t: Function }} props */
function BillingSummaryCard({ state, cloudStore, t }) {
  const [localBilling, setLocalBilling] = React.useState(/** @type {Record<string, any> | null} */ (null));
  const [loading, setLoading] = React.useState(false);

  const loadBilling = async () => {
    setLoading(true);
    try {
      if (typeof cloudStore?.getBillingSummary === 'function') {
        const res = await cloudStore.getBillingSummary();
        if (res?.summary) setLocalBilling(res.summary);
        return;
      }
      const raw = await globalThis?.window?.shell?.cloud?.getBillingSummary?.();
      const normalized = normalizeBillingSummary(raw);
      if (normalized) setLocalBilling(normalized);
    } catch {
      setLocalBilling(null);
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => {
    if (!state.signedIn || state.billingSummary?.loaded) return;
    void loadBilling();
  }, [state.signedIn, state.activeSpaceId]);

  const rawSummary = state.billingSummary || localBilling;
  const summary = rawSummary && rawSummary.loaded ? rawSummary : normalizeBillingSummary(rawSummary);
  const currency = summary?.currency || 'USD';
  const quotaText = !summary
    ? '-'
    : `${formatBillingMoney(summary.usedThisPeriodCents, currency)} / ${summary.quotaLimitCents === null ? t('account.billingQuotaUnlimited') : formatBillingMoney(summary.quotaLimitCents, currency)}`;

  return h(
    'div',
    { className: 'dshc-card', 'data-cloud-section': 'billing' },
    h(
      'div',
      { className: 'dshc-rowBetween' },
      h(
        'div',
        { className: 'dshc-cardTitle' },
        h('span', null, t('account.billingTitle')),
        summary?.status ? h(Tag, { tone: 'outline' }, summary.status) : null,
      ),
      h(
        Button,
        {
          variant: 'ghost',
          size: 'sm',
          'data-cloud-action': 'refresh-billing',
          loading,
          disabled: state.busy || loading,
          onClick: () => void loadBilling(),
        },
        t('account.billingRefresh'),
      ),
    ),
    !summary
      ? h('div', { className: 'dshc-caption', 'data-cloud-billing': 'unavailable' }, t('account.billingUnavailable'))
      : h(
        'div',
        { className: 'dshc-col' },
        h(
          'div',
          { className: 'dshc-statGrid' },
          h(
            'div',
            { className: 'dshc-statBox', 'data-cloud-billing': 'balance' },
            h('span', { className: 'dshc-caption' }, t('account.billingBalance')),
            h('strong', { className: 'dshc-mono' }, formatBillingMoney(summary.balanceCents, currency)),
          ),
          h(
            'div',
            { className: 'dshc-statBox', 'data-cloud-billing': 'usage' },
            h('span', { className: 'dshc-caption' }, t('account.billingUsage')),
            h('strong', { className: 'dshc-mono' }, quotaText),
          ),
        ),
        h('div', { className: 'dshc-caption' }, t('account.billingLedgerTitle')),
        h(BillingLedgerList, { ledger: summary.ledger, currency, t }),
      ),
  );
}

/**
 * Create the `settings.section` ('account', order -10) component bound to `cloudStore`.
 * @param {{ cloudStore: any, useCloudState: () => Record<string, any> }} deps
 */
export function createCloudAccountSection({ cloudStore, useCloudState }) {
  /** @param {{ close?: () => void, indexOnly?: boolean, t: Function }} props */
  return function CloudAccountSection({ indexOnly, t }) {
    const state = useCloudState();
    if (indexOnly) {
      return h(
        'div',
        null,
        h('h2', null, t('account.title')),
        h('p', null, t('account.summary')),
        h('span', null, t('launcher.officialCloud')),
        h('span', null, t('launcher.selfHosted')),
        h('span', null, t('account.billingTitle')),
        h('span', null, t('account.trustTitle')),
        h('span', null, t('account.grantsTitle')),
      );
    }

    return h(
      'div',
      { className: 'dshc-page', 'data-cloud-account-section': 'true' },
      h('h2', { className: 'dshc-pageTitle' }, t('account.title')),
      h('div', { className: 'dshc-caption' }, t('account.summary')),
      state.error ? h('div', { role: 'alert', className: 'dshc-error' }, state.error) : null,
      !cloudStore.isAvailable()
        ? h('div', { className: 'dshc-card' }, h('div', { className: 'dshc-caption' }, t('account.desktopRequired')))
        : (!state.signedIn
          ? h(CloudAccountSignedOut, { state, cloudStore, t })
          : h(
            'div',
            { className: 'dshc-col' },
            h(IdentityCard, { state, cloudStore, t }),
            h(BillingSummaryCard, { state, cloudStore, t }),
            h(SpacesCard, { state, t }),
            h(DevicesCard, { state, cloudStore, t }),
            h(TrustAndGrantsCard, { state, cloudStore, t }),
          )),
    );
  };
}
