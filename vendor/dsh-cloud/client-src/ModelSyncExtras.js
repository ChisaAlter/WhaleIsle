/**
 * Model card cloud-sync & 3-tier routing extension registered into
 * `settings.models.provider-card.extras` (list slot).
 *
 * Contract guarantees:
 * - "同步到云端" is OFF by default.
 * - Enabling sync requires explicit user-submitted `secret` (`api_key` or `oauth`);
 *   never silently scans env vars or `~/.claude`/`~/.codex`.
 * - Disabling sync calls `setCredentialSync({ enabled: false, revokeUpstream: false })`
 *   and updates UI notice ONLY after confirmed success from runtime.
 * - Exposes the 3-tier routing policy aligned to `credential-broker.js`
 *   (`{ tierOrder: ['personal', 'space', 'server_default'], blockServerFallback }`).
 */

import * as React from 'react';
import { Button, Input, SettingsSelect, Switch } from '@deepseek-ai/dsh-client-ui-primitives';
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
 * Build explicit user-entered `secret` object matching `UpsertCredentialSchema`.
 * @param {{ authKind: string, credentialInput: string, baseUrlInput: string, refreshInput: string, expiresAtInput: string }} fields
 */
function buildUserSecretPayload(fields) {
  if (fields.authKind === 'oauth') {
    const accessToken = fields.credentialInput.trim();
    const refreshToken = fields.refreshInput.trim();
    const parsedExp = Number.parseInt(fields.expiresAtInput, 10);
    if (!accessToken || !refreshToken) return null;
    const expiresAtMs = Number.isFinite(parsedExp) && parsedExp > 0 ? parsedExp : Date.now() + 3600_000;
    return { accessToken, refreshToken, expiresAtMs };
  }
  const apiKey = fields.credentialInput.trim();
  if (!apiKey) return null;
  const trimmedBase = fields.baseUrlInput.trim();
  return {
    apiKey,
    ...(trimmedBase ? { baseUrl: trimmedBase } : {}),
  };
}

/** @param {{ providerId: string, busy: boolean, onSubmit: (secret: Record<string, any>) => void, onCancel: () => void, t: Function }} props */
function SecretUploadForm({ providerId, busy, onSubmit, onCancel, t }) {
  const [authKind, setAuthKind] = React.useState('api_key');
  const [credentialInput, setCredentialInput] = React.useState('');
  const [refreshInput, setRefreshInput] = React.useState('');
  const [expiresAtInput, setExpiresAtInput] = React.useState('');
  const [baseUrlInput, setBaseUrlInput] = React.useState('');

  const secretPayload = buildUserSecretPayload({
    authKind,
    credentialInput,
    baseUrlInput,
    refreshInput,
    expiresAtInput,
  });

  return h(
    'div',
    { className: 'dshc-col', 'data-cloud-secret-form': providerId },
    h(
      'div',
      { className: 'dshc-row' },
      h(SettingsSelect, {
        variant: 'inline',
        portal: true,
        value: authKind,
        options: [
          { id: 'api_key', label: 'API Key' },
          { id: 'oauth', label: 'OAuth Token' },
        ],
        onChange: (next) => setAuthKind(next),
        'aria-label': 'Credential Type',
      }),
    ),
    h(Input, {
      type: 'password',
      value: credentialInput,
      onChange: (e) => setCredentialInput(e?.target ? e.target.value : String(e || '')),
      placeholder: authKind === 'oauth' ? 'Access Token' : t('modelSync.secretPlaceholder'),
      'aria-label': authKind === 'oauth' ? 'Access Token' : t('modelSync.secretLabel'),
    }),
    authKind === 'oauth'
      ? h(Input, {
        type: 'password',
        value: refreshInput,
        onChange: (e) => setRefreshInput(e?.target ? e.target.value : String(e || '')),
        placeholder: 'Refresh Token',
        'aria-label': 'Refresh Token',
      })
      : h(Input, {
        value: baseUrlInput,
        onChange: (e) => setBaseUrlInput(e?.target ? e.target.value : String(e || '')),
        placeholder: t('modelSync.baseUrlPlaceholder'),
        'aria-label': t('modelSync.baseUrlLabel'),
      }),
    authKind === 'oauth'
      ? h(Input, {
        value: expiresAtInput,
        onChange: (e) => setExpiresAtInput(e?.target ? e.target.value : String(e || '')),
        placeholder: 'expiresAtMs (epoch ms, optional)',
        'aria-label': 'expiresAtMs',
      })
      : null,
    h(
      'div',
      { className: 'dshc-row' },
      h(
        Button,
        {
          variant: 'primary',
          size: 'sm',
          disabled: busy || !secretPayload,
          loading: busy,
          onClick: () => { if (secretPayload) onSubmit(secretPayload); },
        },
        t('modelSync.confirmUpload'),
      ),
      h(
        Button,
        {
          variant: 'ghost',
          size: 'sm',
          disabled: busy,
          onClick: onCancel,
        },
        t('modelSync.cancelUpload'),
      ),
    ),
  );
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
    const [secretPromptOpen, setSecretPromptOpen] = React.useState(false);
    const [feedback, setFeedback] = React.useState(/** @type {{ kind: 'ok' | 'error', text: string } | null} */ (null));

    if (!cloudStore.isAvailable() || !state.signedIn || !providerId) {
      return null;
    }

    const creds = Array.isArray(state.syncedCredentials) ? state.syncedCredentials : [];
    const matching = creds.find(
      (item) => item && item.provider === providerId && (item.scope || 'personal') === scope,
    );
    const enabled = matching ? matching.enabled !== false : false;
    const routingPreset = routingPresetOf(state.routingPolicy);

    const disableSync = async () => {
      setFeedback(null);
      const res = await cloudStore.setCredentialSync({
        provider: providerId,
        scope,
        enabled: false,
        revokeUpstream: false,
        ...(matching?.id ? { credentialId: matching.id } : {}),
        ...(scope === 'space' && state.activeSpaceId ? { spaceId: state.activeSpaceId } : {}),
      });
      if (res && res.ok !== false) {
        setSecretPromptOpen(false);
        setFeedback({ kind: 'ok', text: t('modelSync.offNotice') });
      } else {
        setFeedback({ kind: 'error', text: res?.error || 'Credential unsync failed' });
      }
    };

    const handleToggle = (nextEnabled) => {
      setFeedback(null);
      if (nextEnabled) {
        setSecretPromptOpen(true);
        return;
      }
      void disableSync();
    };

    const submitSecretUpload = async (secret) => {
      setFeedback(null);
      const res = await cloudStore.setCredentialSync({
        provider: providerId,
        scope,
        enabled: true,
        ...(scope === 'space' && state.activeSpaceId ? { spaceId: state.activeSpaceId } : {}),
        secret,
        revokeUpstream: false,
      });
      if (res && res.ok !== false) {
        setSecretPromptOpen(false);
        setFeedback({ kind: 'ok', text: t('modelSync.onNotice') });
      } else {
        setFeedback({ kind: 'error', text: res?.error || 'Credential sync failed' });
      }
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
        {
          className: feedback?.kind === 'error'
            ? 'dshc-error'
            : (feedback?.kind === 'ok' ? 'dshc-ok' : 'dshc-caption'),
          'data-cloud-sync-notice': feedback?.kind || 'default',
        },
        feedback ? feedback.text : t('modelSync.toggleDesc'),
      ),
      secretPromptOpen
        ? h(SecretUploadForm, {
          providerId,
          busy: state.busy,
          onSubmit: (secret) => { void submitSecretUpload(secret); },
          onCancel: () => setSecretPromptOpen(false),
          t,
        })
        : null,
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
          onChange: (next) => {
            setScope(next);
            setFeedback(null);
          },
          'aria-label': t('modelSync.scopeLabel'),
        }),
        h(SettingsSelect, {
          variant: 'inline',
          portal: true,
          value: routingPreset,
          options: [
            { id: 'personal-first', label: t('modelSync.policyPersonalFirst') },
            { id: 'space-first', label: t('modelSync.policySpaceFirst') },
            { id: 'server-first', label: t('modelSync.policyServerFirst') },
            { id: 'personal-no-fallback', label: t('modelSync.policyPersonalNoFallback') },
          ],
          onChange: handlePolicyChange,
          'aria-label': t('modelSync.routingLabel'),
        }),
      ),
    );
  };
}
