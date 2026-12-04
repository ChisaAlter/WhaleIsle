/**
 * Federated self-hosted Wisle-Cloud directory, `.env` OIDC secret receipt,
 * and one-click node switcher rendered inside `WisleAccountCard`.
 */

import * as React from 'react';
import { Button, Input, Tag } from '@deepseek-ai/dsh-client-ui-primitives';

const h = React.createElement;

/** @param {string} rawText */
async function copySnippetText(rawText) {
  const nav = typeof globalThis !== 'undefined' ? globalThis.navigator : null;
  if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
    await nav.clipboard.writeText(rawText);
    return true;
  }
  const doc = typeof document !== 'undefined' ? document : null;
  if (doc?.createElement && doc?.body) {
    const ta = doc.createElement('textarea');
    ta.value = rawText;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    doc.body.appendChild(ta);
    ta.select?.();
    const ok = typeof doc.execCommand === 'function' ? doc.execCommand('copy') : false;
    ta.remove();
    return Boolean(ok);
  }
  return false;
}

/** @param {{ secretReceipt: Record<string, any>, copied: boolean, onCopy: () => void, onDismiss: () => void, t: Function }} props */
function LinkedServerSecretBanner({ secretReceipt, copied, onCopy, onDismiss, t }) {
  const name = secretReceipt?.server?.name || secretReceipt?.server?.serverOrigin || '';
  const snippet = String(secretReceipt?.oidcEnvSnippet || '');
  if (!snippet && !secretReceipt?.oidcClientSecret) return null;
  return h(
    'div',
    { className: 'dshc-subBox', 'data-linked-server-secret': 'true' },
    h(
      'div',
      { className: 'dshc-rowBetween' },
      h('span', { className: 'dshc-fieldLabel' }, t('account.linkedSecretTitle', { name })),
      h(
        'div',
        { className: 'dshc-row' },
        h(
          Button,
          {
            type: 'button',
            variant: 'primary',
            size: 'sm',
            'data-linked-action': 'copy-snippet',
            onClick: onCopy,
          },
          copied ? t('account.linkedCopied') : t('account.linkedCopySnippet'),
        ),
        h(
          Button,
          {
            type: 'button',
            variant: 'ghost',
            size: 'sm',
            'data-linked-action': 'dismiss-secret',
            onClick: onDismiss,
          },
          t('account.linkedDismissSecret'),
        ),
      ),
    ),
    h('div', { className: 'dshc-caption' }, t('account.linkedSecretHint')),
    h('pre', { className: 'dshc-snippetBox', 'data-linked-server-snippet': 'true' }, snippet || secretReceipt.oidcClientSecret),
  );
}

/** @param {{ srv: Record<string, any>, isCurrent: boolean, busy: boolean, canManage: boolean, onConnect: (srv: Record<string, any>) => void, onTogglePolicy: (srv: Record<string, any>) => void, onRotate: (srv: Record<string, any>) => void, onDelete: (srv: Record<string, any>) => void, t: Function }} props */
function LinkedServerRow({ srv, isCurrent, busy, canManage, onConnect, onTogglePolicy, onRotate, onDelete, t }) {
  const allowAny = Boolean(srv.allowAnyWisleUser);
  const policyLabel = allowAny ? t('account.linkedPolicyAny') : t('account.linkedPolicyOwner');
  return h(
    'div',
    { key: srv.id, className: 'dshc-listItem', 'data-linked-server-item': srv.id },
    h(
      'div',
      { className: 'dshc-col dshc-grow' },
      h(
        'div',
        { className: 'dshc-row' },
        h('strong', null, srv.name || srv.serverOrigin),
        h(Tag, { tone: 'outline' }, policyLabel),
        isCurrent ? h(Tag, { tone: 'outline' }, t('account.linkedCurrentBadge')) : null,
      ),
      h('div', { className: 'dshc-caption dshc-mono' }, `${srv.serverOrigin} · ${srv.oidcProviderId || 'wisle'}`),
    ),
    h(
      'div',
      { className: 'dshc-row' },
      h(
        Button,
        {
          type: 'button',
          variant: isCurrent ? 'ghost' : 'primary',
          size: 'sm',
          'data-linked-action': 'connect',
          'data-linked-server-id': srv.id,
          disabled: busy || isCurrent,
          onClick: () => onConnect(srv),
        },
        isCurrent ? t('account.linkedConnected') : t('account.linkedConnect'),
      ),
      canManage
        ? h(
          Button,
          {
            type: 'button',
            variant: 'ghost',
            size: 'sm',
            'data-linked-action': 'toggle-policy',
            'data-linked-server-id': srv.id,
            disabled: busy,
            onClick: () => onTogglePolicy(srv),
          },
          t('account.linkedTogglePolicy'),
        )
        : null,
      canManage
        ? h(
          Button,
          {
            type: 'button',
            variant: 'ghost',
            size: 'sm',
            'data-linked-action': 'rotate',
            'data-linked-server-id': srv.id,
            disabled: busy,
            onClick: () => onRotate(srv),
          },
          t('account.linkedRotate'),
        )
        : null,
      canManage
        ? h(
          Button,
          {
            type: 'button',
            variant: 'ghost',
            size: 'sm',
            'data-linked-action': 'delete',
            'data-linked-server-id': srv.id,
            disabled: busy,
            onClick: () => onDelete(srv),
          },
          t('account.linkedDelete'),
        )
        : null,
    ),
  );
}

/** @param {{ name: string, serverOrigin: string, allowAny: boolean, submitting: boolean, disabled: boolean, onName: (v: string) => void, onOrigin: (v: string) => void, onAllowAny: (v: boolean) => void, onSubmit: () => void, t: Function }} props */
function CreateLinkedServerForm({ name, serverOrigin, allowAny, submitting, disabled, onName, onOrigin, onAllowAny, onSubmit, t }) {
  const safeName = typeof name === 'string' ? name : '';
  const safeOrigin = typeof serverOrigin === 'string' ? serverOrigin : '';
  return h(
    'div',
    { className: 'dshc-col', 'data-linked-server-form': 'true' },
    h('div', { className: 'dshc-fieldLabel' }, t('account.linkedAddTitle')),
    h(
      'div',
      { className: 'dshc-row' },
      h(Input, {
        className: 'dshc-grow',
        value: safeName,
        'data-linked-input': 'name',
        placeholder: t('account.linkedNamePlaceholder'),
        disabled,
        onChange: (e) => onName(e?.target ? e.target.value : String(e || '')),
      }),
      h(Input, {
        className: 'dshc-grow',
        value: safeOrigin,
        'data-linked-input': 'origin',
        placeholder: t('account.linkedOriginPlaceholder'),
        disabled,
        onChange: (e) => onOrigin(e?.target ? e.target.value : String(e || '')),
      }),
    ),
    h(
      'div',
      { className: 'dshc-rowBetween' },
      h(
        'label',
        { className: 'dshc-row dshc-caption', style: { cursor: 'pointer' } },
        h('input', {
          type: 'checkbox',
          checked: allowAny === true,
          disabled,
          'data-linked-input': 'allow-any',
          onChange: (e) => onAllowAny(Boolean(e?.target?.checked)),
        }),
        h('span', null, t('account.linkedAllowAnyLabel')),
      ),
      h(
        Button,
        {
          type: 'button',
          variant: 'outline',
          size: 'sm',
          'data-linked-action': 'create',
          loading: submitting === true,
          disabled: disabled || submitting === true || !safeName.trim() || !safeOrigin.trim(),
          onClick: onSubmit,
        },
        t('account.linkedAddButton'),
      ),
    ),
  );
}

const DEFAULT_PANEL_FORM = Object.freeze({
  name: '',
  serverOrigin: '',
  allowAny: false,
  submitting: false,
  copied: false,
  feedback: /** @type {{ tone: 'ok' | 'error', text: string } | null} */ (null),
});

/**
 * Render federated self-hosted node directory, one-click switcher, and `.env` snippet card.
 * @param {{ state: Record<string, any>, cloudStore: any, t: Function }} props
 */
export function CloudLinkedServersPanel({ state, cloudStore, t }) {
  const [rawForm, setRawForm] = React.useState(DEFAULT_PANEL_FORM);
  const form = rawForm && typeof rawForm === 'object' ? { ...DEFAULT_PANEL_FORM, ...rawForm } : DEFAULT_PANEL_FORM;
  const patchForm = (patch) => setRawForm((prev) => ({
    ...(prev && typeof prev === 'object' ? { ...DEFAULT_PANEL_FORM, ...prev } : DEFAULT_PANEL_FORM),
    ...patch,
  }));

  const currentUserId = String(state.user?.id || state.user?.userId || '').trim();
  const contextKey = `${Boolean(state.signedIn)}|${state.serverOrigin || ''}|${currentUserId}`;
  React.useEffect(() => {
    patchForm({ submitting: false, copied: false, feedback: null });
  }, [contextKey]);

  const servers = Array.isArray(state.linkedServers) ? state.linkedServers : [];
  const canManage = Boolean(state.linkedServersEnabled);
  const isSelfHosted = state.serverMode === 'self-hosted';
  const currentOrigin = typeof state.serverOrigin === 'string' ? state.serverOrigin.replace(/\/+$/, '') : '';

  const handleCreate = async () => {
    const trimmedName = form.name.trim();
    const trimmedOrigin = form.serverOrigin.trim();
    if (!trimmedName || !trimmedOrigin || form.submitting || state.busy) return;
    patchForm({ submitting: true, feedback: null, copied: false });
    try {
      const res = await cloudStore.createLinkedServer?.({
        name: trimmedName,
        serverOrigin: trimmedOrigin,
        allowAnyWisleUser: Boolean(form.allowAny),
      });
      if (res?.stale) return;
      if (res && res.ok === false) {
        patchForm({ feedback: { tone: 'error', text: res.error || t('account.linkedActionFailed') } });
        return;
      }
      patchForm({
        name: '',
        serverOrigin: '',
        allowAny: false,
        feedback: { tone: 'ok', text: t('account.linkedCreateSuccess') },
      });
    } catch (err) {
      patchForm({
        feedback: { tone: 'error', text: err instanceof Error ? err.message : t('account.linkedActionFailed') },
      });
    } finally {
      patchForm({ submitting: false });
    }
  };

  const handleCopy = async () => {
    const text = String(state.lastLinkedServerSecret?.oidcEnvSnippet || state.lastLinkedServerSecret?.oidcClientSecret || '');
    if (!text) return;
    try {
      const ok = await copySnippetText(text);
      if (ok) patchForm({ copied: true });
    } catch {
      /* Clipboard denial must stay non-fatal. */
    }
  };

  return h(
    'div',
    { className: 'dshc-col', 'data-cloud-section': 'linked-servers' },
    h(
      'div',
      { className: 'dshc-rowBetween' },
      h(
        'div',
        { className: 'dshc-row' },
        h('span', { className: 'dshc-fieldLabel' }, t('account.linkedTitle')),
        h(
          'span',
          { 'data-cloud-current-node-badge': isSelfHosted ? 'self-hosted' : 'official' },
          h(Tag, { tone: 'outline' }, isSelfHosted ? t('launcher.selfHosted') : t('launcher.officialCloud')),
        ),
      ),
      isSelfHosted
        ? h(
          Button,
          {
            type: 'button',
            variant: 'outline',
            size: 'sm',
            'data-linked-action': 'switch-official',
            disabled: Boolean(state.busy),
            onClick: () => cloudStore.switchLinkedServer?.({ mode: 'official' }),
          },
          t('account.linkedSwitchOfficial'),
        )
        : null,
    ),
    !canManage && state.linkedServersCached
      ? h('div', { className: 'dshc-caption', 'data-linked-cached-hint': 'true' }, t('account.linkedCachedHint'))
      : null,
    state.lastLinkedServerSecret
      ? h(LinkedServerSecretBanner, {
        secretReceipt: state.lastLinkedServerSecret,
        copied: form.copied,
        onCopy: () => void handleCopy(),
        onDismiss: () => {
          patchForm({ copied: false });
          cloudStore.dismissLinkedServerSecret?.();
        },
        t,
      })
      : null,
    servers.length === 0
      ? h('div', { className: 'dshc-caption', 'data-linked-empty': 'true' }, t('account.linkedEmpty'))
      : h(
        'div',
        { className: 'dshc-list' },
        servers.map((srv) => h(LinkedServerRow, {
          key: srv.id,
          srv,
          isCurrent: Boolean(currentOrigin && srv.serverOrigin === currentOrigin),
          busy: Boolean(state.busy),
          canManage,
          onConnect: (target) => cloudStore.switchLinkedServer?.({
            serverOrigin: target.serverOrigin,
            oidcProviderId: target.oidcProviderId || 'wisle',
          }),
          onTogglePolicy: (target) => cloudStore.updateLinkedServer?.({
            id: target.id,
            allowAnyWisleUser: !target.allowAnyWisleUser,
          }),
          onRotate: (target) => {
            patchForm({ copied: false });
            return cloudStore.rotateLinkedServerSecret?.({ id: target.id });
          },
          onDelete: (target) => cloudStore.deleteLinkedServer?.({ id: target.id }),
          t,
        })),
      ),
    form.feedback
      ? h('div', { className: form.feedback.tone === 'error' ? 'dshc-error' : 'dshc-ok', 'data-linked-feedback': form.feedback.tone }, form.feedback.text)
      : null,
    canManage
      ? h(CreateLinkedServerForm, {
        name: form.name,
        serverOrigin: form.serverOrigin,
        allowAny: form.allowAny,
        submitting: form.submitting,
        disabled: Boolean(state.busy),
        onName: (v) => patchForm({ name: v }),
        onOrigin: (v) => patchForm({ serverOrigin: v }),
        onAllowAny: (v) => patchForm({ allowAny: v }),
        onSubmit: () => void handleCreate(),
        t,
      })
      : null,
  );
}
