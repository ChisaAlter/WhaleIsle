/**
 * Dual-account `settings.section('account', order: -10)` panel:
 * 1. Wisle Account card (sign in / register / self-hosted connection test, identity, workspaces,
 *    paired devices, and collapsed `DisclosureRow` for usage & local execution security).
 * 2. DeepSeek Account card (bridged from `deepseekStore` via `accountUi` + `remote.account`).
 * 3. Non-layout-shifting `Toast` feedback for errors and status confirmations.
 */

import * as React from 'react';
import * as Primitives from '@deepseek-ai/dsh-client-ui-primitives';
import {
  Button,
  IconSettingsOutlineRegular,
  IconUserOutlineMedium,
  Input,
  SettingsSelect,
  StateDot,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives';
import { CloudServerModal } from './CloudAccountSignedOut.js';
import { CloudLinkedServersPanel } from './CloudLinkedServersPanel.js';
import { SafeToast } from './SafeToast.js';
import { TRUST_MODES, deviceStateNameOf, normalizeBillingSummary } from './cloud-store.js';

const h = React.createElement;
const isComponentType = (comp) => typeof comp === 'function' || (typeof comp === 'object' && comp !== null && '$$typeof' in comp);
const FALLBACK_DEEPSEEK_STATE = Object.freeze({
  available: false,
  signedIn: false,
  signingIn: false,
  failed: false,
  phase: null,
  attemptId: null,
  authorizeUrl: null,
  links: { usageUrl: '', topUpUrl: '' },
  profile: null,
  balance: null,
  avatar: null,
  busy: false,
  error: '',
});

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

/** @param {Function} t @param {string} stateName */
function formatDeviceState(t, stateName) {
  const key = DEVICE_STATE_KEYS.includes(stateName) ? stateName : 'unpaired';
  return t(`account.deviceState.${key}`);
}

/**
 * Render `DisclosureRow` when provided by ui-primitives, with clean button fallback in minimal unit mocks.
 * @param {{ icon: any, title: string, open: boolean, onToggle: () => void, children?: any }} props
 */
function SafeDisclosureRow({ icon, title, open, onToggle, children }) {
  const DisclosureRow = Primitives.DisclosureRow;
  if (isComponentType(DisclosureRow)) {
    return h(
      'div',
      { 'data-cloud-advanced-toggle': open ? 'open' : 'closed' },
      h(
        DisclosureRow,
        {
          icon,
          title,
          open,
          expandable: true,
          expandOnRowClick: true,
          onToggle,
        },
        children,
      ),
    );
  }
  return h(
    'div',
    { className: 'dshc-col' },
    h(
      Button,
      {
        type: 'button',
        variant: 'ghost',
        size: 'sm',
        'data-cloud-advanced-toggle': open ? 'open' : 'closed',
        'aria-expanded': open,
        onClick: onToggle,
      },
      title,
    ),
    open ? children : null,
  );
}

/** Render compact circular 36px card avatar with clean image fallback. */
function CardAvatar({ brand = false, avatarUrl = '', fallbackGlyph = '', fallbackIcon = null, onError }) {
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    setFailed(false);
  }, [avatarUrl]);
  const className = brand ? 'dshc-cardAvatar dshc-cardAvatarBrand' : 'dshc-cardAvatar';
  if (avatarUrl && !failed) {
    return h(
      'span',
      { className, 'aria-hidden': 'true' },
      h('img', {
        className: 'dshc-avatarImg',
        src: avatarUrl,
        alt: '',
        referrerPolicy: 'no-referrer',
        onError: () => {
          setFailed(true);
          onError?.();
        },
      }),
    );
  }
  if (fallbackIcon && !fallbackGlyph) {
    return h('span', { className, 'aria-hidden': 'true' }, fallbackIcon);
  }
  return h('span', { className, 'aria-hidden': 'true' }, fallbackGlyph || fallbackIcon);
}

/** @param {{ state: Record<string, any>, t: Function }} props */
function SpacesPanel({ state, t }) {
  const spaces = Array.isArray(state.spaces) ? state.spaces : [];
  if (spaces.length === 0) return null;
  return h(
    'div',
    { className: 'dshc-col', 'data-cloud-section': 'spaces' },
    h('div', { className: 'dshc-fieldLabel' }, t('account.spacesTitle')),
    h(
      'div',
      { className: 'dshc-list' },
      spaces.map((sp, index) => {
        const id = typeof sp === 'string' ? sp : (sp?.spaceId || sp?.id || String(index));
        const title = (typeof sp === 'object' && sp?.name) ? sp.name : id;
        const active = id === state.activeSpaceId;
        const machineSize = typeof sp === 'object' && sp?.sandboxMachineSize === 'm_2c4g'
          ? t('account.subMachineM2c4g')
          : t('account.subMachineS1c2g');
        return h(
          'div',
          { key: id, className: 'dshc-listItem' },
          h('span', null, title),
          h(
            'div',
            { className: 'dshc-row' },
            h('span', { 'data-cloud-space-machine': id }, h(Tag, { tone: 'outline' }, machineSize)),
            active ? h(Tag, { tone: 'outline' }, t('account.spaceActive')) : null,
          ),
        );
      }),
    ),
  );
}

/** @param {{ state: Record<string, any>, cloudStore: any, t: Function }} props */
function DevicesPanel({ state, cloudStore, t }) {
  const devices = Array.isArray(state.devices) ? state.devices : [];
  const spaceId = state.activeSpaceId || '';
  const currentDevState = deviceStateNameOf(state);
  const deviceReason = state.deviceState?.reason || '';

  return h(
    'div',
    { className: 'dshc-col', 'data-cloud-section': 'devices' },
    h(
      'div',
      { className: 'dshc-rowBetween' },
      h(
        'div',
        { className: 'dshc-row' },
        h('span', { className: 'dshc-fieldLabel' }, t('account.devicesTitle')),
        h(Tag, { tone: 'outline' }, formatDeviceState(t, currentDevState)),
      ),
      h(
        Button,
        {
          type: 'button',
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
        { className: 'dshc-listItem', 'data-foreign-device-banner': 'true' },
        h(
          'div',
          { className: 'dshc-col dshc-grow' },
          h('strong', null, t('account.foreignTitle')),
          h('div', { className: 'dshc-caption' }, t('account.foreignDesc')),
        ),
        h(
          'div',
          { className: 'dshc-row' },
          h(
            Button,
            {
              type: 'button',
              variant: 'primary',
              size: 'sm',
              className: 'dshc-btnPrimary',
              disabled: state.busy,
              onClick: () => void cloudStore.confirmForeignDevice({ spaceId, action: 'replace' }),
            },
            t('account.foreignReplace'),
          ),
          h(
            Button,
            {
              type: 'button',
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
                type: 'button',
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
function TrustAndGrantsPanel({ state, cloudStore, t }) {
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
    { className: 'dshc-col', 'data-cloud-section': 'trust-grants' },
    h(
      'div',
      { className: 'dshc-rowBetween' },
      h('span', { className: 'dshc-fieldLabel' }, t('account.trustTitle')),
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
          type: 'button',
          variant: effectiveTrustMode === mode ? 'primary' : 'ghost',
          size: 'sm',
          'aria-pressed': effectiveTrustMode === mode,
          disabled: state.busy || (downgradeLocked && mode !== 'enforce'),
          onClick: () => void cloudStore.setTrustMode({ mode }),
        },
        t(`account.trust.${mode}`),
      )),
    ),
    h('div', { className: 'dshc-fieldLabel', style: { marginTop: 4 } }, t('account.grantsTitle')),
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
                type: 'button',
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
      { className: 'dshc-grantForm' },
      h(
        'div',
        { className: 'dshc-grantRow1' },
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
          value: workspacePath,
          onChange: (e) => setWorkspacePath(e?.target ? e.target.value : String(e || '')),
          placeholder: t('account.grantPathPlaceholder'),
        }),
        h(Input, {
          value: ttlDays,
          onChange: (e) => setTtlDays(e?.target ? e.target.value : String(e || '')),
          placeholder: t('account.grantTtlPlaceholder'),
        }),
      ),
      h(
        'div',
        { className: 'dshc-grantRow2' },
        h(Input, {
          value: logicalRepoKey,
          onChange: (e) => setLogicalRepoKey(e?.target ? e.target.value : String(e || '')),
          placeholder: t('account.grantRepoPlaceholder'),
        }),
        h(Input, {
          value: label,
          onChange: (e) => setLabel(e?.target ? e.target.value : String(e || '')),
          placeholder: t('account.grantLabelPlaceholder'),
        }),
        h(
          Button,
          {
            type: 'button',
            variant: 'outline',
            size: 'sm',
            disabled: state.busy || grantsLocked || (!workspacePath.trim() && !logicalRepoKey.trim()),
            onClick: handleGrant,
          },
          t('account.grantAdd'),
        ),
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

/**
 * Format compute minutes into equivalent hours for `1C/2G` (1x) or `2C/4G` (2x).
 * @param {number | null | undefined} minutes
 * @param {number} multiplier
 * @returns {string}
 */
function formatComputeHours(minutes, multiplier) {
  const numeric = Number(minutes);
  if (!Number.isFinite(numeric) || numeric <= 0) return '0';
  const hours = numeric / (60 * multiplier);
  const rounded = Math.round(hours * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * Format millisecond timestamp as `YYYY-MM-DD`, or empty string when absent.
 * @param {number | null | undefined} ms
 * @returns {string}
 */
function formatExpiryDate(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(Number(ms)) || Number(ms) <= 0) return '';
  return new Date(Number(ms)).toISOString().slice(0, 10);
}

/**
 * Determine why the active Space sandbox machine spec selector should be disabled, if any.
 * @param {Record<string, any>} sub
 * @param {Record<string, any> | null} activeSpace
 * @param {string} activeSpaceId
 * @param {Function} t
 * @returns {string}
 */
function resolveMachineDisabledReason(sub, activeSpace, activeSpaceId, t) {
  if (!activeSpaceId) return t('account.subMachineDisabledNoSpace');
  const role = typeof activeSpace?.role === 'string' ? activeSpace.role.trim().toLowerCase() : '';
  if (typeof activeSpace?.sandboxConfigAllowed === 'boolean') {
    if (activeSpace.sandboxConfigAllowed) return '';
    return role && role !== 'owner' && role !== 'admin'
      ? t('account.subMachineDisabledRole')
      : t('account.subMachineDisabledFree');
  }
  const noAllowedSizes = Array.isArray(sub.allowedMachineSizes) && sub.allowedMachineSizes.length === 0;
  if (sub.enforcementEnabled && (sub.planId === 'free' || !sub.allowCloudSandbox || noAllowedSizes)) {
    return t('account.subMachineDisabledFree');
  }
  if (role && role !== 'owner' && role !== 'admin') {
    return t('account.subMachineDisabledRole');
  }
  return '';
}

const SANDBOX_MACHINE_OPTIONS = Object.freeze([
  Object.freeze({ id: 's_1c2g', labelKey: 'account.subMachineS1c2g' }),
  Object.freeze({ id: 'm_2c4g', labelKey: 'account.subMachineM2c4g' }),
]);

const WALLET_STATUS_META = Object.freeze({
  active: Object.freeze({ key: 'account.walletStatusActive', tone: 'outline' }),
  frozen: Object.freeze({ key: 'account.walletStatusFrozen', tone: 'danger' }),
  exhausted: Object.freeze({ key: 'account.walletStatusExhausted', tone: 'warning' }),
  suspended: Object.freeze({ key: 'account.walletStatusSuspended', tone: 'danger' }),
});

/**
 * Format wallet account status independently from subscription status.
 * @param {unknown} rawStatus
 * @param {Function} t
 * @returns {{ label: string, tone: string } | null}
 */
function formatWalletStatusMeta(rawStatus, t) {
  const status = typeof rawStatus === 'string' ? rawStatus.trim().toLowerCase() : '';
  if (!status) return null;
  const known = WALLET_STATUS_META[status];
  if (known) return { label: t(known.key), tone: known.tone };
  return { label: String(rawStatus).trim(), tone: 'outline' };
}

/** @param {{ state: Record<string, any>, cloudStore: any, t: Function }} props */
function BillingSummaryPanel({ state, cloudStore, t }) {
  const [localBillingState, setLocalBillingState] = React.useState(/** @type {{ key: string, summary: Record<string, any> } | null} */ (null));
  const [loading, setLoading] = React.useState(false);
  const [redeemCode, setRedeemCode] = React.useState('');
  const [redeeming, setRedeeming] = React.useState(false);
  const [redeemFeedbackState, setRedeemFeedbackState] = React.useState(/** @type {{ key: string, seq: number, tone: 'ok' | 'error', text: string } | null} */ (null));
  const [updatingMachine, setUpdatingMachine] = React.useState(false);
  const [machineFeedbackState, setMachineFeedbackState] = React.useState(/** @type {{ key: string, seq: number, tone: 'ok' | 'error', text: string } | null} */ (null));

  const spacesList = Array.isArray(state.spaces) ? state.spaces : [];
  const activeSpace = spacesList.find((sp) => (sp?.spaceId || sp?.id) === state.activeSpaceId) || spacesList[0] || null;
  const activeSpaceId = String(state.activeSpaceId || activeSpace?.spaceId || activeSpace?.id || '');
  const currentUserId = String(state.user?.id || state.user?.userId || '').trim();
  const contextKey = `${Boolean(state.signedIn)}|${state.serverOrigin || ''}|${currentUserId}|${activeSpaceId}`;
  const contextKeyRef = React.useRef(contextKey);
  const billingReqRef = React.useRef(0);
  const redeemReqRef = React.useRef(0);
  const machineReqRef = React.useRef(0);
  const feedbackSeqRef = React.useRef(0);
  contextKeyRef.current = contextKey;

  const localBilling = localBillingState && localBillingState.key === contextKey ? localBillingState.summary : null;
  const redeemFeedback = redeemFeedbackState && redeemFeedbackState.key === contextKey ? redeemFeedbackState : null;
  const machineFeedback = machineFeedbackState && machineFeedbackState.key === contextKey ? machineFeedbackState : null;

  const loadBilling = async () => {
    const reqId = ++billingReqRef.current;
    const capturedKey = contextKeyRef.current;
    const queryOpts = activeSpaceId ? { spaceId: activeSpaceId } : undefined;
    setLoading(true);
    try {
      if (typeof cloudStore?.getBillingSummary === 'function') {
        const res = await cloudStore.getBillingSummary(queryOpts);
        if (reqId !== billingReqRef.current || contextKeyRef.current !== capturedKey) return;
        if (res?.summary) setLocalBillingState({ key: capturedKey, summary: res.summary });
        return;
      }
      const raw = await globalThis?.window?.shell?.cloud?.getBillingSummary?.(queryOpts);
      if (reqId !== billingReqRef.current || contextKeyRef.current !== capturedKey) return;
      const normalized = normalizeBillingSummary(raw);
      if (normalized) setLocalBillingState({ key: capturedKey, summary: normalized });
    } catch {
      if (reqId === billingReqRef.current && contextKeyRef.current === capturedKey) {
        setLocalBillingState(null);
      }
    } finally {
      if (reqId === billingReqRef.current && contextKeyRef.current === capturedKey) setLoading(false);
    }
  };

  React.useEffect(() => {
    billingReqRef.current += 1;
    redeemReqRef.current += 1;
    machineReqRef.current += 1;
    setLocalBillingState(null);
    setRedeemFeedbackState(null);
    setMachineFeedbackState(null);
    setLoading(false);
    setRedeeming(false);
    setUpdatingMachine(false);
  }, [contextKey]);

  React.useEffect(() => {
    if (!state.signedIn || state.billingSummary?.loaded) return;
    void loadBilling();
  }, [state.signedIn, contextKey]);

  const rawSummary = state.billingSummary || localBilling;
  const summary = rawSummary && rawSummary.loaded ? rawSummary : normalizeBillingSummary(rawSummary);
  const currency = summary?.currency || 'USD';
  const quotaText = !summary
    ? '-'
    : `${formatBillingMoney(summary.usedThisPeriodCents, currency)} / ${summary.quotaLimitCents === null ? t('account.billingQuotaUnlimited') : formatBillingMoney(summary.quotaLimitCents, currency)}`;
  const sub = summary?.subscription || null;
  const activeSpaceName = String(activeSpace?.name || activeSpaceId || t('account.subMachineDefaultSpace'));
  const spaceOwnerId = typeof activeSpace?.ownerUserId === 'string' ? activeSpace.ownerUserId.trim() : '';
  const isOwnedActiveSpace = Boolean(
    activeSpaceId && spaceOwnerId && currentUserId && spaceOwnerId === currentUserId,
  );
  const isNonOwnerSpace = Boolean(activeSpace && !isOwnedActiveSpace);
  const redeemSpaceId = isOwnedActiveSpace ? activeSpaceId : undefined;
  const currentMachineSize = activeSpace?.sandboxMachineSize === 'm_2c4g'
    ? 'm_2c4g'
    : (activeSpace?.sandboxMachineSize === 's_1c2g' ? 's_1c2g' : (sub?.defaultMachineSize || 's_1c2g'));
  const machineDisabledReason = sub ? resolveMachineDisabledReason(sub, activeSpace, activeSpaceId, t) : '';
  const expiryDate = sub ? formatExpiryDate(sub.currentPeriodEndMs) : '';
  const computeProgressPct = sub && sub.includedComputeMinutes > 0
    ? Math.min(100, Math.max(0, Math.round((sub.remainingComputeMinutes / sub.includedComputeMinutes) * 100)))
    : 0;
  const subStatusLabel = sub
    ? (sub.status === 'expired'
      ? t('account.subStatusExpired')
      : (sub.status === 'active' ? t('account.subStatusActive') : sub.status))
    : '';
  const subStatusTone = sub?.status === 'expired' ? 'warning' : 'outline';
  const walletStatus = formatWalletStatusMeta(summary?.status, t);

  const handleRedeem = async () => {
    const trimmed = redeemCode.trim().toUpperCase();
    if (!trimmed || redeeming || state.busy) return;
    const reqId = ++redeemReqRef.current;
    const capturedKey = contextKeyRef.current;
    setRedeeming(true);
    setRedeemFeedbackState(null);
    try {
      const payload = { code: trimmed, ...(redeemSpaceId ? { spaceId: redeemSpaceId } : {}) };
      const res = typeof cloudStore?.redeemSubscriptionCode === 'function'
        ? await cloudStore.redeemSubscriptionCode(payload)
        : await globalThis?.window?.shell?.cloud?.redeemSubscriptionCode?.(payload);
      if (reqId !== redeemReqRef.current || contextKeyRef.current !== capturedKey || res?.stale) return;
      if (res && res.ok === false) {
        setRedeemFeedbackState({ key: capturedKey, seq: ++feedbackSeqRef.current, tone: 'error', text: res.error || t('account.subRedeemError') });
        return;
      }
      setRedeemCode('');
      const planLabel = res?.result?.subscription?.planName || res?.subscription?.planName || '';
      setRedeemFeedbackState({
        key: capturedKey,
        seq: ++feedbackSeqRef.current,
        tone: 'ok',
        text: planLabel ? t('account.subRedeemSuccessPlan', { plan: planLabel }) : t('account.subRedeemSuccess'),
      });
    } catch (err) {
      if (reqId === redeemReqRef.current && contextKeyRef.current === capturedKey) {
        setRedeemFeedbackState({
          key: capturedKey,
          seq: ++feedbackSeqRef.current,
          tone: 'error',
          text: err instanceof Error ? err.message : t('account.subRedeemError'),
        });
      }
    } finally {
      if (reqId === redeemReqRef.current && contextKeyRef.current === capturedKey) setRedeeming(false);
    }
  };

  const handleMachineSizeChange = async (machineSize) => {
    if (!activeSpaceId || machineDisabledReason || updatingMachine || state.busy) return;
    if (machineSize === currentMachineSize) return;
    const reqId = ++machineReqRef.current;
    const capturedKey = contextKeyRef.current;
    setUpdatingMachine(true);
    setMachineFeedbackState(null);
    try {
      const payload = { spaceId: activeSpaceId, machineSize };
      const res = typeof cloudStore?.setSpaceSandboxConfig === 'function'
        ? await cloudStore.setSpaceSandboxConfig(payload)
        : await globalThis?.window?.shell?.cloud?.setSpaceSandboxConfig?.(payload);
      if (reqId !== machineReqRef.current || contextKeyRef.current !== capturedKey || res?.stale) return;
      if (res && res.ok === false) {
        setMachineFeedbackState({ key: capturedKey, seq: ++feedbackSeqRef.current, tone: 'error', text: res.error || t('account.subMachineError') });
        return;
      }
      const sizeLabel = machineSize === 'm_2c4g' ? t('account.subMachineM2c4g') : t('account.subMachineS1c2g');
      setMachineFeedbackState({ key: capturedKey, seq: ++feedbackSeqRef.current, tone: 'ok', text: t('account.subMachineSaved', { size: sizeLabel }) });
    } catch (err) {
      if (reqId === machineReqRef.current && contextKeyRef.current === capturedKey) {
        setMachineFeedbackState({
          key: capturedKey,
          seq: ++feedbackSeqRef.current,
          tone: 'error',
          text: err instanceof Error ? err.message : t('account.subMachineError'),
        });
      }
    } finally {
      if (reqId === machineReqRef.current && contextKeyRef.current === capturedKey) setUpdatingMachine(false);
    }
  };

  return h(
    'div',
    { className: 'dshc-col', 'data-cloud-section': 'billing' },
    h(
      'div',
      { className: 'dshc-rowBetween' },
      h(
        'div',
        { className: 'dshc-row' },
        h('span', { className: 'dshc-fieldLabel' }, t('account.billingTitle')),
        sub ? h('span', { 'data-cloud-subscription': 'plan-tag' }, h(Tag, { tone: 'outline' }, sub.planName)) : null,
        walletStatus
          ? h('span', { 'data-cloud-billing': 'wallet-status' }, h(Tag, { tone: walletStatus.tone }, walletStatus.label))
          : null,
      ),
      h(
        Button,
        {
          type: 'button',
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
        sub
          ? h(
            'div',
            { className: 'dshc-subBox', 'data-cloud-subscription': 'panel' },
            h(
              'div',
              { className: 'dshc-rowBetween' },
              h(
                'div',
                { className: 'dshc-row' },
                h('span', { className: 'dshc-fieldLabel' }, t('account.subPlanLabel')),
                h('span', { 'data-cloud-subscription': 'plan-name' }, h(Tag, { tone: 'outline' }, sub.planName)),
                h('span', { 'data-cloud-subscription': 'status' }, h(Tag, { tone: subStatusTone }, subStatusLabel)),
              ),
              expiryDate
                ? h('span', { className: 'dshc-caption', 'data-cloud-subscription': 'expiry' }, t('account.subExpiresAt', { date: expiryDate }))
                : null,
            ),
            sub.planId === 'free' && sub.enforcementEnabled
              ? h('div', { className: 'dshc-infoBanner', 'data-cloud-subscription': 'free-notice' }, t('account.subFreeNotice'))
              : null,
            h(
              'div',
              { className: 'dshc-statGrid' },
              h(
                'div',
                { className: 'dshc-statBox', 'data-cloud-subscription': 'compute' },
                h('span', { className: 'dshc-caption' }, t('account.subComputeMinutes')),
                h('strong', { className: 'dshc-mono' }, t('account.subComputeValue', {
                  remaining: sub.remainingComputeMinutes,
                  included: sub.includedComputeMinutes,
                })),
                h('div', { className: 'dshc-progressTrack' }, h('div', {
                  className: 'dshc-progressFill',
                  style: { width: `${computeProgressPct}%` },
                })),
                h('span', { className: 'dshc-caption' }, t('account.subHoursEquivalent', {
                  h1: formatComputeHours(sub.remainingComputeMinutes, 1),
                  h2: formatComputeHours(sub.remainingComputeMinutes, 2),
                })),
              ),
              h(
                'div',
                { className: 'dshc-statBox', 'data-cloud-subscription': 'concurrency' },
                h('span', { className: 'dshc-caption' }, t('account.subConcurrency')),
                h('strong', { className: 'dshc-mono' }, `${sub.activeSandboxes} / ${sub.maxConcurrentSandboxes}`),
              ),
            ),
            h(
              'div',
              { className: 'dshc-col', 'data-cloud-subscription': 'redeem' },
              h('span', { className: 'dshc-fieldLabel' }, t('account.subRedeemLabel')),
              h(
                'div',
                { className: 'dshc-row' },
                h(Input, {
                  className: 'dshc-grow',
                  value: redeemCode,
                  'data-cloud-input': 'redeem-code',
                  'aria-label': t('account.subRedeemLabel'),
                  placeholder: t('account.subRedeemPlaceholder'),
                  onChange: (e) => setRedeemCode(e?.target ? e.target.value : String(e || '')),
                }),
                h(
                  Button,
                  {
                    type: 'button',
                    variant: 'primary',
                    size: 'sm',
                    className: 'dshc-btnPrimary',
                    'data-cloud-action': 'redeem-code',
                    loading: redeeming,
                    disabled: Boolean(state.busy || redeeming || !redeemCode.trim()),
                    onClick: () => handleRedeem(),
                  },
                  t('account.subRedeemButton'),
                ),
              ),
              redeemFeedback
                ? h(SafeToast, {
                  key: `redeem:${redeemFeedback.seq}:${redeemFeedback.text}`,
                  text: redeemFeedback.text,
                  tone: redeemFeedback.tone === 'error' ? 'error' : 'success',
                  holdMs: redeemFeedback.tone === 'error' ? 5000 : 3500,
                  onDone: () => setRedeemFeedbackState((cur) => (cur && cur.seq === redeemFeedback.seq ? null : cur)),
                })
                : null,
              isNonOwnerSpace
                ? h('div', { className: 'dshc-caption', 'data-cloud-subscription': 'redeem-personal-hint' }, t('account.subRedeemPersonalHint'))
                : null,
            ),
            h(
              'div',
              { className: 'dshc-col', 'data-cloud-subscription': 'machine-size' },
              h('span', { className: 'dshc-fieldLabel' }, t('account.subMachineTitle', { space: activeSpaceName })),
              h(
                'div',
                { className: 'dshc-row', role: 'group', 'aria-label': t('account.subMachineTitle', { space: activeSpaceName }) },
                SANDBOX_MACHINE_OPTIONS.map((opt) => {
                  const disallowedByPlan = sub.enforcementEnabled
                    && Array.isArray(sub.allowedMachineSizes)
                    && sub.allowedMachineSizes.length > 0
                    && !sub.allowedMachineSizes.includes(opt.id);
                  const active = currentMachineSize === opt.id;
                  return h(
                    Button,
                    {
                      key: opt.id,
                      type: 'button',
                      variant: active ? 'primary' : 'outline',
                      size: 'sm',
                      'data-cloud-machine-size': opt.id,
                      'aria-pressed': active,
                      disabled: Boolean(state.busy || updatingMachine || machineDisabledReason || disallowedByPlan),
                      onClick: () => handleMachineSizeChange(opt.id),
                    },
                    t(opt.labelKey),
                  );
                }),
              ),
              machineDisabledReason
                ? h('div', { className: 'dshc-caption', 'data-cloud-machine-hint': 'disabled' }, machineDisabledReason)
                : null,
              machineFeedback
                ? h(SafeToast, {
                  key: `machine:${machineFeedback.seq}:${machineFeedback.text}`,
                  text: machineFeedback.text,
                  tone: machineFeedback.tone === 'error' ? 'error' : 'success',
                  holdMs: machineFeedback.tone === 'error' ? 5000 : 3500,
                  onDone: () => setMachineFeedbackState((cur) => (cur && cur.seq === machineFeedback.seq ? null : cur)),
                })
                : null,
            ),
          )
          : null,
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

/** Compact filled whale glyph matching `FishLogo` visual weight in both dark and light themes. */
function WisleBrandGlyph() {
  return h(
    'svg',
    {
      width: 18,
      height: 18,
      viewBox: '0 0 24 24',
      fill: 'currentColor',
      'aria-hidden': 'true',
    },
    h('path', {
      d: 'M3.2 14.3c0-4.4 3.6-7.6 8.3-7.6 3.7 0 6.5 2 7.5 5.1.8-.3 1.8-1 2.2-2.1.2-.5.8-.6 1.2-.3.5.4.7 1.3.4 2.4-.4 1.3-1.4 2.4-2.7 2.9-.7 1.7-2.4 2.8-4.7 2.8H7.1c-2.3 0-3.9-1.2-3.9-3.2Zm4.6-2.1a1.1 1.1 0 1 0 2.2 0 1.1 1.1 0 0 0-2.2 0Z',
    }),
    h('path', {
      d: 'M5.5 19.3c2-.9 3.6-.9 5.5 0 1.5.7 2.8.7 4.4 0 .6-.3 1.3 0 1.5.6.2.6 0 1.2-.6 1.5-2.1.9-4 .9-6 0-1.4-.6-2.6-.6-4.1 0-.6.3-1.2 0-1.5-.6-.2-.6 0-1.2.8-1.5Z',
      opacity: 0.72,
    }),
  );
}

/** @param {string} origin */
function formatOriginHost(origin) {
  if (!origin || typeof origin !== 'string') return '';
  try {
    return new URL(origin).host;
  } catch {
    return origin.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  }
}

/**
 * Render the unified Wisle Account card symmetrically with `DeepSeekAccountCard`.
 * @param {{ state: Record<string, any>, cloudStore: any, onOpenServerModal: () => void, t: Function }} props
 */
function WisleAccountCard({ state, cloudStore, onOpenServerModal, t }) {
  const [advancedOpen, setAdvancedOpen] = React.useState(false);
  const user = state.user || {};
  const displayName = user.displayName || user.username || user.email || user.id || user.userId || t('account.wisleTitle');
  const avatarUrl = typeof user.avatarUrl === 'string' && user.avatarUrl.trim() ? user.avatarUrl.trim() : '';
  const initialGlyph = String(displayName).trim().slice(0, 1).toUpperCase() || 'W';
  const taskCount = Array.isArray(state.activeTunnelTasks)
    ? state.activeTunnelTasks.length
    : Number(state.activeTunnelTasks || 0);
  const serverHost = formatOriginHost(state.serverOrigin || '');
  const isCustomSelfHosted = state.serverMode === 'self-hosted' && Boolean(serverHost);
  const subtitle = state.signedIn
    ? [user.email || '', serverHost || ''].filter(Boolean).join(' · ')
    : (state.signInPending
      ? t('account.wisleWaiting')
      : (isCustomSelfHosted
        ? t('account.wisleSummaryCustom', { host: serverHost })
        : t('account.wisleSummarySignedOut')));
  const currentDevState = deviceStateNameOf(state);
  const cardWarn = state.signedIn && (currentDevState === 'foreign' || Boolean(state.trustMode?.tamperDetected));
  const oauthDisabled = isCustomSelfHosted && state.serverInfo?.oauth?.enabled === false;
  const accountCenterUrl = state.serverOrigin ? (() => {
    try { return new URL('/account', state.serverOrigin).toString(); } catch { return ''; }
  })() : '';

  const handlePrimarySignIn = () => {
    if (!cloudStore.isAvailable()) return;
    if (state.serverMode === 'self-hosted' && (!state.serverOrigin || oauthDisabled)) {
      onOpenServerModal();
      return;
    }
    void cloudStore.signInOAuth();
  };

  return h(
    'div',
    { className: cardWarn ? 'dshc-card dshc-cardWarn' : 'dshc-card', 'data-cloud-section': 'wisle' },
    h(
      'div',
      { className: 'dshc-cardHead' },
      h(
        'div',
        { className: 'dshc-cardIdentity' },
        state.signedIn
          ? h(CardAvatar, {
            brand: true,
            avatarUrl,
            fallbackGlyph: initialGlyph,
          })
          : h(CardAvatar, {
            brand: false,
            fallbackIcon: h(WisleBrandGlyph),
          }),
        h(
          'div',
          { className: 'dshc-cardIdentityCopy' },
          h(
            'div',
            { className: 'dshc-cardTitle' },
            h('span', null, state.signedIn ? displayName : t('account.wisleTitle')),
            h(
              Tag,
              { tone: 'outline' },
              state.signedIn
                ? (state.tunnelConnected ? t('account.tunnelConnected') : t('account.wisleBadgeOnline'))
                : t('account.wisleBadgeOffline'),
            ),
            state.signedIn && state.billingSummary?.subscription?.planName
              ? h('span', { 'data-cloud-subscription': 'header-plan' }, h(Tag, { tone: 'outline' }, state.billingSummary.subscription.planName))
              : null,
          ),
          subtitle ? h('div', { className: 'dshc-cardSub' }, subtitle) : null,
        ),
      ),
      state.signedIn
        ? h(
          'div',
          { className: 'dshc-row' },
          accountCenterUrl
            ? h(
              Button,
              {
                type: 'button',
                variant: 'ghost',
                size: 'sm',
                'data-wisle-action': 'account-center',
                onClick: () => cloudStore.openExternalUrl?.(accountCenterUrl),
              },
              t('account.wisleAccountCenter'),
            )
            : null,
          h(
            Button,
            {
              type: 'button',
              variant: 'outline',
              size: 'sm',
              'data-wisle-action': 'signout',
              loading: state.busy,
              disabled: state.busy,
              onClick: () => void cloudStore.signOut(),
            },
            t('account.signOut'),
          ),
        )
        : (state.signInPending
          ? h(
            'div',
            { className: 'dshc-row', 'data-cloud-oauth-pending': 'true' },
            state.authorizeUrl
              ? h(
                Button,
                {
                  type: 'button',
                  variant: 'outline',
                  size: 'sm',
                  'data-wisle-action': 'open-auth',
                  onClick: () => cloudStore.openExternalUrl?.(state.authorizeUrl),
                },
                t('account.wisleOpenAuth'),
              )
              : null,
            h(
              Button,
              {
                type: 'button',
                variant: 'ghost',
                size: 'sm',
                'data-wisle-action': 'cancel',
                'data-cloud-action': 'cancel-oauth',
                disabled: Boolean(state.busy),
                onClick: () => void cloudStore.cancelSignIn?.(),
              },
              t('account.oauthCancel'),
            ),
          )
          : h(
            Button,
            {
              type: 'button',
              variant: 'primary',
              size: 'md',
              className: 'dshc-btnPrimary',
              'data-wisle-action': oauthDisabled ? 'open-server-modal' : 'signin',
              loading: Boolean(state.busy),
              disabled: !cloudStore.isAvailable() || Boolean(state.busy),
              onClick: handlePrimarySignIn,
            },
            oauthDisabled ? t('account.wislePasswordSignIn') : t('account.wisleSignIn'),
          )),
    ),
    !cloudStore.isAvailable()
      ? h('div', { className: 'dshc-caption' }, t('account.desktopRequired'))
      : (state.signedIn
        ? h(
          'div',
          { className: 'dshc-col', 'data-cloud-section': 'identity' },
          taskCount > 0
            ? h('div', { className: 'dshc-caption' }, t('account.activeTasks', { count: taskCount }))
            : null,
          currentDevState === 'foreign'
            ? h(
              'div',
              { className: 'dshc-listItem', 'data-foreign-device-banner': 'true' },
              h(
                'div',
                { className: 'dshc-col dshc-grow' },
                h('strong', null, t('account.foreignTitle')),
                h('div', { className: 'dshc-caption' }, t('account.foreignDesc')),
              ),
              h(
                'div',
                { className: 'dshc-row' },
                h(
                  Button,
                  {
                    type: 'button',
                    variant: 'primary',
                    size: 'sm',
                    className: 'dshc-btnPrimary',
                    disabled: state.busy,
                    onClick: () => void cloudStore.confirmForeignDevice({ spaceId: state.activeSpaceId || '', action: 'replace' }),
                  },
                  t('account.foreignReplace'),
                ),
                h(
                  Button,
                  {
                    type: 'button',
                    variant: 'ghost',
                    size: 'sm',
                    disabled: state.busy,
                    onClick: () => void cloudStore.confirmForeignDevice({ spaceId: state.activeSpaceId || '', action: 'cancel' }),
                  },
                  t('account.foreignCancel'),
                ),
              ),
            )
            : null,
          h('div', { className: 'dshc-divider' }),
          h(
            SafeDisclosureRow,
            {
              icon: h(IconSettingsOutlineRegular, { size: 16 }),
              title: t('account.advancedTitle'),
              open: advancedOpen,
              onToggle: () => setAdvancedOpen((prev) => !prev),
            },
            h(
              'div',
              { className: 'dshc-advancedBody' },
              h(CloudLinkedServersPanel, { state, cloudStore, t }),
              h('div', { className: 'dshc-divider' }),
              h(SpacesPanel, { state, t }),
              h(DevicesPanel, { state, cloudStore, t }),
              h('div', { className: 'dshc-divider' }),
              h(BillingSummaryPanel, { state, cloudStore, t }),
              h('div', { className: 'dshc-divider' }),
              h(TrustAndGrantsPanel, { state, cloudStore, t }),
            ),
          ),
        )
        : null),
  );
}

/**
 * Format decimal wallet strings matching native DeepSeek currency conventions.
 * @param {Array<{ currency: string, balance: string }> | undefined} wallets
 * @returns {string}
 */
function formatWalletList(wallets) {
  if (!Array.isArray(wallets) || wallets.length === 0) return '-';
  return wallets
    .map((w) => {
      const symbol = w?.currency === 'CNY' ? '¥' : '$';
      const val = Number.parseFloat(String(w?.balance ?? '0'));
      return Number.isFinite(val) ? `${symbol}${val.toFixed(2)}` : `${symbol}0.00`;
    })
    .join(' / ');
}

/**
 * Render the DeepSeek official account card inside the unified Account settings page.
 * @param {{ state: Record<string, any>, deepseekStore: any, t: Function }} props
 */
function DeepSeekAccountCard({ state, deepseekStore, t }) {
  const FishLogo = Primitives.FishLogo;
  const GlobeIcon = Primitives.IconGlobeOutlineRegular;
  const fallbackIcon = isComponentType(FishLogo)
    ? h(FishLogo, { size: 18 })
    : (isComponentType(GlobeIcon) ? h(GlobeIcon, { size: 18 }) : h(IconUserOutlineMedium, { size: 18 }));

  const profile = state.profile || null;
  const title = state.signedIn ? (profile?.name || profile?.contact || t('deepseek.title')) : t('deepseek.title');
  const subtitle = state.signedIn
    ? (state.signingIn
      ? t('deepseek.waiting')
      : (profile?.contact || t('deepseek.loading')))
    : (state.signingIn ? t('deepseek.waiting') : t('deepseek.summarySignedOut'));

  const avatarUrl = state.signedIn && state.avatar?.status === 'ready' ? state.avatar.url : '';
  const initialGlyph = state.signedIn && profile?.name ? String(profile.name).trim().slice(0, 1).toUpperCase() : '';

  const primaryWallets = Array.isArray(state.balance?.wallets) ? state.balance.wallets : [];
  const bonusWallets = (Array.isArray(state.balance?.bonusWallets) ? state.balance.bonusWallets : [])
    .filter((w) => Number.parseFloat(String(w?.balance ?? '0')) > 0);
  const openExternal = (event, kind, fallbackUrl) => {
    if (!fallbackUrl) return;
    if (typeof deepseekStore?.openPlatformUrl === 'function') {
      event?.preventDefault?.();
      deepseekStore.openPlatformUrl(kind);
    }
  };

  return h(
    'div',
    { className: 'dshc-card', 'data-cloud-section': 'deepseek' },
    h(
      'div',
      { className: 'dshc-cardHead' },
      h(
        'div',
        { className: 'dshc-cardIdentity' },
        h(CardAvatar, {
          brand: false,
          avatarUrl,
          fallbackGlyph: initialGlyph,
          fallbackIcon,
          onError: () => deepseekStore?.avatarFailed?.(),
        }),
        h(
          'div',
          { className: 'dshc-cardIdentityCopy' },
          h(
            'div',
            { className: 'dshc-cardTitle' },
            h('span', null, title),
            h(
              Tag,
              { tone: 'outline' },
              state.signedIn ? t('deepseek.signedIn') : t('deepseek.signedOut'),
            ),
          ),
          h('div', { className: 'dshc-cardSub' }, subtitle),
        ),
      ),
      state.signedIn
        ? h(
          Button,
          {
            type: 'button',
            variant: 'outline',
            size: 'sm',
            'data-deepseek-action': 'signout',
            loading: Boolean(state.busy),
            disabled: Boolean(state.busy),
            onClick: () => void deepseekStore?.signOut?.(),
          },
          t('deepseek.signOut'),
        )
        : (state.signingIn
          ? h(
            'div',
            { className: 'dshc-row' },
            state.authorizeUrl
              ? h(
                Button,
                {
                  type: 'button',
                  variant: 'outline',
                  size: 'sm',
                  'data-deepseek-action': 'open-auth',
                  onClick: () => deepseekStore?.openAuthorizeUrl?.(),
                },
                t('deepseek.openAuth'),
              )
              : null,
            h(
              Button,
              {
                type: 'button',
                variant: 'ghost',
                size: 'sm',
                'data-deepseek-action': 'cancel',
                disabled: Boolean(state.busy),
                onClick: () => void deepseekStore?.cancelSignIn?.(),
              },
              t('deepseek.cancel'),
            ),
          )
          : h(
            Button,
            {
              type: 'button',
              variant: 'primary',
              size: 'md',
              className: 'dshc-btnPrimary',
              'data-deepseek-action': 'signin',
              loading: Boolean(state.busy),
              disabled: !state.available || Boolean(state.busy),
              onClick: () => void deepseekStore?.signIn?.(),
            },
            t('deepseek.signIn'),
          )),
    ),
    state.signedIn
      ? h(
        'div',
        { className: 'dshc-col' },
        h('div', { className: 'dshc-divider' }),
        h(
          'div',
          { className: 'dshc-statGrid' },
          h(
            'div',
            { className: 'dshc-statBox', 'data-deepseek-balance': 'primary' },
            h('span', { className: 'dshc-caption' }, t('deepseek.balance')),
            h('span', { className: 'dshc-amount' }, state.balance ? formatWalletList(primaryWallets) : t('deepseek.loading')),
          ),
          bonusWallets.length > 0
            ? h(
              'div',
              { className: 'dshc-statBox', 'data-deepseek-balance': 'bonus' },
              h('span', { className: 'dshc-caption' }, t('deepseek.bonusBalance')),
              h('span', { className: 'dshc-amount' }, formatWalletList(bonusWallets)),
            )
            : null,
        ),
        (state.links?.usageUrl || state.links?.topUpUrl)
          ? h(
            'div',
            { className: 'dshc-row' },
            state.links.usageUrl
              ? h('a', {
                className: 'dshc-link',
                href: state.links.usageUrl,
                target: '_blank',
                rel: 'noreferrer',
                onClick: (e) => openExternal(e, 'usage', state.links.usageUrl),
              }, t('deepseek.usage'))
              : null,
            state.links.topUpUrl
              ? h('a', {
                className: 'dshc-link',
                href: state.links.topUpUrl,
                target: '_blank',
                rel: 'noreferrer',
                onClick: (e) => openExternal(e, 'top-up', state.links.topUpUrl),
              }, t('deepseek.topUp'))
              : null,
          )
          : null,
      )
      : null,
  );
}

/**
 * Create the `settings.section` ('account', order -10) component bound to Wisle + DeepSeek stores.
 * @param {{ cloudStore: any, useCloudState: () => Record<string, any>, deepseekStore?: any, useDeepSeekState?: () => Record<string, any> }} deps
 */
export function createCloudAccountSection({
  cloudStore,
  useCloudState,
  deepseekStore = null,
  useDeepSeekState = null,
}) {
  /** @param {{ close?: () => void, indexOnly?: boolean, t: Function }} props */
  return function CloudAccountSection({ indexOnly, t }) {
    const cloudState = useCloudState();
    const deepseekState = typeof useDeepSeekState === 'function' ? useDeepSeekState() : FALLBACK_DEEPSEEK_STATE;
    const [serverModalOpen, setServerModalOpen] = React.useState(false);

    if (indexOnly) {
      return h(
        'div',
        null,
        h('h2', null, t('account.title')),
        h('p', null, t('account.summary')),
        h('span', null, t('account.wisleTitle')),
        h('span', null, t('deepseek.title')),
        h('span', null, t('launcher.selfHosted')),
        h('span', null, t('account.linkedTitle')),
        h('span', null, t('account.billingTitle')),
        h('span', null, t('account.trustTitle')),
        h('span', null, t('account.grantsTitle')),
      );
    }

    const activeError = cloudState.error || deepseekState.error || '';
    const clearToast = () => {
      if (cloudState.error || cloudState.notice) cloudStore.clearFeedback?.();
      if (deepseekState.error) deepseekStore?.clearError?.();
    };
    const customHost = cloudState.serverMode === 'self-hosted' ? formatOriginHost(cloudState.serverOrigin || '') : '';

    const SettingsPage = Primitives.SettingsPage;
    const SettingsPageHeader = Primitives.SettingsPageHeader;

    const headerEl = isComponentType(SettingsPageHeader)
      ? h(SettingsPageHeader, { title: t('account.title'), description: t('account.summary') })
      : h(
        'div',
        { className: 'dshc-pageHeader' },
        h('h2', { className: 'dshc-pageTitle' }, t('account.title')),
        h('div', { className: 'dshc-pageSub' }, t('account.summary')),
      );

    const content = [
      headerEl,
      activeError
        ? h(SafeToast, {
          key: `err:${activeError}`,
          text: activeError,
          tone: 'error',
          holdMs: 5000,
          onDone: clearToast,
        })
        : null,
      !activeError && cloudState.notice
        ? h(SafeToast, {
          key: `notice:${cloudState.notice}`,
          text: cloudState.notice,
          tone: 'success',
          holdMs: 3500,
          onDone: clearToast,
        })
        : null,
      h(WisleAccountCard, {
        key: 'wisle-card',
        state: cloudState,
        cloudStore,
        onOpenServerModal: () => setServerModalOpen(true),
        t,
      }),
      h(DeepSeekAccountCard, { key: 'deepseek-card', state: deepseekState, deepseekStore, t }),
      h(
        'div',
        { key: 'server-footer', className: 'dshc-serverFooter' },
        h(
          'button',
          {
            type: 'button',
            className: 'dshc-serverLink',
            'data-cloud-action': 'open-server-modal',
            onClick: () => setServerModalOpen(true),
          },
          customHost ? t('account.serverCurrentCustom', { host: customHost }) : t('account.serverSwitchLink'),
        ),
      ),
      h(CloudServerModal, {
        key: 'server-modal',
        open: serverModalOpen,
        onClose: () => setServerModalOpen(false),
        state: cloudState,
        cloudStore,
        t,
      }),
    ];

    if (isComponentType(SettingsPage)) {
      return h(
        'div',
        { 'data-cloud-account-section': 'true' },
        h(SettingsPage, null, ...content),
      );
    }

    return h(
      'div',
      { className: 'dshc-page', 'data-cloud-account-section': 'true' },
      ...content,
    );
  };
}
