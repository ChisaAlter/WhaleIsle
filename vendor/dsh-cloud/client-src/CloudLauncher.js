/**
 * Sidebar account launcher (`settings.launcher`) and notice banner (`settings.notice`).
 *
 * Preserves every `docs/features/account-settings-entry.md` invariant:
 * - Declares `settings.launcher.action` child slot and renders contributed items (e.g. `remote`).
 * - Single Settings entry in menu (`openSettings()`).
 * - Focus returns synchronously to the launcher trigger `<button>` when an action modal closes
 *   and via `.launcherRow button` selector when Settings closes.
 * - Keeps status-icon seat width independent of account state.
 */

import * as React from 'react';
import { Button, Menu, StateDot } from '@deepseek-ai/dsh-client-ui-primitives';
import { NS } from './locales.js';

const h = React.createElement;

/**
 * Resolve slot label string across function and literal label definitions.
 * @param {any} entry
 * @param {string} locale
 * @returns {string}
 */
export function resolveActionLabel(entry, locale) {
  const label = entry?.options?.label;
  if (typeof label === 'function') {
    try {
      const value = label(locale);
      return typeof value === 'string' && value ? value : String(entry?.options?.id || '');
    } catch {
      return String(entry?.options?.id || '');
    }
  }
  return typeof label === 'string' && label ? label : String(entry?.options?.id || '');
}

/**
 * Subscribe to contributed `settings.launcher.action` entries ordered by `order`.
 * @param {any} slots
 * @param {any} localeService
 * @returns {{ entries: any[], locale: string }}
 */
function useLauncherActions(slots, localeService) {
  const getSnapshot = () => ({
    entries: typeof slots?.entriesOfSlot === 'function'
      ? slots.entriesOfSlot('settings.launcher.action')
      : (slots?.entries?.('settings.launcher.action') || []),
    locale: typeof localeService?.current === 'string' ? localeService.current : 'zh-CN',
  });
  const [snap, setSnap] = React.useState(getSnapshot);
  React.useEffect(() => {
    const update = () => setSnap(getSnapshot());
    update();
    const unsubs = [];
    if (typeof slots?.subscribe === 'function') {
      unsubs.push(slots.subscribe('settings.launcher.action', update));
    }
    if (typeof localeService?.subscribe === 'function') {
      unsubs.push(localeService.subscribe(update));
    }
    return () => {
      for (const unsub of unsubs) unsub?.();
    };
  }, [slots, localeService]);

  const sorted = [...(snap.entries || [])].sort(
    (a, b) => (a?.options?.order ?? 0) - (b?.options?.order ?? 0),
  );
  return { entries: sorted, locale: snap.locale };
}

/**
 * Create the `settings.launcher` component bound to `ctx` and `cloudStore`.
 * @param {{ slots: any, locale: any, cloudStore: any, useCloudState: () => Record<string, any> }} deps
 */
export function createCloudLauncher({ slots, locale: localeService, cloudStore, useCloudState }) {
  /**
   * @param {{ wide?: boolean, settingsOpen?: boolean, openSettings: (sectionId?: string) => void, renderSlot: Function, t: Function }} props
   */
  return function CloudLauncher(props) {
    const { wide = true, openSettings, renderSlot, t } = props;
    const state = useCloudState();
    const { entries: actions, locale } = useLauncherActions(slots, localeService);
    const [menuOpen, setMenuOpen] = React.useState(false);
    const [selectedAction, setSelectedAction] = React.useState(/** @type {string | null} */ (null));
    const triggerRef = React.useRef(/** @type {HTMLButtonElement | null} */ (null));

    const closeAction = React.useCallback(() => {
      setSelectedAction(null);
      if (triggerRef.current && typeof triggerRef.current.focus === 'function') {
        triggerRef.current.focus();
      }
    }, []);

    const displayName = state.signedIn
      ? (state.user?.displayName || state.user?.email || state.user?.username || t('launcher.account'))
      : t('launcher.signIn');
    const avatarText = state.signedIn ? String(displayName).trim().slice(0, 1).toUpperCase() || 'W' : 'W';
    const hasCloudBridge = cloudStore.isAvailable();

    const triggerButton = h(
      'button',
      {
        ref: triggerRef,
        type: 'button',
        className: 'dshc-launcherTrigger',
        'aria-haspopup': 'menu',
        'aria-expanded': menuOpen,
        'aria-label': t('launcher.menu'),
        'data-cloud-launcher': state.signedIn ? 'signed-in' : 'signed-out',
        onClick: () => setMenuOpen((prev) => !prev),
      },
      h(
        'span',
        { className: state.signedIn ? 'dshc-avatar' : 'dshc-avatar dshc-avatarOff', 'aria-hidden': 'true' },
        avatarText,
      ),
      wide ? h('span', { className: 'dshc-launcherLabel' }, displayName) : null,
      wide && state.signedIn
        ? h(StateDot, { state: state.deviceState === 'active' && state.tunnelConnected ? 'done' : 'idle' })
        : null,
    );

    const menuItems = [
      h(
        Button,
        {
          key: '__settings',
          variant: 'ghost',
          size: 'sm',
          role: 'menuitem',
          onClick: () => {
            setMenuOpen(false);
            openSettings();
          },
        },
        t('launcher.settings'),
      ),
      ...actions.map((entry) => {
        const actionId = entry?.options?.id;
        return h(
          Button,
          {
            key: `action:${actionId}`,
            variant: 'ghost',
            size: 'sm',
            role: 'menuitem',
            onClick: () => {
              setMenuOpen(false);
              setSelectedAction(actionId);
            },
          },
          resolveActionLabel(entry, locale),
        );
      }),
      hasCloudBridge
        ? h(
          Button,
          {
            key: '__cloud_account',
            variant: 'ghost',
            size: 'sm',
            role: 'menuitem',
            onClick: () => {
              setMenuOpen(false);
              openSettings('account');
            },
          },
          state.signedIn ? t('launcher.account') : t('launcher.signIn'),
        )
        : null,
      hasCloudBridge && state.signedIn
        ? h(
          Button,
          {
            key: '__cloud_signout',
            variant: 'ghost',
            size: 'sm',
            role: 'menuitem',
            onClick: () => {
              setMenuOpen(false);
              void cloudStore.signOut();
            },
          },
          t('launcher.signOut'),
        )
        : null,
    ].filter(Boolean);

    return h(
      'div',
      { className: wide ? 'dshc-launcherLayer' : 'dshc-launcherLayer dshc-launcherRail' },
      h(
        Menu,
        {
          open: menuOpen,
          onClose: () => setMenuOpen(false),
          portal: true,
          autoFocus: true,
          className: wide ? 'dshc-launcherLayer' : 'dshc-launcherLayer dshc-launcherRail',
          anchor: triggerButton,
        },
        ...menuItems,
      ),
      selectedAction !== null && typeof renderSlot === 'function'
        ? renderSlot('settings.launcher.action', { close: closeAction }, { only: selectedAction })
        : null,
    );
  };
}

/**
 * Create the `settings.notice` component surfacing critical cloud device conflicts/revocations.
 * Returns null when signed out or healthy so pure local `dsh web` sees zero visual noise.
 * @param {{ useCloudState: () => Record<string, any> }} deps
 */
export function createCloudNotices({ useCloudState }) {
  /** @param {{ openSettings: (sectionId?: string) => void, t: Function }} props */
  return function CloudNotices({ openSettings, t }) {
    const state = useCloudState();
    if (!state.signedIn) return null;
    const noticeKey = state.deviceState === 'foreign'
      ? 'launcher.noticeForeign'
      : state.deviceState === 'tombstone'
        ? 'launcher.noticeTombstone'
        : state.deviceState === 'broken'
          ? 'launcher.noticeBroken'
          : state.deviceState === 'orphaned'
            ? 'launcher.noticeOrphaned'
            : '';
    if (!noticeKey) return null;
    return h(
      'button',
      {
        type: 'button',
        className: 'dshc-noticeCard',
        role: 'status',
        'data-cloud-notice': state.deviceState,
        onClick: () => openSettings('account'),
      },
      h(StateDot, { state: 'error' }),
      h('span', null, t(noticeKey)),
    );
  };
}

export { NS };
