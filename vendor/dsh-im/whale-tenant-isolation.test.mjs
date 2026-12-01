import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  SingleOwnerAccessGate,
  isWhalePolicyEnforced,
} from './src/channels/shared/single-owner-gate.mjs';
import {
  currentWhaleSessionResolution,
  sharedWhaleSessionId,
  whaleSessionResolution,
} from './src/channels/shared/whale-session.mjs';

async function setupTenantTree(t, {
  parentConfig = null,
  settings = { imDefault: true, sessionId: 'resident-tenant-a' },
} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-im-tenant-'));
  const home = join(root, 'tenant-a');
  await mkdir(join(home, 'data', 'whale'), { recursive: true });
  if (parentConfig !== null) {
    await writeFile(
      join(root, 'config.json'),
      typeof parentConfig === 'string' ? parentConfig : JSON.stringify(parentConfig),
    );
  }
  await writeFile(
    join(home, 'data', 'whale', 'settings.json'),
    typeof settings === 'string' ? settings : JSON.stringify(settings),
  );
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, home };
}

function setEnvTemporarily(t, pairs) {
  const prev = {};
  for (const [key, value] of Object.entries(pairs)) {
    prev[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test('DSH_CLOUD_ISOLATED_HOME=1 completely blocks reading parent dirname(home)/config.json in both single-owner-gate and whale-session', async (t) => {
  // Even if parent directory contains corrupt JSON or whaleAssistantEnabled:false (another tenant/host file),
  // isolated cloud mode MUST NOT read it.
  const { home } = await setupTenantTree(t, {
    parentConfig: '{broken-parent-config-must-never-be-read',
    settings: { imDefault: true, sessionId: 'resident-cloud-1' },
  });
  setEnvTemporarily(t, {
    DSH_HOME: home,
    DSH_CLOUD_ISOLATED_HOME: '1',
    DSH_WHALE_ASSISTANT_ENABLED: undefined,
  });

  assert.equal(isWhalePolicyEnforced({ home }), true);

  const gate = await new SingleOwnerAccessGate({
    path: join(home, 'integrations', 'im-access.json'),
    home,
  }).load();
  assert.equal(gate.isWhaleEnforced({ home }), true);

  const harness = { agentPresetSettings: async () => ({ agentPreset: null }) };
  const resolved = await whaleSessionResolution(harness, { home });
  assert.equal(resolved.sessionId, 'resident-cloud-1');
  assert.equal(await sharedWhaleSessionId(harness, { home }), 'resident-cloud-1');

  // Sibling parent file disabling whaleAssistantEnabled must also be ignored in isolated mode
  const { home: home2 } = await setupTenantTree(t, {
    parentConfig: { whaleAssistantEnabled: false },
    settings: { imDefault: true, sessionId: 'resident-cloud-2' },
  });
  assert.equal(isWhalePolicyEnforced({ home: home2 }), true);
  assert.equal(currentWhaleSessionResolution(null, { home: home2 }).sessionId, 'resident-cloud-2');
});

test('whaleAssistantEnabled precedence: explicit config > DSH_WHALE_ASSISTANT_ENABLED env > data/whale/settings.json > non-isolated parent config.json', async (t) => {
  const { root, home } = await setupTenantTree(t, {
    parentConfig: { whaleAssistantEnabled: true },
    settings: { imDefault: true, sessionId: 'resident-prec', whaleAssistantEnabled: false },
  });
  const harness = { agentPresetSettings: async () => ({ agentPreset: null }) };

  // 1. settings.json (false) beats non-isolated parent config.json (true)
  setEnvTemporarily(t, {
    DSH_CLOUD_ISOLATED_HOME: '0',
    DSH_WHALE_ASSISTANT_ENABLED: undefined,
  });
  assert.equal(isWhalePolicyEnforced({ home }), false);
  assert.equal(currentWhaleSessionResolution(null, { home }).sessionId, null);

  // 2. DSH_WHALE_ASSISTANT_ENABLED ('1' / '0') beats settings.json
  setEnvTemporarily(t, { DSH_WHALE_ASSISTANT_ENABLED: '1' });
  assert.equal(isWhalePolicyEnforced({ home }), true);
  assert.equal(await sharedWhaleSessionId(harness, { home }), 'resident-prec');

  setEnvTemporarily(t, { DSH_WHALE_ASSISTANT_ENABLED: '0' });
  assert.equal(isWhalePolicyEnforced({ home }), false);
  assert.equal(await sharedWhaleSessionId(harness, { home }), null);

  // 3. Explicit config option beats DSH_WHALE_ASSISTANT_ENABLED env and settings.json
  assert.equal(isWhalePolicyEnforced({ home, whaleAssistantEnabled: true }), true);
  assert.equal(
    currentWhaleSessionResolution(null, { home, whaleAssistantEnabled: true }).sessionId,
    'resident-prec',
  );
  setEnvTemporarily(t, { DSH_WHALE_ASSISTANT_ENABLED: '1' });
  assert.equal(isWhalePolicyEnforced({ home, config: { whaleAssistantEnabled: false } }), false);
  assert.equal(
    currentWhaleSessionResolution(null, { home, config: { whaleAssistantEnabled: false } }).sessionId,
    null,
  );

  // 4. Desktop compatibility: without explicit/env/settings field and without isolation, parent config.json is honored
  await writeFile(join(home, 'data', 'whale', 'settings.json'), JSON.stringify({ imDefault: true, sessionId: 'resident-prec' }));
  await writeFile(join(root, 'config.json'), JSON.stringify({ whaleAssistantEnabled: false }));
  setEnvTemporarily(t, {
    DSH_CLOUD_ISOLATED_HOME: undefined,
    DSH_WHALE_ASSISTANT_ENABLED: undefined,
  });
  assert.equal(isWhalePolicyEnforced({ home }), false);
  assert.equal(currentWhaleSessionResolution(null, { home }).sessionId, null);
});
