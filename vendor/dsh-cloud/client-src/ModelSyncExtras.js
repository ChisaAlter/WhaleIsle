/**
 * Model card cloud-sync & 3-tier routing extension registered into
 * `settings.models.provider-card.extras` (list slot).
 *
 * Contract guarantees:
 * - "同步到云端" is OFF by default.
 * - Disabling sync explicitly notifies the user that only cloud ciphertext is
 *   cleared and passes `revokeUpstream: false` so local & upstream tokens remain valid.
 * - Exposes the 3-tier routing policy ("个人连接 > Space 共享 > 服务端默认").
 */

import * as React from 'react';
import { SettingsSelect, Switch } from '@deepseek-ai/dsh-client-ui-primitives';
import { buildRoutingPolicy, routingPresetOf } from './cloud-store.js';

const h = React.createElement;

/**
 * Derive normalized provider identifier from `ProviderCardExtrasOwnerProps.provider`.
 * @param {any} provider
 * @returns {string}
 */
function providerKeyOf(provider) {
  if (!provider || typeof provider !== 'object') return '';
  return String(provider.provider || provider.id || '');
}

/**
 * Create `ModelSyncExtras` bound to `cloudStore`.
 * @param {{ cloudStore: any, useCloudState: () => Record<string, any> }} deps
 */
export function createModelSyncExtras({ cloudStore, useCloudState }) {
  /** @param {{ provider: any, configured?: boolean, keyConfigured?: boolean, t: Function }} props */
  return function ModelSyncExtras({ provider, t }) {
    const state = useCloudState();
    const providerId = providerKeyOf(provider);
    const [scope, setScope] = React.useState('personal');
    const [disabledHint, setDisabledHint] = React.useState(false);

    if (!cloudStore.isAvailable() || !state.signedIn || !providerId) {
      return null;
    }

    const creds = Array.isArray(state.syncedCredentials) ? state.syncedCredentials : [];
    const matching = creds.find(
      (item) => item && item.provider === providerId && (item.scope || 'personal') === scope,
    );
    const enabled = Boolean(matching?.enabled);
    const routingPreset = routingPresetOf(state.routingPolicy);

    const handleToggle = (nextEnabled) => {
      setDisabledHint(!nextEnabled);
      void cloudStore.setCredentialSync({
        provider: providerId,
        scope,
        enabled: Boolean(nextEnabled),
        revokeUpstream: false,
      });
    };

    const handlePolicyChange = (preset) => {
      void cloudStore.setModelRouting({
        ...(state.activeSpaceId ? { spaceId: state.activeSpaceId } : {}),
        policy: buildRoutingPolicy(preset),
      });
    };

    return h(
      'div',
      { className: 'dshc-extras', 'data-cloud-provider-extras': providerId },
      h(
        'div',
        { className: 'dshc-rowBetween' },
        h('span', { className: 'dshc-cardTitle' }, t('modelSync.title')),
        h(Switch, {
          checked: enabled,
          disabled: state.busy,
          label: t('modelSync.toggleLabel'),
          onChange: handleToggle,
        }),
      ),
      h(
        'div',
        { className: disabledHint ? 'dshc-ok' : 'dshc-caption', 'data-cloud-sync-notice': 'true' },
        disabledHint ? t('modelSync.offNotice') : t('modelSync.toggleDesc'),
      ),
      h(
        'div',
        { className: 'dshc-row' },
        h(SettingsSelect, {
          variant: 'inline',
          portal: true,
          value: scope,
          options: [
            { id: 'personal', label: t('modelSync.scopePersonal') },
            { id: 'space', label: t('modelSync.scopeSpace') },
          ],
          onChange: (next) => setScope(next),
          'aria-label': t('modelSync.scopeLabel'),
        }),
        h(SettingsSelect, {
          variant: 'inline',
          portal: true,
          value: routingPreset,
          options: [
            { id: 'personal-first', label: t('modelSync.policyPersonalFirst') },
            { id: 'space-first', label: t('modelSync.policySpaceFirst') },
            { id: 'server-only', label: t('modelSync.policyServerOnly') },
          ],
          onChange: handlePolicyChange,
          'aria-label': t('modelSync.routingLabel'),
        }),
      ),
    );
  };
}
