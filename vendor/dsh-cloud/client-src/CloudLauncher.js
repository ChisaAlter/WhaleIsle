/**
 * Sidebar account launcher (`settings.launcher`) and notice banner (`settings.notice`).
 *
 * Strictly mirrors `AccountMenu.tsx` & `docs/features/account-settings-entry.md`:
 * - Uses `<Menu>` with `side: 'top'`, `portal: true`, `autoFocus: true`, `items`, `onSelect`, `onClose`.
 * - Declares `settings.launcher.action` child slot and renders contributed items (e.g. `remote`).
 * - Single Settings menu entry (`id: 'settings'`), synchronously restoring focus to `triggerRef.current`
 *   before calling `openSettings()`.
 * - `closeAction` synchronously restores focus to `triggerRef.current`.
 */

import * as React from 'react';
import {
  IconDeviceOutline16,
  IconSettingsOutlineMedium,
  IconSettingsOutlineRegular,
  IconUserOutlineRegular,
  Menu,
  StateDot,
} from '@deepseek-ai/dsh-client-ui-primitives';
import { NS } from './locales.js';
import { deviceStateNameOf } from './cloud-store.js';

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
 * Build `<Menu items={...}>` entries preserving the single Settings entry invariant.
 * @param {Record<string, any>} params
 */
function buildLauncherMenuItems({ actions, locale, settingsShortcut, hasCloudBridge, state, t }) {
  const settingsItem = {
    id: 'settings',
    label: t('launcher.settings'),
    icon: h(IconSettingsOutlineRegular, { size: 14 }),
    ...(settingsShortcut === undefined ? {} : { shortcut: settingsShortcut }),
  };
  const actionItems = actions.map((entry) => {
    const actionId = entry?.options?.id;
    return {
      id: `action:${actionId}`,
      label: resolveActionLabel(entry, locale),
      icon: actionId === 'remote'
        ? h(IconDeviceOutline16, { size: 16 })
        : h(IconSettingsOutlineMedium, { size: 16 }),
    };
  });
  const authItems = [];
  if (hasCloudBridge) {
    authItems.push(state.signedIn
      ? { id: 'signout', label: t('launcher.signOut'), icon: h(IconUserOutlineRegular, { size: 14 }), disabled: state.busy }
      : { id: 'signin', label: t('launcher.signIn'), icon: h(IconUserOutlineRegular, { size: 14 }), disabled: state.busy });
  }
  return [settingsItem, ...actionItems, ...authItems];
}

/**
 * Compute avatar glyph, label text, and connection dot state for launcher button.
 * @param {Record<string, any>} state
 * @param {Function} t
 */
function launcherDisplayMeta(state, t) {
  const user = state.user;
  const label = state.signedIn
    ? (user?.displayName || user?.email || user?.id || user?.userId || t('launcher.account'))
    : t('launcher.signIn');
  const avatarText = state.signedIn ? (String(label).trim().slice(0, 1).toUpperCase() || 'W') : 'W';
  const dotState = deviceStateNameOf(state) === 'active' && state.tunnelConnected ? 'done' : 'idle';
  return { label, avatarText, dotState };
}

/**
 * Create the `settings.launcher` component bound to `ctx` and `cloudStore`.
 * @param {{ slots: any, locale: any, cloudStore: any, useCloudState: () => Record<string, any> }} deps
 */
export function createCloudLauncher({ slots, locale: localeService, cloudStore, useCloudState }) {
  /**
   * @param {{ wide?: boolean, settingsOpen?: boolean, settingsShortcut?: { keys: readonly string[], aria?: string }, openSettings: (sectionId?: string) => void, renderSlot: Function, t: Function }} props
   */
  return function CloudLauncher(props) {
    const { wide = true, settingsOpen = false, settingsShortcut, openSettings, renderSlot, t } = props;
    const state = useCloudState();
    const { entries: actions, locale } = useLauncherActions(slots, localeService);
    const [menuOpen, setMenuOpen] = React.useState(false);
    const [selectedAction, setSelectedAction] = React.useState(/** @type {string | null} */ (null));
    const triggerRef = React.useRef(/** @type {HTMLButtonElement | null} */ (null));
    const settingsWasOpen = React.useRef(false);

    React.useEffect(() => {
      if (settingsOpen && !settingsWasOpen.current) {
        void cloudStore.refreshDetails();
      }
      settingsWasOpen.current = settingsOpen;
    }, [settingsOpen]);

    React.useEffect(() => {
      if (selectedAction !== null && !actions.some((a) => a?.options?.id === selectedAction)) {
        setSelectedAction(null);
      }
    }, [actions, selectedAction]);

    const closeAction = React.useCallback(() => {
      setSelectedAction(null);
      triggerRef.current?.focus?.();
    }, []);

    const { label: displayName, avatarText, dotState } = launcherDisplayMeta(state, t);
    const hasCloudBridge = cloudStore.isAvailable();

    const triggerButton = h(
      'button',
      {
        ref: triggerRef,
        type: 'button',
        className: 'dshc-launcherTrigger',
        'data-collapsed': !wide,
        'data-signed-out': !state.signedIn,
        'aria-haspopup': 'menu',
        'aria-expanded': menuOpen,
        'aria-label': t('launcher.menu'),
        'data-cloud-launcher': state.signedIn ? 'signed-in' : 'signed-out',
        onClick: () => setMenuOpen((prev) => !prev),
      },
      state.signedIn
        ? h('span', { className: 'dshc-avatar', 'aria-hidden': 'true' }, avatarText)
        : h(IconSettingsOutlineMedium, { size: 16 }),
      wide ? h('span', { className: 'dshc-launcherLabel' }, displayName) : null,
      wide && state.signedIn ? h(StateDot, { state: dotState }) : null,
    );

    const menuItems = buildLauncherMenuItems({
      actions,
      locale,
      settingsShortcut,
      hasCloudBridge,
      state,
      t,
    });

    const handleSelect = (id) => {
      setMenuOpen(false);
      if (id === 'settings') {
        triggerRef.current?.focus?.();
        openSettings();
      } else if (typeof id === 'string' && id.startsWith('action:')) {
        setSelectedAction(id.slice('action:'.length));
      } else if (id === 'signin') {
        void cloudStore.signInOAuth();
      } else if (id === 'signout') {
        void cloudStore.signOut();
      }
    };

    return h(
      'div',
      {
        className: wide ? 'dshc-launcherLayer' : 'dshc-launcherLayer dshc-launcherRail',
        'data-inset': state.signedIn && wide,
      },
      h(Menu, {
        open: menuOpen,
        side: 'top',
        portal: true,
        autoFocus: true,
        className: wide ? 'dshc-launcherLayer' : 'dshc-launcherLayer dshc-launcherRail',
        anchor: triggerButton,
        items: menuItems,
        onClose: () => setMenuOpen(false),
        onSelect: handleSelect,
      }),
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
    const devStateName = deviceStateNameOf(state);
    const noticeKey = devStateName === 'foreign'
      ? 'launcher.noticeForeign'
      : devStateName === 'tombstone'
        ? 'launcher.noticeTombstone'
        : devStateName === 'broken'
          ? 'launcher.noticeBroken'
          : devStateName === 'orphaned'
            ? 'launcher.noticeOrphaned'
            : '';
    if (!noticeKey) return null;
    return h(
      'button',
      {
        type: 'button',
        className: 'dshc-noticeCard',
        role: 'status',
        'data-cloud-notice': devStateName,
        onClick: () => openSettings('account'),
      },
      h(StateDot, { state: 'error' }),
      h('span', null, t(noticeKey)),
    );
  };
}

export { NS };
