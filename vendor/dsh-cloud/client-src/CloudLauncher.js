/**
 * Sidebar dual-account launcher (`settings.launcher`) and notice banner (`settings.notice`).
 *
 * - Signed out (neither Wisle nor DeepSeek): renders `IconSettingsOutlineMedium` + Settings label.
 * - Signed in (Wisle and/or DeepSeek): renders 24px circular avatar + display name (Wisle preferred).
 * - Menu preserves single `settings` entry invariant, restores focus to `triggerRef.current`,
 *   renders contributed `settings.launcher.action` entries, and routes account sign-in/management
 *   straight to `openSettings('account')`.
 */

import * as React from 'react';
import * as Primitives from '@deepseek-ai/dsh-client-ui-primitives';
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
const FALLBACK_DEEPSEEK_STATE = Object.freeze({
  available: false,
  signedIn: false,
  signingIn: false,
  profile: null,
  balance: null,
  avatar: null,
  busy: false,
  error: '',
});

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
function buildLauncherMenuItems({ actions, locale, settingsShortcut, hasCloudBridge, cloudState, deepseekState, t }) {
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

  const anySignedIn = Boolean(cloudState.signedIn || deepseekState.signedIn);
  const showAccountEntries = Boolean(hasCloudBridge || deepseekState.available || anySignedIn);
  if (!showAccountEntries) {
    return [settingsItem, ...actionItems];
  }

  const accountItems = [
    { type: 'separator', id: 'sep-account' },
    {
      id: 'account-open',
      label: anySignedIn ? t('launcher.accountManage') : t('launcher.accountSignIn'),
      icon: h(IconUserOutlineRegular, { size: 14 }),
    },
  ];
  if (cloudState.signedIn) {
    accountItems.push({
      id: 'signout-wisle',
      label: t('launcher.signOutWisle'),
      icon: h(IconUserOutlineRegular, { size: 14 }),
      disabled: Boolean(cloudState.busy),
    });
  }
  if (deepseekState.signedIn) {
    accountItems.push({
      id: 'signout-deepseek',
      label: t('launcher.signOutDeepSeek'),
      icon: h(IconUserOutlineRegular, { size: 14 }),
      disabled: Boolean(deepseekState.busy),
    });
  }

  return [settingsItem, ...actionItems, ...accountItems];
}

/**
 * Resolve signed-in visual identity across Wisle and DeepSeek accounts (Wisle preferred).
 * @param {Record<string, any>} cloudState
 * @param {Record<string, any>} deepseekState
 * @param {Function} t
 */
function resolveLauncherIdentity(cloudState, deepseekState, t) {
  if (cloudState.signedIn) {
    const user = cloudState.user || {};
    const displayName = user.displayName || user.username || user.email || user.id || user.userId || t('launcher.account');
    const avatarUrl = typeof user.avatarUrl === 'string' && user.avatarUrl.trim() ? user.avatarUrl.trim() : '';
    const dotState = deviceStateNameOf(cloudState) === 'active' && cloudState.tunnelConnected ? 'done' : 'idle';
    return {
      source: 'wisle',
      signedIn: true,
      label: String(displayName),
      avatarUrl,
      avatarText: String(displayName).trim().slice(0, 1).toUpperCase() || 'W',
      dotState,
    };
  }
  if (deepseekState.signedIn) {
    const profile = deepseekState.profile || {};
    const displayName = profile.name || profile.contact || t('deepseek.title');
    const readyAvatar = deepseekState.avatar?.status === 'ready' ? deepseekState.avatar.url : '';
    return {
      source: 'deepseek',
      signedIn: true,
      label: String(displayName),
      avatarUrl: readyAvatar || '',
      avatarText: String(displayName).trim().slice(0, 1).toUpperCase() || 'D',
      dotState: null,
    };
  }
  return {
    source: 'none',
    signedIn: false,
    label: t('launcher.settings'),
    avatarUrl: '',
    avatarText: '',
    dotState: null,
  };
}

/**
 * Render the 24px circular launcher avatar for the active identity.
 * @param {Record<string, any>} props
 */
function LauncherAvatar({ identity, imgFailed, onImgError, onDeepSeekAvatarError }) {
  const isDeepSeek = identity.source === 'deepseek';
  const className = isDeepSeek ? 'dshc-avatar dshc-avatarDeepSeek' : 'dshc-avatar';
  if (identity.avatarUrl && !imgFailed) {
    return h(
      'span',
      { className, 'aria-hidden': 'true' },
      h('img', {
        className: 'dshc-avatarImg',
        src: identity.avatarUrl,
        alt: '',
        referrerPolicy: 'no-referrer',
        onError: () => {
          onImgError();
          if (isDeepSeek) onDeepSeekAvatarError?.();
        },
      }),
    );
  }
  const FishLogo = Primitives.FishLogo;
  const isComponentType = (comp) => typeof comp === 'function' || (typeof comp === 'object' && comp !== null && '$$typeof' in comp);
  if (isDeepSeek && isComponentType(FishLogo) && (!identity.avatarText || identity.avatarText === '深')) {
    return h('span', { className, 'aria-hidden': 'true' }, h(FishLogo, { size: 14 }));
  }
  return h('span', { className, 'aria-hidden': 'true' }, identity.avatarText);
}

/**
 * Create the `settings.launcher` component bound to Wisle + DeepSeek stores.
 * @param {{ slots: any, locale: any, cloudStore: any, useCloudState: () => Record<string, any>, deepseekStore?: any, useDeepSeekState?: () => Record<string, any> }} deps
 */
export function createCloudLauncher({
  slots,
  locale: localeService,
  cloudStore,
  useCloudState,
  deepseekStore = null,
  useDeepSeekState = null,
}) {
  /**
   * @param {{ wide?: boolean, settingsOpen?: boolean, settingsShortcut?: { keys: readonly string[], aria?: string }, openSettings: (sectionId?: string) => void, renderSlot: Function, t: Function }} props
   */
  return function CloudLauncher(props) {
    const { wide = true, settingsOpen = false, settingsShortcut, openSettings, renderSlot, t } = props;
    const cloudState = useCloudState();
    const deepseekState = typeof useDeepSeekState === 'function' ? useDeepSeekState() : FALLBACK_DEEPSEEK_STATE;
    const { entries: actions, locale } = useLauncherActions(slots, localeService);
    const [menuOpen, setMenuOpen] = React.useState(false);
    const [selectedAction, setSelectedAction] = React.useState(/** @type {string | null} */ (null));
    const [imgFailed, setImgFailed] = React.useState(false);
    const triggerRef = React.useRef(/** @type {HTMLButtonElement | null} */ (null));
    const settingsWasOpen = React.useRef(false);

    React.useEffect(() => {
      if (settingsOpen && !settingsWasOpen.current) {
        void cloudStore.refreshDetails();
        void deepseekStore?.refresh?.();
      }
      settingsWasOpen.current = settingsOpen;
    }, [settingsOpen]);

    React.useEffect(() => {
      if (selectedAction !== null && !actions.some((a) => a?.options?.id === selectedAction)) {
        setSelectedAction(null);
      }
    }, [actions, selectedAction]);

    const identity = resolveLauncherIdentity(cloudState, deepseekState, t);

    React.useEffect(() => {
      setImgFailed(false);
    }, [identity.avatarUrl, identity.source]);

    const closeAction = React.useCallback(() => {
      setSelectedAction(null);
      triggerRef.current?.focus?.();
    }, []);

    const hasCloudBridge = cloudStore.isAvailable();

    const triggerButton = h(
      'button',
      {
        ref: triggerRef,
        type: 'button',
        className: 'dshc-launcherTrigger',
        'data-collapsed': !wide,
        'data-signed-out': !identity.signedIn,
        'data-launcher-source': identity.source,
        'aria-haspopup': 'menu',
        'aria-expanded': menuOpen,
        'aria-label': t('launcher.menu'),
        'data-cloud-launcher': identity.signedIn ? 'signed-in' : 'signed-out',
        onClick: () => setMenuOpen((prev) => !prev),
      },
      identity.signedIn
        ? h(LauncherAvatar, {
          identity,
          imgFailed,
          onImgError: () => setImgFailed(true),
          onDeepSeekAvatarError: () => deepseekStore?.avatarFailed?.(),
        })
        : h(IconSettingsOutlineMedium, { size: 16 }),
      wide ? h('span', { className: 'dshc-launcherLabel' }, identity.label) : null,
      wide && identity.dotState ? h(StateDot, { state: identity.dotState }) : null,
    );

    const menuItems = buildLauncherMenuItems({
      actions,
      locale,
      settingsShortcut,
      hasCloudBridge,
      cloudState,
      deepseekState,
      t,
    });

    const handleSelect = (id) => {
      setMenuOpen(false);
      if (id === 'settings') {
        triggerRef.current?.focus?.();
        openSettings();
      } else if (id === 'account-open') {
        triggerRef.current?.focus?.();
        openSettings('account');
      } else if (typeof id === 'string' && id.startsWith('action:')) {
        setSelectedAction(id.slice('action:'.length));
      } else if (id === 'signout-wisle') {
        void cloudStore.signOut();
      } else if (id === 'signout-deepseek') {
        void deepseekStore?.signOut?.();
      }
    };

    return h(
      'div',
      {
        className: wide ? 'dshc-launcherLayer' : 'dshc-launcherLayer dshc-launcherRail',
        'data-inset': identity.signedIn && wide,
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
