/**
 * Wisle Cloud (`dsh-cloud`) browser client plugin entrypoint.
 */

import * as React from 'react';
import { NS, en, zh } from './locales.js';
import { installCloudStyles } from './styles.js';
import { createCloudStore } from './cloud-store.js';
import { createDeepSeekAccountStore } from './deepseek-account-store.js';
import { bootstrapCloudMultiplexer } from './multiplexer-boot.js';
import { createCloudLauncher, createCloudNotices } from './CloudLauncher.js';
import { createCloudAccountSection } from './CloudAccountSection.js';
import { createModelSyncExtras, createCloudModelRoutingFooter } from './ModelSyncExtras.js';
import {
  createHeroTargetSelector,
  createSessionHandoffActions,
  createSessionRowBadge,
} from './HybridExecutionUi.js';

export const name = 'dsh-cloud';
export const inject = ['slots', 'locale'];

/**
 * Check whether a slot key already carries a spec declaration (shadow-safe registration).
 * @param {any} slots
 * @param {string} key
 * @returns {boolean}
 */
function hasSlotSpec(slots, key) {
  if (!slots) return false;
  if (typeof slots.specDynamic === 'function') return Boolean(slots.specDynamic(key));
  if (typeof slots.spec === 'function') return Boolean(slots.spec(key));
  return false;
}

function safeGetService(target, key) {
  try {
    return typeof target?.get === 'function' ? target.get(key) : null;
  } catch {
    return null;
  }
}

/**
 * Wire `dsh-cloud` slots, locale dictionaries, styles, dual-account stores, and multiplexer bootstrap onto Cordis client `ctx`.
 * @param {any} ctx
 */
export function apply(ctx) {
  const cloudStore = createCloudStore();
  const deepseekStore = createDeepSeekAccountStore({ ctx });
  const useCloudState = () => React.useSyncExternalStore(cloudStore.subscribe, cloudStore.getSnapshot, cloudStore.getSnapshot);
  const useDeepSeekState = () => React.useSyncExternalStore(deepseekStore.subscribe, deepseekStore.getSnapshot, deepseekStore.getSnapshot);

  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-cloud: dictionaries');
  ctx.effect(installCloudStyles, 'dsh-cloud: styles');

  let injectedConnection = null;
  let injectedSessions = null;
  let injectedUiWorkspace = null;
  let injectedWorkspaces = null;
  const t = ctx.locale.bind(NS);
  const muxBridge = bootstrapCloudMultiplexer({
    cloudStore,
    connection: safeGetService(ctx, 'connection'),
    getConnection: () => injectedConnection || safeGetService(ctx, 'connection'),
  });

  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], (scope) => {
      scope.effect(() => {
        injectedConnection = scope.connection || safeGetService(scope, 'connection');
        void muxBridge.sync();
        return () => { injectedConnection = null; };
      }, 'dsh-cloud: connection');
    });
    ctx.inject(['sessions'], (scope) => {
      scope.effect(() => {
        injectedSessions = scope.sessions || safeGetService(scope, 'sessions');
        return () => { injectedSessions = null; };
      }, 'dsh-cloud: sessions');
    });
    ctx.inject(['uiWorkspace'], (scope) => {
      scope.effect(() => {
        injectedUiWorkspace = scope.uiWorkspace || safeGetService(scope, 'uiWorkspace');
        return () => { injectedUiWorkspace = null; };
      }, 'dsh-cloud: uiWorkspace');
    });
    ctx.inject(['workspaces'], (scope) => {
      scope.effect(() => {
        injectedWorkspaces = scope.workspaces || safeGetService(scope, 'workspaces');
        return () => { injectedWorkspaces = null; };
      }, 'dsh-cloud: workspaces');
    });
    ctx.inject(['accountUi'], (scope) => {
      scope.effect(() => deepseekStore.bindAccountUi(scope.accountUi || safeGetService(scope, 'accountUi')), 'dsh-cloud: accountUi');
    });
    ctx.inject(['remote', 'remote.account'], (scope) => {
      scope.effect(() => deepseekStore.bindRemoteAccount(scope.remote?.account || safeGetService(scope, 'remote.account')), 'dsh-cloud: remote.account');
    });
    ctx.inject(['theme'], (scope) => {
      scope.effect(() => deepseekStore.bindTheme(scope.theme || safeGetService(scope, 'theme')), 'dsh-cloud: theme');
    });
  }

  ctx.effect(() => {
    const stopDeepSeek = deepseekStore.start();
    void cloudStore.start().then(() => muxBridge.sync());
    return () => {
      stopDeepSeek?.();
      deepseekStore.dispose();
      muxBridge.dispose();
      cloudStore.dispose();
    };
  }, 'dsh-cloud: dual account stores and multiplexer');

  const CloudLauncher = createCloudLauncher({
    slots: ctx.slots,
    locale: ctx.locale,
    cloudStore,
    useCloudState,
    deepseekStore,
    useDeepSeekState,
  });
  const CloudNotices = createCloudNotices({ useCloudState });
  const CloudAccountSection = createCloudAccountSection({
    cloudStore,
    useCloudState,
    deepseekStore,
    useDeepSeekState,
  });
  const ModelSyncExtras = createModelSyncExtras({ cloudStore, useCloudState });
  const CloudModelRoutingFooter = createCloudModelRoutingFooter({ cloudStore, useCloudState });
  const CloudSessionRowBadge = createSessionRowBadge({ useCloudState });
  const HeroTargetSelector = createHeroTargetSelector({
    cloudStore,
    useCloudState,
    getConnection: () => injectedConnection || safeGetService(ctx, 'connection'),
    getSessions: () => injectedSessions || safeGetService(ctx, 'sessions'),
    getUiWorkspace: () => injectedUiWorkspace || safeGetService(ctx, 'uiWorkspace'),
    getWorkspaces: () => injectedWorkspaces || safeGetService(ctx, 'workspaces'),
  });
  const CloudSessionHeaderActions = createSessionHandoffActions({ cloudStore, useCloudState });

  ctx.effect(() => ctx.slots.inject('settings.launcher', () => {
    const childDeclared = hasSlotSpec(ctx.slots, 'settings.launcher.action');
    return ctx.slots.register({
      name: 'settings.launcher',
      locale: NS,
      priority: -10,
      ...(childDeclared ? {} : { children: { 'settings.launcher.action': { kind: 'list', scope: 'root' } } }),
    }, CloudLauncher);
  }), 'dsh-cloud: settings.launcher');

  ctx.effect(() => ctx.slots.inject('settings.notice', () => ctx.slots.register({
    name: 'settings.notice',
    locale: NS,
    priority: -10,
  }, CloudNotices)), 'dsh-cloud: settings.notice');

  ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'account',
    order: -10,
    priority: -10,
    label: () => t('account.nav'),
    locale: NS,
  }, CloudAccountSection)), 'dsh-cloud: settings.section(account)');

  ctx.effect(() => ctx.slots.inject('settings.models.provider-card.extras', () => ctx.slots.register({
    name: 'settings.models.provider-card.extras',
    id: 'dsh-cloud-sync',
    order: 10,
    locale: NS,
  }, ModelSyncExtras)), 'dsh-cloud: provider-card extras');

  ctx.effect(() => ctx.slots.inject('settings.models.footer', () => ctx.slots.register({
    name: 'settings.models.footer',
    id: 'dsh-cloud-routing',
    order: 10,
    locale: NS,
  }, CloudModelRoutingFooter)), 'dsh-cloud: models footer routing');

  ctx.effect(() => ctx.slots.inject('sidebar.session.row.badge', () => ctx.slots.register({
    name: 'sidebar.session.row.badge',
    id: 'dsh-cloud-session-badge',
    order: 5,
    locale: NS,
  }, CloudSessionRowBadge)), 'dsh-cloud: sidebar session badge');

  ctx.effect(() => ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
    name: 'conversation.hero.options',
    id: 'dsh-cloud-target',
    order: 10,
    locale: NS,
  }, HeroTargetSelector)), 'dsh-cloud: conversation hero target');

  ctx.effect(() => ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions',
    id: 'dsh-cloud-handoff',
    order: 20,
    locale: NS,
  }, CloudSessionHeaderActions)), 'dsh-cloud: session header handoff');
}

export {
  NS,
  en,
  zh,
  createCloudStore,
  createDeepSeekAccountStore,
  bootstrapCloudMultiplexer,
  createCloudLauncher,
  createCloudNotices,
  createCloudAccountSection,
  createModelSyncExtras,
  createCloudModelRoutingFooter,
  createSessionRowBadge,
  createHeroTargetSelector,
  createSessionHandoffActions,
};
