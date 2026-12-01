import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';

import {
  INTERNAL_SECRETS_KEY,
  storeInternalSecrets,
} from '../../dsh-shared/lib/internal-secret.mjs';
import {
  ABORTED_TEXT,
  DECLINED_TEXT,
  NON_OWNER_IM_REFUSAL_TEXT,
  UNATTENDED_REFUSAL_TEXT,
  confirmModelAction,
  refusalTextFor,
  showDesktopSecret,
} from '../lib/desktop-confirm.js';
import {
  NEEDS_YOU_PENDING_TEXT,
  createCloudConfirmationProvider,
  createDesktopConfirmationProvider,
  getConfirmationProvider,
  setConfirmationProvider,
  withConfirmationProvider,
} from '../lib/confirmation-provider.js';

function makeExec({ id = 'whale-resident', kind = 'user', rpcId = 'ui-1', speaker = null } = {}) {
  return {
    signal: new AbortController().signal,
    agent: {
      id,
      session: {
        id,
        snapshotEvents: () => [
          { seq: 1, type: 'turn/start', data: {} },
          {
            seq: 2,
            type: 'user/message',
            data: {
              source: {
                kind,
                rpcId,
                ...(speaker ? { speaker } : {}),
              },
            },
          },
        ],
      },
    },
  };
}

async function withEnvAndSecrets(t, url, token) {
  const prevUrl = process.env.DSH_DESKTOP_INSTALL_URL;
  const prevStore = globalThis[INTERNAL_SECRETS_KEY];
  if (url === undefined) delete process.env.DSH_DESKTOP_INSTALL_URL;
  else process.env.DSH_DESKTOP_INSTALL_URL = url;
  if (token === undefined) storeInternalSecrets([]);
  else storeInternalSecrets([['DSH_DESKTOP_INSTALL_TOKEN', token]]);

  t.after(() => {
    if (prevUrl === undefined) delete process.env.DSH_DESKTOP_INSTALL_URL;
    else process.env.DSH_DESKTOP_INSTALL_URL = prevUrl;
    globalThis[INTERNAL_SECRETS_KEY] = prevStore;
  });
}

test('desktop default provider preserves /desktop/confirm and /desktop/show-secret behavior and fails closed when unattended or headless', async (t) => {
  assert.equal(getConfirmationProvider().kind, 'desktop');

  // 1. Headless (no desktop control channel, no cloud provider) -> strictly fail closed
  await withEnvAndSecrets(t, undefined, undefined);
  const headlessRes = await confirmModelAction(
    { tool: 'whale_send_to_session', action: 'send', effect: 'external', summary: 'hi' },
    null,
    makeExec(),
  );
  assert.equal(headlessRes.ok, false);
  assert.equal(refusalTextFor(headlessRes), DECLINED_TEXT);

  const secretNoDesktop = await showDesktopSecret({ title: 'Secret', label: 'Key', secret: 'top-secret' });
  assert.equal(secretNoDesktop.ok, false);

  // 2. Desktop control server present -> routes to /desktop/confirm and /desktop/show-secret
  const requests = [];
  const token = 'desktop-loopback-token';
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      requests.push({
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null,
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  await withEnvAndSecrets(t, `http://127.0.0.1:${server.address().port}`, token);

  const okRes = await confirmModelAction(
    { tool: 'whale_new_session', action: 'create', effect: 'code', scope: 'ws-1', summary: 'open', details: 'd' },
    null,
    makeExec(),
  );
  assert.equal(okRes.ok, true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/desktop/confirm');
  assert.equal(requests[0].auth, `Bearer ${token}`);
  assert.equal(requests[0].body.scope, 'ws-1');

  const secretOk = await showDesktopSecret({ title: 'Secret', label: 'Key', secret: 'val', hint: 'h' });
  assert.equal(secretOk.ok, true);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].url, '/desktop/show-secret');

  // 3. Unattended pulse turn on default desktop provider NEVER hits /desktop/confirm and fails closed
  const pulseRes = await confirmModelAction(
    { tool: 'whale_send_to_session', action: 'send', effect: 'external', summary: 'hi' },
    null,
    makeExec({ kind: 'dsh-whale:pulse', rpcId: 'whale-pulse-1' }),
  );
  assert.equal(pulseRes.ok, false);
  assert.equal(pulseRes.unattended, true);
  assert.equal(refusalTextFor(pulseRes), UNATTENDED_REFUSAL_TEXT);
  assert.equal(requests.length, 2);
});

test('cloud confirmation provider suspends interactive headless turns into Needs You and enforces decision outcome', async (t) => {
  await withEnvAndSecrets(t, undefined, undefined);

  const queuedItems = [];
  const cloudProvider = createCloudConfirmationProvider({
    enqueueNeedsYou: async (req, ctx) => {
      queuedItems.push({ req, unattended: ctx.unattended, reason: ctx.reason });
      if (req.summary === 'approve-via-mobile') {
        return { ok: true, approvedBy: 'mobile' };
      }
      if (req.summary === 'decline-via-web') {
        return { ok: false, declined: true };
      }
      return { status: 'needs_you', needsYouId: 'ny-req-42' };
    },
  });

  // Scoped AsyncLocalStorage provider does not leak globally
  const approved = await withConfirmationProvider(cloudProvider, async () => {
    assert.equal(getConfirmationProvider(), cloudProvider);
    return confirmModelAction(
      { tool: 'whale_send_to_session', action: 'send', effect: 'external', summary: 'approve-via-mobile' },
      null,
      makeExec({ kind: 'user', rpcId: 'web-turn-1' }),
    );
  });
  assert.equal(approved.ok, true);
  assert.equal(approved.approvedBy, 'mobile');
  assert.equal(getConfirmationProvider().kind, 'desktop');

  // Explicit registration with cleanup
  const restore = setConfirmationProvider(cloudProvider);
  t.after(restore);

  const declined = await confirmModelAction(
    { tool: 'whale_delete_session', action: 'delete', effect: 'destructive', summary: 'decline-via-web' },
    null,
    makeExec({ kind: 'dsh-im:inbound', rpcId: 'feishu-owner-private-11111111-2222-3333-4444-555555555555' }),
  );
  assert.equal(declined.ok, false);
  assert.equal(declined.declined, true);
  assert.equal(refusalTextFor(declined), DECLINED_TEXT);

  const pending = await confirmModelAction(
    { tool: 'bot_reply', action: 'reply', effect: 'external', summary: 'await-async-owner' },
    null,
    makeExec({ kind: 'user', rpcId: 'mobile-turn-2' }),
  );
  assert.equal(pending.ok, false);
  assert.equal(pending.needsYou, true);
  assert.equal(pending.needsYouId, 'ny-req-42');
  assert.equal(refusalTextFor(pending), NEEDS_YOU_PENDING_TEXT);
  assert.equal(queuedItems.length, 3);
  assert.equal(queuedItems.every((entry) => entry.unattended === false), true);
});

test('cloud unattended pulse turn allows only verified standing-grant hits with audit, and fails closed / queues needs_you on miss or invalid grant', async (t) => {
  await withEnvAndSecrets(t, undefined, undefined);

  const audits = [];
  const queued = [];
  let grantResponse = null;

  const cloudProvider = createCloudConfirmationProvider({
    checkStandingGrant: async () => grantResponse,
    enqueueNeedsYou: async (req, ctx) => {
      queued.push({ req, unattended: ctx.unattended, reason: ctx.reason });
      return { status: 'needs_you', needsYouId: 'ny-pulse-1' };
    },
    onAudit: (entry) => {
      audits.push(entry);
    },
  });

  const pulseExec = makeExec({ kind: 'schedule', rpcId: 'whale-pulse-cron-1' });
  const req = { tool: 'bot_reply', action: 'reply', effect: 'external', scope: 'feishu:owner', summary: 'daily digest' };

  // 1. Verified standing grant hit -> allowed + audited
  grantResponse = {
    allowed: true,
    verified: true,
    grantId: 'sg-daily-digest-1',
    tool: 'bot_reply',
    action: 'reply',
    scope: 'feishu:owner',
    expiresAt: Date.now() + 3_600_000,
  };
  await withConfirmationProvider(cloudProvider, async () => {
    const hitRes = await confirmModelAction(req, null, pulseExec);
    assert.equal(hitRes.ok, true);
    assert.equal(hitRes.via, 'standing-grant');
    assert.equal(hitRes.grantId, 'sg-daily-digest-1');
    assert.equal(audits.length, 1);
    assert.equal(audits[0].grantId, 'sg-daily-digest-1');
    assert.equal(audits[0].tool, 'bot_reply');
    assert.equal(audits[0].turnKind, 'unattended-pulse');
    assert.equal(queued.length, 0);

    // 2. Unverified / expired / revoked / wrong-tool / bare-boolean standing grants MUST fail closed & queue needs_you
    const badGrants = [
      null,
      false,
      true,
      { allowed: true, verified: false, grantId: 'sg-unverified' },
      { allowed: true, verified: true, grantId: 'sg-revoked', revoked: true },
      { allowed: true, verified: true, grantId: 'sg-expired', expiresAt: Date.now() - 1_000 },
      { allowed: true, verified: true, grantId: 'sg-wrong-tool', tool: 'whale_delete_session' },
      { allowed: true, verified: true, grantId: 'sg-wrong-scope', scope: 'feishu:other' },
      { allowed: true, verified: true, grantId: 'sg-wildcard', tool: '*' },
    ];
    for (const candidate of badGrants) {
      grantResponse = candidate;
      const missRes = await confirmModelAction(req, null, pulseExec);
      assert.equal(missRes.ok, false, `bad standing grant must fail closed: ${JSON.stringify(candidate)}`);
      assert.equal(missRes.unattended, true);
      assert.equal(missRes.needsYou, true);
      assert.equal(refusalTextFor(missRes), NEEDS_YOU_PENDING_TEXT);
    }
    assert.equal(audits.length, 1);
    assert.equal(queued.length, badGrants.length);
  });

  // 3. Deny-only unattended fallback without enqueueNeedsYou fails closed with UNATTENDED_REFUSAL_TEXT
  const denyOnlyCloud = createCloudConfirmationProvider({
    checkStandingGrant: async () => null,
    unattendedPolicy: 'deny',
  });
  await withConfirmationProvider(denyOnlyCloud, async () => {
    const denied = await confirmModelAction(req, null, pulseExec);
    assert.equal(denied.ok, false);
    assert.equal(denied.unattended, true);
    assert.equal(refusalTextFor(denied), UNATTENDED_REFUSAL_TEXT);
  });

  // 4. Even if a buggy enqueueNeedsYou returns ok:true on unattended pulse miss, fail closed!
  const buggyQueueCloud = createCloudConfirmationProvider({
    checkStandingGrant: async () => null,
    enqueueNeedsYou: async () => ({ ok: true, id: 'ny-buggy' }),
  });
  await withConfirmationProvider(buggyQueueCloud, async () => {
    const res = await confirmModelAction(req, null, pulseExec);
    assert.equal(res.ok, false);
    assert.equal(res.unattended, true);
  });
});

test('non-owner IM turns NEVER pass under desktop, cloud, or standing-grant providers', async (t) => {
  await withEnvAndSecrets(t, undefined, undefined);

  let enqueueCalled = 0;
  let grantCalled = 0;
  const permissiveCloud = createCloudConfirmationProvider({
    enqueueNeedsYou: async () => {
      enqueueCalled += 1;
      return { ok: true };
    },
    checkStandingGrant: async () => {
      grantCalled += 1;
      return { allowed: true, verified: true, grantId: 'sg-should-never-run' };
    },
  });

  const nonOwnerVariants = [
    makeExec({ kind: 'dsh-im:inbound', rpcId: 'feishu-guest-private-11111111-2222-3333-4444-555555555555' }),
    makeExec({ kind: 'dsh-im:inbound', rpcId: 'telegram-none-private-11111111-2222-3333-4444-555555555555' }),
    makeExec({ kind: 'dsh-im:inbound', rpcId: 'slack-owner-group-11111111-2222-3333-4444-555555555555' }),
    makeExec({ kind: 'dsh-im:inbound', rpcId: 'custom-rpc', speaker: { role: 'guest', chat: 'private' } }),
    makeExec({ kind: 'dsh-im:inbound', rpcId: 'custom-rpc', speaker: { role: 'owner', chat: 'group' } }),
  ];

  await withConfirmationProvider(permissiveCloud, async () => {
    for (const exec of nonOwnerVariants) {
      const res = await confirmModelAction(
        { tool: 'bot_reply', action: 'reply', effect: 'external', summary: 'test' },
        null,
        exec,
      );
      assert.equal(res.ok, false);
      assert.equal(res.nonOwnerIm, true);
      assert.equal(refusalTextFor(res), NON_OWNER_IM_REFUSAL_TEXT);
    }
  });
  assert.equal(enqueueCalled, 0);
  assert.equal(grantCalled, 0);

  // Also check explicit desktop provider override + abort precedence
  const desktopOnly = createDesktopConfirmationProvider({
    getControlConfig: () => ({ url: 'http://127.0.0.1:1', token: 't' }),
  });
  const ac = new AbortController();
  ac.abort();
  const abortedRes = await withConfirmationProvider(desktopOnly, async () => confirmModelAction(
    { tool: 'whale_new_session', action: 'create', effect: 'code', summary: 'x' },
    ac.signal,
    makeExec(),
  ));
  assert.equal(abortedRes.ok, false);
  assert.equal(abortedRes.aborted, true);
  assert.equal(refusalTextFor(abortedRes, ac.signal), ABORTED_TEXT);

  // Invalid provider registration fails fast
  assert.throws(() => setConfirmationProvider({}), TypeError);
});

test('AsyncLocalStorage isolates concurrent providers and mid-flight abort cancels pending Needs You immediately', async (t) => {
  await withEnvAndSecrets(t, undefined, undefined);

  let pendingResolve;
  const slowCloud = createCloudConfirmationProvider({
    enqueueNeedsYou: () => new Promise((resolve) => {
      pendingResolve = resolve;
    }),
  });
  const fastApproveCloud = createCloudConfirmationProvider({
    enqueueNeedsYou: async () => ({ ok: true, approvedBy: 'web' }),
  });
  const fastDeclineCloud = createCloudConfirmationProvider({
    enqueueNeedsYou: async () => ({ ok: false, declined: true }),
  });

  // Concurrent async contexts remain isolated
  const [resApprove, resDecline] = await Promise.all([
    withConfirmationProvider(fastApproveCloud, async () => {
      await new Promise((r) => setTimeout(r, 15));
      return confirmModelAction({ tool: 'whale_new_session', action: 'create', effect: 'code', summary: 'a' }, null, makeExec());
    }),
    withConfirmationProvider(fastDeclineCloud, async () => {
      await new Promise((r) => setTimeout(r, 5));
      return confirmModelAction({ tool: 'whale_new_session', action: 'create', effect: 'code', summary: 'b' }, null, makeExec());
    }),
  ]);
  assert.equal(resApprove.ok, true);
  assert.equal(resDecline.ok, false);
  assert.equal(resDecline.declined, true);

  // Mid-flight abort resolves immediately even if enqueueNeedsYou never hooks signal
  const midAc = new AbortController();
  const inFlight = withConfirmationProvider(slowCloud, () => confirmModelAction(
    { tool: 'bot_reply', action: 'reply', effect: 'external', summary: 'slow' },
    midAc.signal,
    makeExec(),
  ));
  while (!pendingResolve) await new Promise((r) => setTimeout(r, 2));
  midAc.abort();
  const aborted = await inFlight;
  pendingResolve({ ok: true });
  assert.equal(aborted.ok, false);
  assert.equal(aborted.aborted, true);
  assert.equal(refusalTextFor(aborted, midAc.signal), ABORTED_TEXT);
});
