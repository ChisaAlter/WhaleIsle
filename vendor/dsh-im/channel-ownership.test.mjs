import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  CHANNEL_OWNERSHIP_MODES,
  ChannelOwnershipError,
  ChannelOwnershipStore,
  assertChannelStartOwnership,
  evaluateChannelStartOwnership,
  validateAtomicHandoff,
} from './src/channels/shared/channel-ownership.mjs';
import { TelegramRuntime } from './src/channels/telegram/telegram-runtime.mjs';
import { DiscordRuntime } from './src/channels/discord/discord-runtime.mjs';
import { WeixinRuntime } from './src/channels/weixin/weixin-runtime.mjs';
import { FeishuRuntime } from './src/channels/feishu/feishu-runtime.mjs';
import { DingtalkRuntime } from './src/channels/dingtalk/dingtalk-runtime.mjs';
import { QqRuntime } from './src/channels/qq/qq-runtime.mjs';
import { WecomRuntime } from './src/channels/wecom/wecom-runtime.mjs';
import { SlackRuntime } from './src/channels/slack/slack-runtime.mjs';
import { WhatsappRuntime } from './src/channels/whatsapp/whatsapp-runtime.mjs';
import { WhatsappController } from './src/channels/whatsapp/whatsapp-controller.mjs';

function noopLogger() {
  return { info() {}, warn() {}, error() {}, debug() {} };
}

test('channel-ownership contract refuses hosted-in-cloud channels locally with structured refusal and transport details', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-im-own-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const storePath = join(dir, 'integrations', 'dsh-im', 'channel-ownership.json');
  const store = await new ChannelOwnershipStore({ path: storePath }).load();

  // Default is local -> allowed on local runtime, denied on cloud runtime
  const defaultLocal = await evaluateChannelStartOwnership({
    channel: 'feishu',
    botId: 'feishu-1',
    ownershipStore: store,
    runtimeMode: 'local',
  });
  assert.equal(defaultLocal.allowed, true);
  assert.equal(defaultLocal.ownershipMode, CHANNEL_OWNERSHIP_MODES.LOCAL);

  const localOwnedOnCloud = await evaluateChannelStartOwnership({
    channel: 'feishu',
    botId: 'feishu-1',
    ownershipStore: store,
    runtimeMode: 'cloud',
  });
  assert.equal(localOwnedOnCloud.allowed, false);
  assert.equal(localOwnedOnCloud.code, 'channel-owned-locally');

  // Mark feishu-1 as hosted-in-cloud and persist across reload
  await store.markHostedInCloud({
    channel: 'feishu',
    botId: 'feishu-1',
    ownerInstanceId: 'cloud-space-42',
  });
  const reloaded = await new ChannelOwnershipStore({ path: storePath }).load();
  const refusal = await evaluateChannelStartOwnership({
    channel: 'feishu',
    botId: 'feishu-1',
    ownershipStore: reloaded,
    runtimeMode: 'local',
  });
  assert.equal(refusal.allowed, false);
  assert.equal(refusal.code, 'channel-hosted-in-cloud');
  assert.equal(refusal.reason, 'hosted-in-cloud');
  assert.equal(refusal.transport, 'outbound-websocket');
  assert.equal(refusal.ownershipMode, 'hosted-in-cloud');
  assert.equal(refusal.ownerInstanceId, 'cloud-space-42');

  await assert.rejects(
    assertChannelStartOwnership({
      channel: 'telegram',
      botId: 'tg-1',
      ownership: 'hosted-in-cloud',
      runtimeMode: 'local',
    }),
    (err) => err instanceof ChannelOwnershipError
      && err.code === 'channel-hosted-in-cloud'
      && err.details.transport === 'long-polling',
  );
});

test('all 9 channel runtimes refuse to start duplicate WS / long-polling / WhatsApp sessions when marked hosted-in-cloud', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-im-rt-own-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const store = await new ChannelOwnershipStore({ path: join(dir, 'ownership.json') }).load();
  for (const [channel, botId] of [
    ['feishu', 'fs-1'],
    ['dingtalk', 'dt-1'],
    ['wecom', 'wc-1'],
    ['qq', 'qq-1'],
    ['slack', 'sl-1'],
    ['discord', 'dc-1'],
    ['weixin', 'wx-1'],
    ['telegram', 'tg-1'],
    ['whatsapp', 'wa-1'],
  ]) {
    await store.markHostedInCloud({ channel, botId, ownerInstanceId: 'cloud-pod-1' });
  }

  let sideEffects = 0;
  const harness = {
    ensureRunning: async () => {
      sideEffects += 1;
      throw new Error('harness.ensureRunning must not run when hosted-in-cloud');
    },
  };
  const state = {
    hasSeen: () => false,
    sessionIdFor: () => null,
    getUpdatesBuf: () => '',
    pendingSenders: () => [],
  };
  const logger = noopLogger();

  const runtimes = [
    ['feishu', 'outbound-websocket', new FeishuRuntime({
      lark: {
        Domain: { Feishu: 'feishu', Lark: 'lark' },
        Client: class { constructor() { sideEffects += 1; } },
        WSClient: class { constructor() { sideEffects += 1; } },
      },
      botId: 'fs-1',
      appId: 'cli_1',
      appSecret: 'sec_1',
      ownerOpenIds: ['ou_1'],
      harness,
      state,
      outboundBridge: null,
      ownershipStore: store,
      logger,
    })],
    ['dingtalk', 'outbound-websocket', new DingtalkRuntime({
      config: { botId: 'dt-1', clientId: 'cid' },
      clientSecret: 'csec',
      harness,
      state,
      outboundBridge: null,
      ownershipStore: store,
      streamFactory: async () => { sideEffects += 1; return {}; },
      logger,
    })],
    ['wecom', 'outbound-websocket', new WecomRuntime({
      config: { botId: 'wc-1', remoteBotId: 'r1' },
      secret: 'wsec',
      harness,
      state,
      outboundBridge: null,
      ownershipStore: store,
      createClient: () => { sideEffects += 1; return {}; },
      logger,
    })],
    ['qq', 'outbound-websocket', new QqRuntime({
      config: { botId: 'qq-1', appId: 'app1' },
      appSecret: 'qsec',
      harness,
      state,
      outboundBridge: null,
      ownershipStore: store,
      createBot: () => { sideEffects += 1; return {}; },
      logger,
    })],
    ['slack', 'outbound-websocket', new SlackRuntime({
      config: { botId: 'sl-1', platformId: 'T1:U1' },
      botToken: 'xoxb',
      appToken: 'xapp',
      harness,
      state,
      outboundBridge: null,
      ownershipStore: store,
      createApi: () => ({ authTest: async () => { sideEffects += 1; return {}; } }),
      createWebSocket: () => { sideEffects += 1; return {}; },
      logger,
    })],
    ['discord', 'outbound-websocket', new DiscordRuntime({
      config: { botId: 'dc-1', platformId: '123' },
      token: 'dtoken',
      harness,
      state,
      outboundBridge: null,
      ownershipStore: store,
      createApi: () => ({ getCurrentUser: async () => { sideEffects += 1; return {}; } }),
      createWebSocket: () => { sideEffects += 1; return {}; },
      logger,
    })],
    ['weixin', 'long-polling', new WeixinRuntime({
      api: {
        notifyStart: async () => { sideEffects += 1; },
        getUpdates: async () => { sideEffects += 1; },
      },
      config: { botId: 'wx-1', baseUrl: 'https://ilink.invalid' },
      token: 'wxtoken',
      harness,
      state,
      outboundBridge: null,
      ownershipStore: store,
      logger,
    })],
    ['telegram', 'long-polling', new TelegramRuntime({
      config: { botId: 'tg-1', platformId: '123' },
      token: 'tgtoken',
      harness,
      state,
      outboundBridge: null,
      ownershipStore: store,
      createApi: () => ({ getMe: async () => { sideEffects += 1; return {}; } }),
      logger,
    })],
    ['whatsapp', 'whatsapp-multidevice', new WhatsappRuntime({
      config: { botId: 'wa-1', accountJid: '8613800001111@s.whatsapp.net' },
      authDir: join(dir, 'wa-auth-1'),
      harness,
      state,
      outboundBridge: null,
      ownershipStore: store,
      createSession: async () => { sideEffects += 1; return {}; },
      logger,
    })],
  ];

  for (const [channel, transport, runtime] of runtimes) {
    await assert.rejects(
      runtime.start(),
      (err) => err instanceof ChannelOwnershipError
        && err.code === 'channel-hosted-in-cloud'
        && err.details.channel === channel
        && err.details.transport === transport,
    );
    assert.equal(runtime.status.ready, false);
    assert.equal(runtime.status.ownershipRefusal?.code, 'channel-hosted-in-cloud');
  }
  assert.equal(sideEffects, 0, 'hosted-in-cloud refusal must occur before any WS/polling/session/harness side effects');
});

test('atomic handoff enforces source drain, CAS generation, and strictly forbids WhatsApp authDir copying / dual-active', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-im-wa-handoff-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const localAuthDir = join(dir, 'local-auth');
  const copiedAuthDir = join(dir, 'copied-auth');
  await mkdir(localAuthDir, { recursive: true });
  await writeFile(join(localAuthDir, 'creds.json'), JSON.stringify({
    me: { id: '8613800001111:1@s.whatsapp.net' },
    noiseKey: { public: 'pub-noise-1' },
    signedIdentityKey: { public: 'pub-id-1' },
  }));
  await cp(localAuthDir, copiedAuthDir, { recursive: true });

  const store = await new ChannelOwnershipStore({ path: join(dir, 'ownership.json') }).load();

  // 1. WhatsApp copy strategy is strictly forbidden
  assert.throws(
    () => validateAtomicHandoff({
      channel: 'whatsapp',
      botId: 'wa-1',
      toMode: 'hosted-in-cloud',
      sourceStopped: true,
      whatsappAuthMode: 'copy',
      sourceAuthDir: localAuthDir,
      targetAuthDir: copiedAuthDir,
    }),
    (err) => err instanceof ChannelOwnershipError && err.code === 'whatsapp-authdir-copy-forbidden',
  );

  // 2. Handoff requires sourceStopped=true
  await assert.rejects(
    store.beginHandoff({
      channel: 'whatsapp',
      botId: 'wa-1',
      toMode: 'hosted-in-cloud',
      toInstanceId: 'cloud-pod-2',
      sourceStopped: false,
      whatsappAuthMode: 'exclusive-move',
      sourceAuthDir: localAuthDir,
      targetAuthDir: join(dir, 'cloud-auth'),
    }),
    (err) => err instanceof ChannelOwnershipError && err.code === 'ownership-source-not-stopped',
  );

  // 3. Begin handoff -> blocks BOTH local and cloud while in-flight
  const prepared = await store.beginHandoff({
    channel: 'whatsapp',
    botId: 'wa-1',
    toMode: 'hosted-in-cloud',
    toInstanceId: 'cloud-pod-2',
    expectedGeneration: 0,
    sourceStopped: true,
    whatsappAuthMode: 'exclusive-move',
    sourceAuthDir: localAuthDir,
    targetAuthDir: join(dir, 'cloud-auth'),
  });
  assert.ok(prepared.handoffId);

  const pendingLocal = await evaluateChannelStartOwnership({
    channel: 'whatsapp',
    botId: 'wa-1',
    authDir: localAuthDir,
    ownershipStore: store,
    runtimeMode: 'local',
  });
  assert.equal(pendingLocal.allowed, false);
  assert.equal(pendingLocal.code, 'ownership-handoff-pending');

  // 4. Concurrent beginHandoff while in-flight fails with ownership-handoff-pending
  await assert.rejects(
    store.beginHandoff({
      channel: 'whatsapp',
      botId: 'wa-1',
      toMode: 'hosted-in-cloud',
      toInstanceId: 'cloud-pod-3',
      expectedGeneration: 0,
      sourceStopped: true,
      whatsappAuthMode: 'relink',
    }),
    (err) => err instanceof ChannelOwnershipError && err.code === 'ownership-handoff-pending',
  );

  // 5. Commit handoff fences sourceAuthDir and blocks local start on both original and copied authDir!
  const committed = await store.commitHandoff({
    channel: 'whatsapp',
    botId: 'wa-1',
    handoffId: prepared.handoffId,
    sourceStopped: true,
    whatsappAuthMode: 'exclusive-move',
    sourceAuthDir: localAuthDir,
    targetAuthDir: join(dir, 'cloud-auth'),
  });
  assert.equal(committed.mode, 'hosted-in-cloud');
  assert.equal(committed.generation, 1);

  // 6. Stale CAS generation after commit fails with ownership-handoff-conflict
  await assert.rejects(
    store.beginHandoff({
      channel: 'whatsapp',
      botId: 'wa-1',
      toMode: 'local',
      expectedGeneration: 0,
      sourceStopped: true,
      whatsappAuthMode: 'relink',
    }),
    (err) => err instanceof ChannelOwnershipError && err.code === 'ownership-handoff-conflict',
  );

  // 7. Abort handoff restores prior state cleanly
  const handoff2 = await store.beginHandoff({
    channel: 'feishu',
    botId: 'fs-abort-test',
    toMode: 'hosted-in-cloud',
    toInstanceId: 'cloud-pod-9',
    expectedGeneration: 0,
    sourceStopped: true,
  });
  const aborted = await store.abortHandoff({
    channel: 'feishu',
    botId: 'fs-abort-test',
    handoffId: handoff2.handoffId,
  });
  assert.equal(aborted.mode, 'local');
  assert.equal(aborted.handoffState, 'aborted');

  // Even WITHOUT passing ownershipStore, sourceAuthDir now has a durable fence preventing local restart
  const fencedCheck = await evaluateChannelStartOwnership({
    channel: 'whatsapp',
    botId: 'wa-1',
    authDir: localAuthDir,
    runtimeMode: 'local',
  });
  assert.equal(fencedCheck.allowed, false);
  assert.equal(fencedCheck.code, 'whatsapp-authdir-dual-active');

  // A copied authDir (with same WhatsApp creds.json fingerprint) is ALSO caught against ownershipStore!
  const copiedCheck = await evaluateChannelStartOwnership({
    channel: 'whatsapp',
    botId: 'wa-other-copy',
    authDir: copiedAuthDir,
    ownershipStore: store,
    runtimeMode: 'local',
  });
  assert.equal(copiedCheck.allowed, false);
  assert.equal(copiedCheck.code, 'whatsapp-authdir-dual-active');

  // WhatsappController also preserves structured refusal code on initialize
  const controller = new WhatsappController({
    configStore: {
      list: () => [{ botId: 'wa-1', accountJid: '8613800001111@s.whatsapp.net', authDirectory: '11111111-1111-1111-1111-111111111111', name: 'WA' }],
      get: () => null,
      save: async (c) => c,
      remove: async () => null,
    },
    authPath: () => localAuthDir,
    createSession: async () => { throw new Error('must not open Baileys session'); },
    createRuntime: ({ config, authDir }) => new WhatsappRuntime({
      config,
      authDir,
      harness: { ensureRunning: async () => { throw new Error('must not ensureRunning'); } },
      state: {},
      outboundBridge: null,
      ownershipStore: store,
      createSession: async () => { throw new Error('must not create session'); },
      logger: noopLogger(),
    }),
    logger: noopLogger(),
  });
  const status = await controller.initialize();
  assert.equal(status.bots[0].error?.code, 'channel-hosted-in-cloud');
});
