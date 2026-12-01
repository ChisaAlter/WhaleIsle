'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  HOST_GLOBAL_NAMESPACES,
  createIdRouter,
  decodeCloudEventId,
  decodeCloudId,
  encodeCloudEventId,
  encodeCloudId,
  extractTargetFromCall,
  isHostGlobalEndpoint,
  rewritePayloadToRaw,
  rewriteValueToVirtual,
} = require('./index.js');

test('encodeCloudId and decodeCloudId round-trip ids including colons in rawId', () => {
  const virtualId = encodeCloudId('space-alpha', 'urn:session:1234');
  assert.equal(virtualId, 'cloud:space-alpha:urn:session:1234');
  assert.deepEqual(decodeCloudId(virtualId), {
    backend: 'cloud',
    spaceId: 'space-alpha',
    rawId: 'urn:session:1234',
  });
  assert.equal(decodeCloudId('550e8400-e29b-41d4-a716-446655440000'), null);
  assert.equal(decodeCloudId('cloud:'), null);
  assert.equal(decodeCloudId('cloud:only-space:'), null);
  assert.equal(decodeCloudId('cloud::missing-space'), null);
  assert.throws(() => encodeCloudId('bad:space', 's1'), /invalid cloud spaceId/);
  assert.throws(() => encodeCloudId('space/bad', 's1'), /invalid cloud spaceId/);
  assert.throws(() => encodeCloudId('sp1', ''), /invalid rawId/);
});

test('encodeCloudEventId and decodeCloudEventId round-trip cloud event correlation ids', () => {
  const eventId = encodeCloudEventId('sp-1', 'evt:abc:99');
  assert.equal(eventId, 'cloud::sp-1::evt:abc:99');
  assert.deepEqual(decodeCloudEventId(eventId), {
    backend: 'cloud',
    spaceId: 'sp-1',
    rawEventId: 'evt:abc:99',
  });
  assert.equal(decodeCloudEventId('local-evt-1'), null);
  assert.equal(decodeCloudEventId('cloud:sp-1:not-event'), null);
  assert.equal(decodeCloudEventId('cloud::sp-1::'), null);
});

test('IdRouter isolates identical UUIDs across local and multiple cloud spaces without collision', () => {
  const router = createIdRouter();
  const sharedUuid = '550e8400-e29b-41d4-a716-446655440000';

  const localEntry = router.registerLocal('session', sharedUuid);
  const cloudAEntry = router.registerCloud('session', 'space-a', sharedUuid);
  const cloudBEntry = router.registerCloud('session', 'space-b', sharedUuid);

  assert.equal(localEntry.virtualId, sharedUuid);
  assert.equal(cloudAEntry.virtualId, `cloud:space-a:${sharedUuid}`);
  assert.equal(cloudBEntry.virtualId, `cloud:space-b:${sharedUuid}`);

  assert.equal(router.resolveSessionId(localEntry.virtualId).backend, 'local');
  assert.equal(router.resolveSessionId(cloudAEntry.virtualId).spaceId, 'space-a');
  assert.equal(router.resolveSessionId(cloudBEntry.virtualId).spaceId, 'space-b');

  assert.equal(router.toRawId('session', cloudAEntry.virtualId, 'cloud', 'space-a'), sharedUuid);
  assert.throws(
    () => router.toRawId('session', cloudAEntry.virtualId, 'cloud', 'space-b'),
    /targets space space-a/,
  );
  assert.throws(
    () => router.toRawId('session', localEntry.virtualId, 'cloud', 'space-a'),
    /targets local, expected cloud/,
  );
});

test('IdRouter authoritative table protects registered local ids that mimic cloud prefix', () => {
  const router = createIdRouter();
  const spoofLocal = 'cloud:spoof:raw-1';
  router.registerLocal('session', spoofLocal);

  const resolved = router.resolveSessionId(spoofLocal);
  assert.equal(resolved.backend, 'local');
  assert.equal(resolved.rawId, spoofLocal);

  // Unregistered cold cloud virtual id falls back cleanly to reverse decoding.
  const coldCloud = router.resolveSessionId('cloud:sp-cold:raw-99');
  assert.equal(coldCloud.backend, 'cloud');
  assert.equal(coldCloud.spaceId, 'sp-cold');
  assert.equal(coldCloud.rawId, 'raw-99');
});

test('extractTargetFromCall routes Host global namespaces explicitly to local', () => {
  for (const ns of ['settings', 'credentials', 'llm', 'mcpServers', 'account', ...HOST_GLOBAL_NAMESPACES]) {
    assert.equal(isHostGlobalEndpoint(`${ns}/describe`), true);
    const res = extractTargetFromCall(`${ns}/describe`, { args: { sessionId: 'cloud:sp1:ignored' } });
    assert.equal(res.kind, 'global');
    assert.equal(res.backend, 'local');
  }
  assert.equal(extractTargetFromCall('session/modelCatalog', { args: {} }).backend, 'local');
  assert.equal(extractTargetFromCall('workspace/initializeDefault', { args: {} }).backend, 'local');
});

test('extractTargetFromCall resolves 20+ scoped namespaces across all Harness parameter shapes', () => {
  const router = createIdRouter();
  router.registerLocal('session', 'loc-s1');
  const cloudSess = router.registerCloud('session', 'sp1', 'cld-s1').virtualId;
  const cloudWs = router.registerCloud('workspace', 'sp1', 'cld-w1').virtualId;

  const cases = [
    ['session/prompt', { args: { request: { sessionId: cloudSess, mode: 'queue' } } }, 'cloud', 'sp1'],
    ['session/follow', { args: { request: { address: { kind: 'session', sessionId: cloudSess } } } }, 'cloud', 'sp1'],
    ['session/follow', { args: { request: { address: { kind: 'subagent', parentSessionId: cloudSess, childSessionId: 'cloud:sp1:child-1', mode: 'continuable' } } } }, 'cloud', 'sp1'],
    ['workspace/rename', { args: { request: { workspaceId: cloudWs, title: 'Cloud WS' } } }, 'cloud', 'sp1'],
    ['workspace/archiveSession', { args: { request: { sessionId: cloudSess } } }, 'cloud', 'sp1'],
    ['job/list', { args: { request: { sessionId: cloudSess } } }, 'cloud', 'sp1'],
    ['terminal/attach', { args: { agentId: cloudSess, id: 'term-1' } }, 'cloud', 'sp1'],
    ['terminal/watch', { args: { sessionId: cloudSess } }, 'cloud', 'sp1'],
    ['workspaceFiles/read', { args: { workspaceFileScopeId: cloudSess, path: 'README.md' } }, 'cloud', 'sp1'],
    ['fileReferences/list', { args: { agentId: cloudSess, query: 'foo' } }, 'cloud', 'sp1'],
    ['skills/list', { args: { request: { sessionId: cloudSess } } }, 'cloud', 'sp1'],
    ['fileUploads/upload', { args: { agentId: cloudSess, request: { data: '' } } }, 'cloud', 'sp1'],
    ['sessionStatus/mark', { args: { sessionId: cloudSess, action: { type: 'unread' } } }, 'cloud', 'sp1'],
    ['toolResults/watch', { args: { request: { sessionId: cloudSess } } }, 'cloud', 'sp1'],
    ['sessionReferenceResolver/candidates', { args: { agentId: cloudSess, query: '' } }, 'cloud', 'sp1'],
    ['officeKit/render', { args: { workspaceFileScopeId: cloudSess, path: 'doc.docx' } }, 'cloud', 'sp1'],
    ['claudeCodeMods/watchBand', { args: { agentId: cloudSess } }, 'cloud', 'sp1'],
    ['forgePanel/localDiff', { args: { sessionId: cloudSess, scope: 'working' } }, 'cloud', 'sp1'],
    ['dynamicCordisRunner/runHostHalf', { args: { agentId: cloudSess } }, 'cloud', 'sp1'],
    ['pluginRecommendations/describe', { args: { agentId: cloudSess } }, 'cloud', 'sp1'],
    ['sessionFeedback/record', { args: { request: { sessionId: cloudSess } } }, 'cloud', 'sp1'],
    ['messageFeedback/put', { args: { request: { sessionId: cloudSess } } }, 'cloud', 'sp1'],
    ['goals/get', { args: { agentId: cloudSess } }, 'cloud', 'sp1'],
    ['actionCards/act', { args: { agentId: cloudSess } }, 'cloud', 'sp1'],
    ['commands/execute', { args: { agentId: cloudSess, line: '/help' } }, 'cloud', 'sp1'],
    ['permissionPresets/set', { args: { request: { sessionId: cloudSess, preset: 'auto' } } }, 'cloud', 'sp1'],
    ['userQuestions/answer', { args: { agentId: cloudSess } }, 'cloud', 'sp1'],
    ['agentPresets/select', { args: { agentId: cloudSess } }, 'cloud', 'sp1'],
    ['subagents/prompt', { args: { request: { childSessionId: cloudSess } } }, 'cloud', 'sp1'],
    ['subagents/interruptByUser', { args: [cloudSess] }, 'cloud', 'sp1'],
    ['agentTeams/setEnabled', { args: { agentId: cloudSess, enabled: true } }, 'cloud', 'sp1'],
    ['session/prompt', { args: { request: { sessionId: 'loc-s1' } } }, 'local', null],
  ];

  for (const [endpoint, payload, expectedBackend, expectedSpace] of cases) {
    const resolved = extractTargetFromCall(/** @type {string} */ (endpoint), payload, router);
    assert.equal(resolved.backend, expectedBackend, `endpoint=${endpoint}`);
    assert.equal(resolved.spaceId, expectedSpace, `endpoint=${endpoint}`);
  }
});

test('extractTargetFromCall rejects cross-backend mixing and missing scoped targets', () => {
  const router = createIdRouter();
  router.registerLocal('session', 'local-s1');
  router.registerCloud('workspace', 'sp1', 'cloud-w1');

  const conflict = extractTargetFromCall(
    'workspace/insertSessionBefore',
    { args: { request: { workspaceId: 'cloud:sp1:cloud-w1', sessionId: 'local-s1' } } },
    router,
  );
  assert.equal(conflict.kind, 'conflict');

  const spaceConflict = extractTargetFromCall(
    'workspace/insertBefore',
    { args: { request: { workspaceId: 'cloud:sp1:w1', beforeWorkspaceId: 'cloud:sp2:w2' } } },
    router,
  );
  assert.equal(spaceConflict.kind, 'conflict');

  const missing = extractTargetFromCall('session/prompt', { args: { request: {} } }, router);
  assert.equal(missing.kind, 'missing-target');
});

test('rewritePayloadToRaw and rewriteValueToVirtual translate cloud IDs cleanly', () => {
  const router = createIdRouter();
  const rawPayload = rewritePayloadToRaw(
    'workspace/insertSessionBefore',
    { args: { request: { workspaceId: 'cloud:sp1:w1', sessionId: 'cloud:sp1:s1', beforeSessionId: 'cloud:sp1:s2' } } },
    'cloud',
    'sp1',
    router,
  );
  assert.deepEqual(rawPayload, {
    args: { request: { workspaceId: 'w1', sessionId: 's1', beforeSessionId: 's2' } },
  });

  const rewrittenResp = rewriteValueToVirtual(
    'session/follow',
    {
      type: 'snapshot',
      header: { id: 's1', parentSession: 'p1', createdAt: 1, isSeeded: false },
      projections: { asOfSeq: 5, values: { subagentCatalog: [{ id: 'c1', mode: 'continuable' }] } },
    },
    'sp1',
    router,
  );
  assert.equal(rewrittenResp.header.id, 'cloud:sp1:s1');
  assert.equal(rewrittenResp.header.parentSession, 'cloud:sp1:p1');
  assert.equal(rewrittenResp.projections.values.subagentCatalog[0].id, 'cloud:sp1:c1');
});
