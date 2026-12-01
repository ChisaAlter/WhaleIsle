/**
 * Permanent `settings.section('account')` UI (`order: -10`):
 * - Signed out: delegates to `CloudAccountSignedOut` (Official vs Self-Hosted + PKCE / password).
 * - Signed in: identity, Space list, paired devices + Capy 6-state controls (`foreign` replace/cancel,
 *   device revoke), `.seal` trust policy switcher, and 30-day `standing-grant` manager.
 */

import * as React from 'react';
import { Button, Input, SettingsSelect, StateDot, Tag } from '@deepseek-ai/dsh-client-ui-primitives';
import { CloudAccountSignedOut } from './CloudAccountSignedOut.js';
import { TRUST_MODES } from './cloud-store.js';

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
  const label = user.displayName || user.username || user.email || user.userId || '-';
  const serverLabel = state.serverMode === 'self-hosted'
    ? t('launcher.selfHosted')
    : t('launcher.officialCloud');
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
      h('span', null, t('account.activeTasks', { count: Number(state.activeTunnelTasks || 0) })),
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

  return h(
    'div',
    { className: state.deviceState === 'foreign' ? 'dshc-card dshc-cardWarn' : 'dshc-card', 'data-cloud-section': 'devices' },
    h(
      'div',
      { className: 'dshc-rowBetween' },
      h(
        'div',
        { className: 'dshc-cardTitle' },
        h('span', null, t('account.devicesTitle')),
        h(Tag, { tone: 'outline' }, formatDeviceState(t, state.deviceState)),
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
    state.deviceState === 'foreign'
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
                onClick: () => void cloudStore.revokeDevice({ deviceId, reason: 'user-revoked' }),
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
  const [scope, setScope] = React.useState('workspace');
  const [targetPath, setTargetPath] = React.useState('');
  const [label, setLabel] = React.useState('');
  const [ttlDays, setTtlDays] = React.useState('30');
  const grants = Array.isArray(state.standingGrants) ? state.standingGrants : [];

  const handleGrant = () => {
    const parsed = Number.parseInt(ttlDays, 10);
    const clampedDays = Number.isFinite(parsed) ? Math.min(30, Math.max(1, parsed)) : 30;
    const trimmed = targetPath.trim();
    if (!trimmed) return;
    void cloudStore.grantStanding({
      scope,
      ...(scope === 'workspace' ? { workspacePath: trimmed } : { logicalRepoKey: trimmed }),
      ttlDays: clampedDays,
      ...(label.trim() ? { label: label.trim() } : {}),
    });
    setTargetPath('');
    setLabel('');
  };

  return h(
    'div',
    { className: 'dshc-card', 'data-cloud-section': 'trust-grants' },
    h('div', { className: 'dshc-cardTitle' }, t('account.trustTitle')),
    h('div', { className: 'dshc-caption' }, t('account.trustDesc')),
    h(
      'div',
      { className: 'dshc-row', role: 'group', 'aria-label': t('account.trustTitle') },
      TRUST_MODES.map((mode) => h(
        Button,
        {
          key: mode,
          variant: state.trustMode === mode ? 'primary' : 'ghost',
          size: 'sm',
          'aria-pressed': state.trustMode === mode,
          disabled: state.busy,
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
          const desc = grant?.label || grant?.workspacePath || grant?.logicalRepoKey || grantId;
          return h(
            'div',
            { key: grantId, className: 'dshc-listItem' },
            h(
              'div',
              { className: 'dshc-col' },
              h('span', null, desc),
              h('span', { className: 'dshc-caption dshc-mono' }, `${grant?.scope || 'workspace'} · ${grantId}`),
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
          { id: 'workspace', label: t('account.grantScopeWorkspace') },
          { id: 'repo', label: t('account.grantScopeRepo') },
        ],
        onChange: (next) => setScope(next),
        'aria-label': t('account.grantScope'),
      }),
      h(Input, {
        className: 'dshc-grow',
        value: targetPath,
        onChange: (e) => setTargetPath(e?.target ? e.target.value : String(e || '')),
        placeholder: t('account.grantPathPlaceholder'),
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
          disabled: state.busy || !targetPath.trim(),
          onClick: handleGrant,
        },
        t('account.grantAdd'),
      ),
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
            h(SpacesCard, { state, t }),
            h(DevicesCard, { state, cloudStore, t }),
            h(TrustAndGrantsCard, { state, cloudStore, t }),
          )),
    );
  };
}
