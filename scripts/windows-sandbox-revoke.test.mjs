import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  parseRevokeArgs,
  revokeWindowsWorkspaceSandbox,
} from './windows-sandbox-revoke.mjs';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const vendorAclEntry = path.join(
  rootDir,
  'vendor',
  'deepseek-harness',
  'packages',
  'sandbox',
  'sandbox-windows-acl',
  'lib',
  'index.js',
);

test('parseRevokeArgs parses status, all, write-sid, json, dir, and rejects unknown flags', () => {
  const cwd = path.resolve(rootDir);
  assert.deepEqual(parseRevokeArgs([], cwd), {
    workspaceDir: cwd,
    status: false,
    all: false,
    writeSid: null,
    json: false,
    help: false,
  });

  assert.deepEqual(
    parseRevokeArgs(['--dir', 'sub/ws', '--status', '--json'], cwd),
    {
      workspaceDir: path.resolve(cwd, 'sub/ws'),
      status: true,
      all: false,
      writeSid: null,
      json: true,
      help: false,
    },
  );

  assert.deepEqual(
    parseRevokeArgs(['--all', '--write-sid=S-1-4-111-222', 'other-ws'], cwd),
    {
      workspaceDir: path.resolve(cwd, 'other-ws'),
      status: false,
      all: true,
      writeSid: 'S-1-4-111-222',
      json: false,
      help: false,
    },
  );

  assert.throws(() => parseRevokeArgs(['--unknown-flag'], cwd), /Unknown/i);
  assert.throws(() => parseRevokeArgs(['--write-sid', 'not-a-sid'], cwd), /S-1-4-/i);
});

test('revokeWindowsWorkspaceSandbox handles status, renamed SID warning, explicit write-sid, --all, and non-win32 cleanly', async () => {
  const offWin = await revokeWindowsWorkspaceSandbox(
    { workspaceDir: rootDir, status: true },
    { platform: 'linux' },
  );
  assert.equal(offWin.supported, false);
  assert.equal(offWin.changed, false);

  /** @type {Array<{ dir: string, sid: string | undefined }>} */
  const calls = [];
  const fakePort = (grants) => ({
    getProcessIntegrityRid: () => 0x2000,
    getMandatoryLabel: () => ({ rid: grants.length > 0 ? 0x1000 : null, aceFlags: grants.length > 0 ? 0x03 : 0 }),
    setMandatoryLabel: () => assert.fail('revoke script must not forge SACL directly'),
    listCapabilityGrantSids: () => [...grants],
  });

  // --status is read-only and surfaces orphaned SIDs from renamed workspace
  const statusResult = await revokeWindowsWorkspaceSandbox(
    { workspaceDir: 'C:\\renamed-ws', status: true },
    {
      platform: 'win32',
      port: fakePort(['S-1-4-999-888']),
      aclApi: {
        workspaceWriteSid: () => 'S-1-4-111-222',
        revokeWorkspaceGrant: (dir, sid) => {
          calls.push({ dir, sid });
          return true;
        },
      },
    },
  );
  assert.equal(calls.length, 0);
  assert.equal(statusResult.expectedSid, 'S-1-4-111-222');
  assert.deepEqual(statusResult.before.grantSids, ['S-1-4-999-888']);
  assert.deepEqual(statusResult.renamedSids, ['S-1-4-999-888']);

  // Default revoke uses expectedSid and reports leftover renamed SIDs
  const singleGrants = ['S-1-4-111-222', 'S-1-4-999-888'];
  const singleResult = await revokeWindowsWorkspaceSandbox(
    { workspaceDir: 'C:\\ws' },
    {
      platform: 'win32',
      port: {
        getProcessIntegrityRid: () => 0x2000,
        getMandatoryLabel: () => ({ rid: 0x1000, aceFlags: 0x03 }),
        setMandatoryLabel: () => {},
        listCapabilityGrantSids: () => [...singleGrants],
      },
      aclApi: {
        workspaceWriteSid: () => 'S-1-4-111-222',
        revokeWorkspaceGrant: (dir, sid) => {
          calls.push({ dir, sid });
          const idx = singleGrants.indexOf(sid || 'S-1-4-111-222');
          if (idx >= 0) singleGrants.splice(idx, 1);
          return true;
        },
      },
    },
  );
  assert.deepEqual(calls, [{ dir: path.resolve('C:\\ws'), sid: 'S-1-4-111-222' }]);
  assert.deepEqual(singleResult.renamedSids, ['S-1-4-999-888']);

  // --all revokes all capability SIDs including orphaned ones
  calls.length = 0;
  const allGrants = ['S-1-4-111-222', 'S-1-4-999-888'];
  const allResult = await revokeWindowsWorkspaceSandbox(
    { workspaceDir: 'C:\\ws', all: true },
    {
      platform: 'win32',
      port: {
        getProcessIntegrityRid: () => 0x2000,
        getMandatoryLabel: () => ({ rid: allGrants.length > 0 ? 0x1000 : null, aceFlags: allGrants.length > 0 ? 0x03 : 0 }),
        setMandatoryLabel: () => {},
        listCapabilityGrantSids: () => [...allGrants],
      },
      aclApi: {
        workspaceWriteSid: () => 'S-1-4-111-222',
        revokeWorkspaceGrant: (dir, sid) => {
          calls.push({ dir, sid });
          const idx = allGrants.indexOf(sid);
          if (idx >= 0) allGrants.splice(idx, 1);
          return true;
        },
      },
    },
  );
  assert.deepEqual(allResult.revokedSids, ['S-1-4-111-222', 'S-1-4-999-888']);
  assert.deepEqual(allResult.after.grantSids, []);
  assert.equal(allResult.after.effectiveRid, 0x2000);

  // Explicit --write-sid forwards exact SID
  calls.length = 0;
  await revokeWindowsWorkspaceSandbox(
    { workspaceDir: 'C:\\ws', writeSid: 'S-1-4-555-666' },
    {
      platform: 'win32',
      port: fakePort(['S-1-4-555-666']),
      aclApi: {
        workspaceWriteSid: () => 'S-1-4-111-222',
        revokeWorkspaceGrant: (dir, sid) => {
          calls.push({ dir, sid });
          return true;
        },
      },
    },
  );
  assert.deepEqual(calls, [{ dir: path.resolve('C:\\ws'), sid: 'S-1-4-555-666' }]);

  // Clean workspace with no grants and no Low label performs zero ACL writes and reports changed=false
  calls.length = 0;
  const cleanResult = await revokeWindowsWorkspaceSandbox(
    { workspaceDir: 'C:\\clean-ws' },
    {
      platform: 'win32',
      port: fakePort([]),
      aclApi: {
        workspaceWriteSid: () => 'S-1-4-111-222',
        revokeWorkspaceGrant: (dir, sid) => {
          calls.push({ dir, sid });
          return true;
        },
      },
    },
  );
  assert.equal(calls.length, 0);
  assert.equal(cleanResult.changed, false);
  assert.deepEqual(cleanResult.revokedSids, []);
});

test('real Windows AclSandbox grant + revoke (--status, default, renamed --all) restores Medium IL cleanly', {
  skip: process.platform !== 'win32' || !fs.existsSync(vendorAclEntry),
}, async (t) => {
  const { AclSandbox, workspaceWriteSid } = await import(pathToFileURL(vendorAclEntry).href);
  const { inspectIntegrity, listCapabilityGrantSids } = await import('./lib/windows-integrity.cjs');

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wisle-revoke-real-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const wsDir = path.join(tempRoot, 'workspace-original');
  fs.mkdirSync(wsDir);

  const sandbox = new AclSandbox({
    writableDirs: [wsDir],
    writeSid: workspaceWriteSid(wsDir),
    tempDir: null,
    mode: 'workspace-write',
  });
  await sandbox.init();
  sandbox.dispose();

  assert.equal(inspectIntegrity(wsDir).rid, 0x1000);
  const grantsBefore = listCapabilityGrantSids(wsDir);
  assert.equal(grantsBefore.length, 1);

  // --status must not mutate
  const status = await revokeWindowsWorkspaceSandbox({ workspaceDir: wsDir, status: true });
  assert.equal(status.before.rid, 0x1000);
  assert.equal(listCapabilityGrantSids(wsDir).length, 1);

  // Rename workspace to simulate moved directory with orphaned capability SID, then clean with --all
  const renamedWs = path.join(tempRoot, 'workspace-renamed');
  fs.renameSync(wsDir, renamedWs);
  const statusRenamed = await revokeWindowsWorkspaceSandbox({ workspaceDir: renamedWs, status: true });
  assert.deepEqual(statusRenamed.renamedSids, grantsBefore);

  const revokedAll = await revokeWindowsWorkspaceSandbox({ workspaceDir: renamedWs, all: true });
  assert.deepEqual(revokedAll.revokedSids, grantsBefore);
  assert.deepEqual(listCapabilityGrantSids(renamedWs), []);
  assert.equal(inspectIntegrity(renamedWs).effectiveRid, 0x2000);

  // Second revoke on clean directory is a clean no-op
  const repeatRevoke = await revokeWindowsWorkspaceSandbox({ workspaceDir: renamedWs });
  assert.equal(repeatRevoke.changed, false);
  assert.deepEqual(repeatRevoke.revokedSids, []);

  // CLI --help prints usage without failing
  const helpOut = execFileSync(process.execPath, [path.join(rootDir, 'scripts', 'windows-sandbox-revoke.mjs'), '--help'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.match(helpOut, /--status/);
  assert.match(helpOut, /--all/);
});
