'use strict';

/**
 * Main-process IPC bridge mounting the 30 `shell:cloud-*` invoke
 * channels via `registerChannel` and pushing `shell:cloud-state-changed`
 * events to the primary Harness renderer.
 */

const { createCloudError } = require('./crypto-envelope');

/**
 * @param {any} cloudRuntime
 * @returns {any}
 */
function requireRuntime(cloudRuntime) {
  if (!cloudRuntime) {
    throw createCloudError('CLOUD_RUNTIME_UNAVAILABLE', 'Cloud runtime is not initialized');
  }
  return cloudRuntime;
}

/**
 * Mount all `shell:cloud-*` IPC channels on `registerChannel` and
 * forward `cloudRuntime.onStateChanged` snapshots to `getHarnessWebContents()`.
 * @param {{
 *   cloudRuntime: any,
 *   registerChannel: (spec: { channel: string, handler: (...args: any[]) => any }) => void,
 *   getHarnessWebContents?: () => { isDestroyed?: () => boolean, send: (channel: string, payload: any) => void } | null,
 * }} options
 * @returns {() => void} Unsubscribe handler
 */
function registerCloudIpc(options) {
  const { cloudRuntime, registerChannel, getHarnessWebContents } = options;

  registerChannel({
    channel: 'shell:cloud-get-state',
    handler: async () => requireRuntime(cloudRuntime).getState(),
  });
  registerChannel({
    channel: 'shell:cloud-set-server',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).setServer(payload),
  });
  registerChannel({
    channel: 'shell:cloud-sign-in-oauth',
    handler: async (_event, opts) => requireRuntime(cloudRuntime).signInOAuth(opts || {}),
  });
  registerChannel({
    channel: 'shell:cloud-cancel-sign-in',
    handler: async () => requireRuntime(cloudRuntime).cancelSignIn(),
  });
  registerChannel({
    channel: 'shell:cloud-sign-in-password',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).signInPassword(payload),
  });
  registerChannel({
    channel: 'shell:cloud-sign-out',
    handler: async () => requireRuntime(cloudRuntime).signOut(),
  });
  registerChannel({
    channel: 'shell:cloud-confirm-foreign-device',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).confirmForeignDevice(payload),
  });
  registerChannel({
    channel: 'shell:cloud-list-devices',
    handler: async (_event, opts) => requireRuntime(cloudRuntime).listDevices(opts || {}),
  });
  registerChannel({
    channel: 'shell:cloud-revoke-device',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).revokeDevice(payload),
  });
  registerChannel({
    channel: 'shell:cloud-set-trust-mode',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).setTrustMode(payload),
  });
  registerChannel({
    channel: 'shell:cloud-grant-standing',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).grantStanding(payload),
  });
  registerChannel({
    channel: 'shell:cloud-revoke-standing',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).revokeStanding(payload),
  });
  registerChannel({
    channel: 'shell:cloud-credential-sync-list',
    handler: async (_event, opts) => requireRuntime(cloudRuntime).listSyncedCredentials(opts || {}),
  });
  registerChannel({
    channel: 'shell:cloud-credential-sync-set',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).setCredentialSync(payload),
  });
  registerChannel({
    channel: 'shell:cloud-credential-routing-set',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).setModelRouting(payload),
  });
  registerChannel({
    channel: 'shell:cloud-handoff-to-local',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).handoffToLocal(payload),
  });
  registerChannel({
    channel: 'shell:cloud-handoff-to-cloud',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).handoffToCloud(payload),
  });
  registerChannel({
    channel: 'shell:cloud-auth-providers',
    handler: async (_event, opts) => requireRuntime(cloudRuntime).listAuthProviders(opts || {}),
  });
  registerChannel({
    channel: 'shell:cloud-sign-in-external',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).signInExternalOAuth(payload),
  });
  registerChannel({
    channel: 'shell:cloud-billing-summary',
    handler: async (_event, opts) => requireRuntime(cloudRuntime).getBillingSummary(opts || {}),
  });
  registerChannel({
    channel: 'shell:cloud-subscription-redeem',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).redeemSubscriptionCode(payload),
  });
  registerChannel({
    channel: 'shell:cloud-space-sandbox-config',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).setSpaceSandboxConfig(payload),
  });
  registerChannel({
    channel: 'shell:cloud-session-export',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).exportSessionToCloud(payload),
  });
  registerChannel({
    channel: 'shell:cloud-session-import',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).importSessionFromCloud(payload),
  });
  registerChannel({
    channel: 'shell:cloud-linked-servers-list',
    handler: async () => requireRuntime(cloudRuntime).listLinkedServers(),
  });
  registerChannel({
    channel: 'shell:cloud-linked-server-create',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).createLinkedServer(payload),
  });
  registerChannel({
    channel: 'shell:cloud-linked-server-update',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).updateLinkedServer(payload),
  });
  registerChannel({
    channel: 'shell:cloud-linked-server-rotate-secret',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).rotateLinkedServerSecret(payload),
  });
  registerChannel({
    channel: 'shell:cloud-linked-server-delete',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).deleteLinkedServer(payload),
  });
  registerChannel({
    channel: 'shell:cloud-linked-server-switch',
    handler: async (_event, payload) => requireRuntime(cloudRuntime).switchLinkedServer(payload),
  });

  if (cloudRuntime && typeof cloudRuntime.onStateChanged === 'function') {
    return cloudRuntime.onStateChanged((/** @type {any} */ snapshot) => {
      const target = typeof getHarnessWebContents === 'function' ? getHarnessWebContents() : null;
      if (!target || (typeof target.isDestroyed === 'function' && target.isDestroyed())) return;
      target.send('shell:cloud-state-changed', snapshot);
    });
  }
  return () => {};
}

module.exports = { registerCloudIpc };
