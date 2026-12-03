'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseWisleDeepLink,
  extractDeepLinksFromArgv,
  createDeepLinkCoordinator,
} = require('./deep-link');

test('parses valid wisle:// deep links and drops malicious or foreign URLs', () => {
  const valid = parseWisleDeepLink('wisle://auth/callback?code=c_1&state=s_2');
  assert.ok(valid);
  assert.equal(valid.host, 'auth');
  assert.equal(valid.pathname, '/callback');
  assert.equal(valid.route, 'auth/callback');
  assert.equal(valid.params.code, 'c_1');
  assert.equal(valid.params.state, 's_2');

  const upperScheme = parseWisleDeepLink('WISLE://handoff/open?spaceId=sp1&snapshotId=sn2');
  assert.ok(upperScheme);
  assert.equal(upperScheme.route, 'handoff/open');
  assert.equal(upperScheme.params.spaceId, 'sp1');

  const invalidCases = [
    null,
    '',
    'https://evil.example/auth/callback',
    'file:///C:/Windows/System32/calc.exe',
    'javascript:alert(1)',
    'wisle://auth/callback?code=1\n2',
    'wisle://auth/../../etc/passwd',
    'wisle://auth/%2e%2e/secret',
    'wisle://user:pass@auth/callback',
    'wisle://auth:8080/callback',
    'wisle:///no-host',
    'wisle://auth\\callback',
    `wisle://auth/callback?code=${'a'.repeat(9000)}`,
  ];
  for (const bad of invalidCases) {
    assert.equal(parseWisleDeepLink(bad), null, `expected null for ${String(bad).slice(0, 48)}`);
  }

  const extracted = extractDeepLinksFromArgv([
    'Wisle.exe',
    '--dshd-from-launcher',
    'https://ignored.example',
    'wisle://auth/callback?code=abc&state=xyz',
    'wisle://auth/../bad',
  ]);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].params.code, 'abc');
});

test('buffers open-url and argv pre-ready links and drops everything inside launcher package', async () => {
  /** @type {string[]} */
  const delivered = [];
  const mainCoordinator = createDeepLinkCoordinator({
    isLauncherPackage: () => false,
    onDeepLink: async (link) => {
      delivered.push(link.rawUrl);
    },
  });

  assert.equal(mainCoordinator.enqueueUrl('https://evil.example/foo'), false);
  assert.equal(mainCoordinator.enqueueUrl('wisle://auth/callback?code=pre&state=s1'), true);
  assert.equal(mainCoordinator.enqueueArgv(['Wisle.exe', 'wisle://space/sp1']), 1);
  assert.equal(mainCoordinator.pendingCount(), 2);
  assert.deepEqual(delivered, []);

  await mainCoordinator.flush();
  assert.equal(mainCoordinator.pendingCount(), 0);
  assert.deepEqual(delivered, [
    'wisle://auth/callback?code=pre&state=s1',
    'wisle://space/sp1',
  ]);

  // Post-ready second-instance links dispatch immediately.
  assert.equal(mainCoordinator.enqueueArgv(['Wisle.exe', 'wisle://auth/callback?code=live&state=s2']), 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(delivered.length, 3);
  assert.equal(delivered[2], 'wisle://auth/callback?code=live&state=s2');

  // Launcher package must never accept or dispatch wisle:// deep links.
  /** @type {string[]} */
  const launcherDelivered = [];
  const launcherCoordinator = createDeepLinkCoordinator({
    isLauncherPackage: () => true,
    onDeepLink: async (link) => {
      launcherDelivered.push(link.rawUrl);
    },
  });
  assert.equal(launcherCoordinator.enqueueUrl('wisle://auth/callback?code=x&state=y'), false);
  assert.equal(launcherCoordinator.enqueueArgv(['WisleLauncher.exe', 'wisle://auth/callback?code=x&state=y']), 0);
  await launcherCoordinator.flush();
  assert.deepEqual(launcherDelivered, []);
});
