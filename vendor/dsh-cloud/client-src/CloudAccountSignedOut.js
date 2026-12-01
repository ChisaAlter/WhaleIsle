/**
 * Signed-out panel for `settings.section('account')`:
 * - Server switcher (`Wisle 官方云 | 自建服务器`) via `window.shell.cloud.setServer`
 * - OAuth2 PKCE login (`window.shell.cloud.signInOAuth`)
 * - Third-party SSO providers (`listAuthProviders` -> `signInExternalOAuth`)
 * - Self-hosted email/password sign-in and registration (`window.shell.cloud.signInPassword`)
 */

import * as React from 'react';
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives';
import { extractAuthProviders } from './cloud-store.js';

const h = React.createElement;

/**
 * Render third-party OAuth sign-in buttons (GitHub / Google / OIDC) when configured.
 * @param {{ providers: Array<{ id: string, name?: string }>, busy: boolean, onSelect: (providerId: string) => void, t: Function }} props
 */
function ExternalAuthCard({ providers, busy, onSelect, t }) {
  if (!Array.isArray(providers) || providers.length === 0) return null;
  return h(
    'div',
    { className: 'dshc-card', 'data-cloud-section': 'external-auth' },
    h('div', { className: 'dshc-cardTitle' }, t('account.externalTitle')),
    h(
      'div',
      { className: 'dshc-row' },
      providers.map((provider) => h(
        Button,
        {
          key: provider.id,
          type: 'button',
          variant: 'ghost',
          size: 'sm',
          'data-auth-provider': provider.id,
          disabled: busy,
          onClick: () => onSelect(provider.id),
        },
        t('account.externalSignIn', { provider: provider.name || provider.id }),
      )),
    ),
  );
}

/**
 * Signed-out authentication card for Official Wisle Cloud and Self-Hosted servers.
 * @param {{ state: Record<string, any>, cloudStore: any, t: Function }} props
 */
export function CloudAccountSignedOut({ state, cloudStore, t }) {
  const [serverMode, setServerMode] = React.useState(state.serverMode || 'official');
  const [serverOrigin, setServerOrigin] = React.useState(state.serverOrigin || '');
  const [localProviders, setLocalProviders] = React.useState(/** @type {Array<{ id: string, name?: string }>} */ ([]));
  const [register, setRegister] = React.useState(false);
  const [email, setEmail] = React.useState('');
  const [secretInput, setSecretInput] = React.useState('');
  const [displayName, setDisplayName] = React.useState('');
  const lastExternalModeRef = React.useRef(state.serverMode || 'official');
  const lastExternalOriginRef = React.useRef(typeof state.serverOrigin === 'string' ? state.serverOrigin : '');

  React.useEffect(() => {
    if (state.serverMode && state.serverMode !== lastExternalModeRef.current) {
      lastExternalModeRef.current = state.serverMode;
      setServerMode(state.serverMode);
    }
    if (typeof state.serverOrigin === 'string' && state.serverOrigin !== lastExternalOriginRef.current) {
      lastExternalOriginRef.current = state.serverOrigin;
      setServerOrigin(state.serverOrigin);
    }
  }, [state.serverMode, state.serverOrigin]);

  React.useEffect(() => {
    let active = true;
    const trimmedInputOrigin = serverOrigin.trim();
    if (serverMode === 'self-hosted' && !trimmedInputOrigin) {
      setLocalProviders([]);
      return () => { active = false; };
    }
    const fallbackOrigin = serverMode === state.serverMode && typeof state.serverOrigin === 'string'
      ? state.serverOrigin.trim()
      : '';
    const origin = trimmedInputOrigin || fallbackOrigin;
    const opts = origin ? { serverOrigin: origin } : undefined;
    const load = async () => {
      try {
        if (typeof cloudStore?.listAuthProviders === 'function') {
          const res = await cloudStore.listAuthProviders(opts);
          if (active && Array.isArray(res?.providers)) setLocalProviders(res.providers);
          return;
        }
        const raw = await globalThis?.window?.shell?.cloud?.listAuthProviders?.(opts);
        if (active && raw) setLocalProviders(extractAuthProviders(raw));
      } catch {
        if (active) setLocalProviders([]);
      }
    };
    void load();
    return () => { active = false; };
  }, [cloudStore, serverMode, state.serverMode, state.serverOrigin]);

  const switchMode = (nextMode) => {
    setServerMode(nextMode);
    cloudStore.clearFeedback?.();
    if (nextMode === 'official') {
      void cloudStore.setServer({ mode: 'official' });
      return;
    }
    const trimmed = serverOrigin.trim();
    if (state.serverMode === 'official' && trimmed === String(state.serverOrigin || '').trim()) {
      setServerOrigin('');
    }
  };

  const applyServer = () => {
    void cloudStore.setServer({
      mode: serverMode,
      ...(serverOrigin.trim() ? { serverOrigin: serverOrigin.trim() } : {}),
    });
  };

  const handleOAuth = () => {
    void cloudStore.signInOAuth({
      ...(serverOrigin.trim() ? { serverOrigin: serverOrigin.trim() } : {}),
    });
  };

  const handleExternalOAuth = (provider) => {
    const trimmed = serverOrigin.trim();
    const payload = {
      provider,
      ...(trimmed ? { serverOrigin: trimmed } : {}),
    };
    if (typeof cloudStore?.signInExternalOAuth === 'function') {
      void cloudStore.signInExternalOAuth(payload);
      return;
    }
    void globalThis?.window?.shell?.cloud?.signInExternalOAuth?.(payload);
  };

  const stateProviders = Array.isArray(state.authProviders) ? state.authProviders : [];
  const sameServerContext = serverMode === (state.serverMode || 'official');
  const authProviders = sameServerContext && stateProviders.length > 0 ? stateProviders : localProviders;

  const handlePasswordSubmit = (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (!email.trim() || !secretInput) return;
    void cloudStore.signInPassword({
      email: email.trim(),
      password: secretInput,
      ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
      register,
      ...(serverOrigin.trim() ? { serverOrigin: serverOrigin.trim() } : {}),
    });
  };

  return h(
    'div',
    { className: 'dshc-col' },
    h(
      'div',
      { className: 'dshc-card' },
      h('div', { className: 'dshc-cardTitle' }, t('account.serverMode')),
      h(
        'div',
        { className: 'dshc-row', role: 'group', 'aria-label': t('account.serverMode') },
        h(
          Button,
          {
            variant: serverMode === 'official' ? 'primary' : 'ghost',
            size: 'sm',
            'aria-pressed': serverMode === 'official',
            onClick: () => switchMode('official'),
            disabled: state.busy,
          },
          t('launcher.officialCloud'),
        ),
        h(
          Button,
          {
            variant: serverMode === 'self-hosted' ? 'primary' : 'ghost',
            size: 'sm',
            'aria-pressed': serverMode === 'self-hosted',
            onClick: () => switchMode('self-hosted'),
            disabled: state.busy,
          },
          t('launcher.selfHosted'),
        ),
      ),
      serverMode === 'self-hosted'
        ? h(
          'div',
          { className: 'dshc-row' },
          h(Input, {
            className: 'dshc-grow',
            value: serverOrigin,
            onChange: (e) => setServerOrigin(e?.target ? e.target.value : String(e || '')),
            placeholder: t('account.serverOriginPlaceholder'),
            'aria-label': t('account.serverOrigin'),
          }),
          h(
            Button,
            { variant: 'ghost', size: 'sm', onClick: applyServer, disabled: state.busy },
            t('account.saveServer'),
          ),
        )
        : null,
    ),
    serverMode === 'official'
      ? h(
        'div',
        { className: 'dshc-card' },
        h('div', { className: 'dshc-cardTitle' }, t('launcher.officialCloud')),
        state.serverOrigin ? h('div', { className: 'dshc-caption dshc-mono' }, state.serverOrigin) : null,
        h(
          'div',
          { className: 'dshc-row' },
          h(
            Button,
            { variant: 'primary', size: 'sm', onClick: handleOAuth, loading: state.busy, disabled: state.busy },
            t('account.oauthSignIn'),
          ),
        ),
      )
      : h(
        'form',
        { className: 'dshc-card', onSubmit: handlePasswordSubmit },
        h(
          'div',
          { className: 'dshc-rowBetween' },
          h('div', { className: 'dshc-cardTitle' }, t('launcher.selfHosted')),
          h(
            'div',
            { className: 'dshc-row' },
            h(
              Button,
              { type: 'button', variant: !register ? 'primary' : 'ghost', size: 'sm', onClick: () => setRegister(false) },
              t('account.passwordTabSignIn'),
            ),
            h(
              Button,
              { type: 'button', variant: register ? 'primary' : 'ghost', size: 'sm', onClick: () => setRegister(true) },
              t('account.passwordTabRegister'),
            ),
          ),
        ),
        h(Input, {
          value: email,
          onChange: (e) => setEmail(e?.target ? e.target.value : String(e || '')),
          placeholder: t('account.emailPlaceholder'),
          'aria-label': t('account.email'),
        }),
        h(Input, {
          type: 'password',
          value: secretInput,
          onChange: (e) => setSecretInput(e?.target ? e.target.value : String(e || '')),
          placeholder: t('account.passwordPlaceholder'),
          'aria-label': t('account.password'),
        }),
        register
          ? h(Input, {
            value: displayName,
            onChange: (e) => setDisplayName(e?.target ? e.target.value : String(e || '')),
            placeholder: t('account.displayNamePlaceholder'),
            'aria-label': t('account.displayName'),
          })
          : null,
        h(
          'div',
          { className: 'dshc-row' },
          h(
            Button,
            { type: 'submit', variant: 'primary', size: 'sm', loading: state.busy, disabled: state.busy || !email.trim() || !secretInput },
            register ? t('account.submitRegister') : t('account.submitSignIn'),
          ),
          h(
            Button,
            { type: 'button', variant: 'ghost', size: 'sm', onClick: handleOAuth, disabled: state.busy },
            t('account.oauthSignIn'),
          ),
        ),
      ),
    h(ExternalAuthCard, {
      providers: authProviders,
      busy: Boolean(state.busy),
      onSelect: handleExternalOAuth,
      t,
    }),
  );
}
