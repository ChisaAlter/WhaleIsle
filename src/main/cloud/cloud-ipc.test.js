'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const { registerCloudIpc } = require('./cloud-ipc');

test('registerCloudIpc mounts all 30 shell:cloud-* invoke channels and forwards state-changed events', async () => {
  /** @type {Map<string, Function>} */
  const handlers = new Map();
  const emitter = new EventEmitter();
  /** @type {Array<{ channel: string, payload: any }>} */
  const sentEvents = [];
  /** @type {Array<{ name: string, arg: any }>} */
  const calls = [];

  const mockRuntime = {
    getState: async () => ({ signedIn: true }),
    setServer: async (/** @type {any} */ arg) => { calls.push({ name: 'setServer', arg }); return { ok: 1 }; },
    signInOAuth: async (/** @type {any} */ arg) => { calls.push({ name: 'signInOAuth', arg }); return { ok: 2 }; },
    cancelSignIn: async () => { calls.push({ name: 'cancelSignIn', arg: null }); return { ok: true }; },
    signInPassword: async (/** @type {any} */ arg) => { calls.push({ name: 'signInPassword', arg }); return { ok: 3 }; },
    signOut: async () => { calls.push({ name: 'signOut', arg: null }); return { ok: 4 }; },
    confirmForeignDevice: async (/** @type {any} */ arg) => { calls.push({ name: 'confirmForeignDevice', arg }); return { ok: 5 }; },
    listDevices: async (/** @type {any} */ arg) => { calls.push({ name: 'listDevices', arg }); return { ok: 6 }; },
    revokeDevice: async (/** @type {any} */ arg) => { calls.push({ name: 'revokeDevice', arg }); return { ok: 7 }; },
    setTrustMode: async (/** @type {any} */ arg) => { calls.push({ name: 'setTrustMode', arg }); return { ok: 8 }; },
    grantStanding: async (/** @type {any} */ arg) => { calls.push({ name: 'grantStanding', arg }); return { ok: 9 }; },
    revokeStanding: async (/** @type {any} */ arg) => { calls.push({ name: 'revokeStanding', arg }); return { ok: 10 }; },
    listSyncedCredentials: async (/** @type {any} */ arg) => { calls.push({ name: 'listSyncedCredentials', arg }); return { ok: 11 }; },
    setCredentialSync: async (/** @type {any} */ arg) => { calls.push({ name: 'setCredentialSync', arg }); return { ok: 12 }; },
    setModelRouting: async (/** @type {any} */ arg) => { calls.push({ name: 'setModelRouting', arg }); return { ok: 13 }; },
    handoffToLocal: async (/** @type {any} */ arg) => { calls.push({ name: 'handoffToLocal', arg }); return { ok: 14 }; },
    handoffToCloud: async (/** @type {any} */ arg) => { calls.push({ name: 'handoffToCloud', arg }); return { ok: 15 }; },
    listAuthProviders: async (/** @type {any} */ arg) => { calls.push({ name: 'listAuthProviders', arg }); return { ok: 16 }; },
    signInExternalOAuth: async (/** @type {any} */ arg) => { calls.push({ name: 'signInExternalOAuth', arg }); return { ok: 17 }; },
    getBillingSummary: async (/** @type {any} */ arg) => { calls.push({ name: 'getBillingSummary', arg }); return { ok: 18 }; },
    redeemSubscriptionCode: async (/** @type {any} */ arg) => { calls.push({ name: 'redeemSubscriptionCode', arg }); return { ok: 21 }; },
    setSpaceSandboxConfig: async (/** @type {any} */ arg) => { calls.push({ name: 'setSpaceSandboxConfig', arg }); return { ok: 22 }; },
    exportSessionToCloud: async (/** @type {any} */ arg) => { calls.push({ name: 'exportSessionToCloud', arg }); return { ok: 19 }; },
    importSessionFromCloud: async (/** @type {any} */ arg) => { calls.push({ name: 'importSessionFromCloud', arg }); return { ok: 20 }; },
    listLinkedServers: async (/** @type {any} */ arg) => { calls.push({ name: 'listLinkedServers', arg: arg ?? null }); return { ok: 23 }; },
    createLinkedServer: async (/** @type {any} */ arg) => { calls.push({ name: 'createLinkedServer', arg }); return { ok: 24 }; },
    updateLinkedServer: async (/** @type {any} */ arg) => { calls.push({ name: 'updateLinkedServer', arg }); return { ok: 25 }; },
    rotateLinkedServerSecret: async (/** @type {any} */ arg) => { calls.push({ name: 'rotateLinkedServerSecret', arg }); return { ok: 26 }; },
    deleteLinkedServer: async (/** @type {any} */ arg) => { calls.push({ name: 'deleteLinkedServer', arg }); return { ok: 27 }; },
    switchLinkedServer: async (/** @type {any} */ arg) => { calls.push({ name: 'switchLinkedServer', arg }); return { ok: 28 }; },
    onStateChanged: (/** @type {(s: any) => void} */ fn) => {
      emitter.on('state', fn);
      return () => emitter.off('state', fn);
    },
  };

  const unsubscribe = registerCloudIpc({
    cloudRuntime: mockRuntime,
    registerChannel: ({ channel, handler }) => handlers.set(channel, handler),
    getHarnessWebContents: () => ({
      isDestroyed: () => false,
      send: (channel, payload) => sentEvents.push({ channel, payload }),
    }),
  });

  const expectedChannels = [
    'shell:cloud-get-state',
    'shell:cloud-set-server',
    'shell:cloud-sign-in-oauth',
    'shell:cloud-cancel-sign-in',
    'shell:cloud-sign-in-password',
    'shell:cloud-sign-out',
    'shell:cloud-confirm-foreign-device',
    'shell:cloud-list-devices',
    'shell:cloud-revoke-device',
    'shell:cloud-set-trust-mode',
    'shell:cloud-grant-standing',
    'shell:cloud-revoke-standing',
    'shell:cloud-credential-sync-list',
    'shell:cloud-credential-sync-set',
    'shell:cloud-credential-routing-set',
    'shell:cloud-handoff-to-local',
    'shell:cloud-handoff-to-cloud',
    'shell:cloud-auth-providers',
    'shell:cloud-sign-in-external',
    'shell:cloud-billing-summary',
    'shell:cloud-subscription-redeem',
    'shell:cloud-space-sandbox-config',
    'shell:cloud-session-export',
    'shell:cloud-session-import',
    'shell:cloud-linked-servers-list',
    'shell:cloud-linked-server-create',
    'shell:cloud-linked-server-update',
    'shell:cloud-linked-server-rotate-secret',
    'shell:cloud-linked-server-delete',
    'shell:cloud-linked-server-switch',
  ];
  assert.deepEqual(Array.from(handlers.keys()), expectedChannels);

  assert.deepEqual(await handlers.get('shell:cloud-get-state')?.({}), { signedIn: true });
  await handlers.get('shell:cloud-set-server')?.({}, { mode: 'official' });
  await handlers.get('shell:cloud-sign-in-oauth')?.({}, undefined);
  await handlers.get('shell:cloud-cancel-sign-in')?.({});
  await handlers.get('shell:cloud-handoff-to-cloud')?.({}, { spaceId: 's', sessionId: 'c', sourceRepoPath: '/r' });
  await handlers.get('shell:cloud-auth-providers')?.({}, undefined);
  await handlers.get('shell:cloud-sign-in-external')?.({}, { provider: 'github', serverOrigin: 'https://cloud.example' });
  await handlers.get('shell:cloud-billing-summary')?.({}, { spaceId: 's' });
  await handlers.get('shell:cloud-subscription-redeem')?.({}, { code: 'WISLE-PRO-1234', spaceId: 's' });
  await handlers.get('shell:cloud-space-sandbox-config')?.({}, { spaceId: 's', machineSize: 'm_2c4g' });
  await handlers.get('shell:cloud-session-export')?.({}, { sessionId: 'ses_1' });
  await handlers.get('shell:cloud-session-import')?.({}, { sessionId: 'ses_cloud' });
  await handlers.get('shell:cloud-linked-servers-list')?.({}, undefined);
  await handlers.get('shell:cloud-linked-server-create')?.({}, { name: 'My VPS', serverOrigin: 'https://vps.example' });
  await handlers.get('shell:cloud-linked-server-update')?.({}, { id: 'ls_1', allowAnyWisleUser: true });
  await handlers.get('shell:cloud-linked-server-rotate-secret')?.({}, { id: 'ls_1' });
  await handlers.get('shell:cloud-linked-server-delete')?.({}, { id: 'ls_1' });
  await handlers.get('shell:cloud-linked-server-switch')?.({}, { mode: 'official' });
  assert.equal(calls.length, 17);

  emitter.emit('state', { signedIn: false });
  assert.deepEqual(sentEvents, [{ channel: 'shell:cloud-state-changed', payload: { signedIn: false } }]);

  unsubscribe();
  emitter.emit('state', { signedIn: true });
  assert.equal(sentEvents.length, 1);
});
