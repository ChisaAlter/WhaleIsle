/**
 * Signed-out Wisle form body rendered inside the Wisle Account card (`CloudAccountSection.js`):
 * - Server configuration (`self-hosted` default; `official` toggle shown only when `officialAvailable`)
 * - Fast fail connection test (`setServer({ ..., verify: true })`)
 * - Email/password sign-in or registration (`SegmentedControl` + clean labeled fields)
 * - Optional browser OAuth (`serverInfo.oauth.enabled` or `official` mode) + non-blocking cancel button
 * - Optional third-party SSO providers
 */

import * as React from 'react';
import * as Primitives from '@deepseek-ai/dsh-client-ui-primitives';
import { Button, Input, StateDot } from '@deepseek-ai/dsh-client-ui-primitives';
import { extractAuthProviders } from './cloud-store.js';

const h = React.createElement;
const isComponentType = (comp) => typeof comp === 'function' || (typeof comp === 'object' && comp !== null && '$$typeof' in comp);

/**
 * Render `SegmentedControl` when provided by `ui-primitives`, with clean Button-group fallback.
 * @param {{ id: string, label: string, value: string, options: Array<{ value: string, label: string, disabled?: boolean }>, onChange: (val: string) => void }} props
 */
function SafeSegmentedControl({ id, label, value, options, onChange }) {
  const SegmentedControl = Primitives.SegmentedControl;
  if (isComponentType(SegmentedControl)) {
    return h(SegmentedControl, { id, label, value, options, onChange });
  }
  return h(
    'div',
    { className: 'dshc-row', role: 'group', 'aria-label': label },
    options.map((opt) => h(
      Button,
      {
        key: opt.value,
        type: 'button',
        variant: value === opt.value ? 'primary' : 'ghost',
        size: 'sm',
        'aria-pressed': value === opt.value,
        disabled: Boolean(opt.disabled),
        onClick: () => onChange(opt.value),
      },
      opt.label,
    )),
  );
}

/**
 * Render third-party OAuth sign-in buttons (GitHub / Google / OIDC) when configured.
 * @param {{ providers: Array<{ id: string, name?: string }>, busy: boolean, onSelect: (providerId: string) => void, t: Function }} props
 */
function ExternalAuthSection({ providers, busy, onSelect, t }) {
  if (!Array.isArray(providers) || providers.length === 0) return null;
  return h(
    'div',
    { className: 'dshc-col', 'data-cloud-section': 'external-auth' },
    h('div', { className: 'dshc-divider' }),
    h('div', { className: 'dshc-fieldLabel' }, t('account.externalTitle')),
    h(
      'div',
      { className: 'dshc-row' },
      providers.map((provider) => h(
        Button,
        {
          key: provider.id,
          type: 'button',
          variant: 'outline',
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
 * Signed-out authentication panel inside the Wisle Account card.
 * @param {{ state: Record<string, any>, cloudStore: any, t: Function }} props
 */
export function CloudAccountSignedOut({ state, cloudStore, t }) {
  const officialAvailable = Boolean(state.officialAvailable);
  const initialMode = state.serverMode === 'official' && officialAvailable ? 'official' : 'self-hosted';
  const [serverMode, setServerMode] = React.useState(initialMode);
  const [serverOrigin, setServerOrigin] = React.useState(typeof state.serverOrigin === 'string' ? state.serverOrigin : '');
  const [localProviders, setLocalProviders] = React.useState(/** @type {Array<{ id: string, name?: string }>} */ ([]));
  const [register, setRegister] = React.useState(false);
  const [email, setEmail] = React.useState('');
  const [secretInput, setSecretInput] = React.useState('');
  const [displayName, setDisplayName] = React.useState('');
  const [testingServer, setTestingServer] = React.useState(false);
  const [submittingPassword, setSubmittingPassword] = React.useState(false);
  const [verifiedInfo, setVerifiedInfo] = React.useState(/** @type {{ origin: string, name: string } | null} */ (null));

  const lastExternalModeRef = React.useRef(initialMode);
  const lastExternalOriginRef = React.useRef(typeof state.serverOrigin === 'string' ? state.serverOrigin : '');

  React.useEffect(() => {
    const resolvedMode = state.serverMode === 'official' && state.officialAvailable ? 'official' : 'self-hosted';
    if (resolvedMode !== lastExternalModeRef.current) {
      lastExternalModeRef.current = resolvedMode;
      setServerMode(resolvedMode);
    }
    if (!state.officialAvailable && serverMode === 'official') {
      setServerMode('self-hosted');
    }
    if (typeof state.serverOrigin === 'string' && state.serverOrigin !== lastExternalOriginRef.current) {
      lastExternalOriginRef.current = state.serverOrigin;
      setServerOrigin(state.serverOrigin);
    }
  }, [state.serverMode, state.serverOrigin, state.officialAvailable]);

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
    if (nextMode === 'official' && !officialAvailable) return;
    setServerMode(nextMode);
    setVerifiedInfo(null);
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

  const applyServer = async () => {
    const trimmed = serverOrigin.trim();
    if (serverMode === 'self-hosted' && !trimmed) return;
    setVerifiedInfo(null);
    setTestingServer(true);
    try {
      const res = await cloudStore.setServer({
        mode: serverMode,
        ...(trimmed ? { serverOrigin: trimmed } : {}),
        verify: true,
      });
      if (res?.ok !== false) {
        const info = res?.result?.serverInfo || state.serverInfo;
        const serverName = info?.serverName || info?.name || info?.serverId || trimmed;
        setVerifiedInfo({ origin: trimmed, name: String(serverName) });
      }
    } finally {
      setTestingServer(false);
    }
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

  const handlePasswordSubmit = async (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (!email.trim() || !secretInput) return;
    setSubmittingPassword(true);
    try {
      await cloudStore.signInPassword({
        email: email.trim(),
        password: secretInput,
        ...(register && displayName.trim() ? { displayName: displayName.trim() } : {}),
        register,
        ...(serverOrigin.trim() ? { serverOrigin: serverOrigin.trim() } : {}),
      });
    } finally {
      setSubmittingPassword(false);
    }
  };

  const trimmedOrigin = serverOrigin.trim();
  const stateProviders = Array.isArray(state.authProviders) ? state.authProviders : [];
  const sameServerContext = (serverMode === (state.serverMode || 'self-hosted'))
    || (!officialAvailable && trimmedOrigin === String(state.serverOrigin || '').trim());
  const authProviders = sameServerContext && stateProviders.length > 0 ? stateProviders : localProviders;
  const oauthSupported = serverMode === 'official' || Boolean(state.serverInfo?.oauth?.enabled);
  const showReachable = verifiedInfo && verifiedInfo.origin === trimmedOrigin;

  return h(
    'div',
    { className: 'dshc-form', 'data-cloud-signed-out-form': 'true' },
    officialAvailable
      ? h(
        'div',
        { className: 'dshc-field' },
        h('span', { className: 'dshc-fieldLabel' }, t('account.serverMode')),
        h(SafeSegmentedControl, {
          id: 'wisle-server-mode',
          label: t('account.serverMode'),
          value: serverMode,
          options: [
            { value: 'official', label: t('launcher.officialCloud') },
            { value: 'self-hosted', label: t('launcher.selfHosted') },
          ],
          onChange: switchMode,
        }),
      )
      : null,
    serverMode === 'self-hosted'
      ? h(
        'div',
        { className: 'dshc-field' },
        h('span', { className: 'dshc-fieldLabel' }, t('account.serverOrigin')),
        h(
          'div',
          { className: 'dshc-row' },
          h(Input, {
            className: 'dshc-grow',
            value: serverOrigin,
            onChange: (e) => {
              const nextVal = e?.target ? e.target.value : String(e || '');
              setServerOrigin(nextVal);
              if (verifiedInfo && verifiedInfo.origin !== nextVal.trim()) setVerifiedInfo(null);
            },
            placeholder: t('account.serverOriginPlaceholder'),
            'aria-label': t('account.serverOrigin'),
            autoComplete: 'url',
          }),
          h(
            Button,
            {
              type: 'button',
              variant: 'outline',
              size: 'sm',
              'data-cloud-action': 'test-server',
              loading: testingServer,
              disabled: testingServer || !trimmedOrigin,
              onClick: () => void applyServer(),
            },
            t('account.saveServer'),
          ),
        ),
        showReachable
          ? h('div', { className: 'dshc-ok', 'data-cloud-server-status': 'reachable' }, t('account.serverReachable', { name: verifiedInfo.name }))
          : null,
      )
      : (state.serverOrigin
        ? h('div', { className: 'dshc-caption dshc-mono' }, state.serverOrigin)
        : null),
    state.signInPending
      ? h(
        'div',
        { className: 'dshc-listItem', 'data-cloud-oauth-pending': 'true' },
        h(
          'span',
          { className: 'dshc-statusPill' },
          h(StateDot, { state: 'idle' }),
          h('span', null, t('account.oauthWaiting')),
        ),
        h(
          Button,
          {
            type: 'button',
            variant: 'outline',
            size: 'sm',
            'data-cloud-action': 'cancel-oauth',
            onClick: () => void cloudStore.cancelSignIn?.(),
          },
          t('account.oauthCancel'),
        ),
      )
      : null,
    h('div', { className: 'dshc-divider' }),
    serverMode === 'official'
      ? h(
        'div',
        { className: 'dshc-row' },
        h(
          Button,
          {
            type: 'button',
            variant: 'primary',
            size: 'md',
            onClick: handleOAuth,
            loading: Boolean(state.signInPending),
            disabled: Boolean(state.busy || state.signInPending),
          },
          t('account.oauthSignIn'),
        ),
      )
      : h(
        'form',
        { className: 'dshc-form', onSubmit: handlePasswordSubmit },
        h(
          'div',
          { className: 'dshc-field' },
          h('span', { className: 'dshc-fieldLabel' }, t('account.authTabLabel')),
          h(SafeSegmentedControl, {
            id: 'wisle-auth-mode',
            label: t('account.authTabLabel'),
            value: register ? 'register' : 'signin',
            options: [
              { value: 'signin', label: t('account.passwordTabSignIn') },
              { value: 'register', label: t('account.passwordTabRegister') },
            ],
            onChange: (next) => {
              setRegister(next === 'register');
              cloudStore.clearFeedback?.();
            },
          }),
        ),
        h(
          'label',
          { className: 'dshc-field' },
          h('span', { className: 'dshc-fieldLabel' }, t('account.email')),
          h(Input, {
            type: 'email',
            value: email,
            onChange: (e) => setEmail(e?.target ? e.target.value : String(e || '')),
            placeholder: t('account.emailPlaceholder'),
            'aria-label': t('account.email'),
            autoComplete: 'email',
          }),
        ),
        h(
          'label',
          { className: 'dshc-field' },
          h('span', { className: 'dshc-fieldLabel' }, t('account.password')),
          h(Input, {
            type: 'password',
            value: secretInput,
            onChange: (e) => setSecretInput(e?.target ? e.target.value : String(e || '')),
            placeholder: t('account.passwordPlaceholder'),
            'aria-label': t('account.password'),
            autoComplete: register ? 'new-password' : 'current-password',
          }),
        ),
        register
          ? h(
            'label',
            { className: 'dshc-field' },
            h('span', { className: 'dshc-fieldLabel' }, t('account.displayName')),
            h(Input, {
              value: displayName,
              onChange: (e) => setDisplayName(e?.target ? e.target.value : String(e || '')),
              placeholder: t('account.displayNamePlaceholder'),
              'aria-label': t('account.displayName'),
              autoComplete: 'nickname',
            }),
          )
          : null,
        h(
          'div',
          { className: 'dshc-row' },
          h(
            Button,
            {
              type: 'submit',
              variant: 'primary',
              size: 'md',
              loading: submittingPassword,
              disabled: submittingPassword || !email.trim() || !secretInput,
            },
            register ? t('account.submitRegister') : t('account.submitSignIn'),
          ),
          oauthSupported && !state.signInPending
            ? h(
              Button,
              {
                type: 'button',
                variant: 'outline',
                size: 'md',
                disabled: Boolean(state.busy),
                onClick: handleOAuth,
              },
              t('account.oauthSignIn'),
            )
            : null,
        ),
      ),
    h(ExternalAuthSection, {
      providers: authProviders,
      busy: Boolean(state.busy || state.signInPending),
      onSelect: handleExternalOAuth,
      t,
    }),
  );
}
