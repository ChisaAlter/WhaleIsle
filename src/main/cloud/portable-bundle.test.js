'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { withOwnedTempDir } = require('../../shared/fs-safe');
const {
  computeBundleSha256,
  decodeSessionLogBytes,
  encodeSegment,
  encodeSessionLogZstd,
  packLocalSessionToBundle,
  projectKey,
  restoreBundleToLocalSession,
  sha256Hex,
} = require('./portable-bundle');

test('portable-bundle packs local .jsonl.zstd session with verified attachments and restores an independent local session without copying SQLite', async () => {
  await withOwnedTempDir('wisle-bundle-test-', async (tmpDir) => {
    const dshHome = path.join(tmpDir, 'dsh-home');
    const sourceCwd = path.join(tmpDir, 'repo');
    const sessionsRoot = path.join(dshHome, 'sessions');
    const sourceSessionId = 'local_ses_1';
    const sessionDir = path.join(sessionsRoot, projectKey(sourceCwd), encodeSegment(sourceSessionId));
    fs.mkdirSync(sessionDir, { recursive: true });

    // Place a decoy SQLite DB that must never be copied or packed.
    fs.writeFileSync(path.join(dshHome, 'sessions.sqlite'), 'SQLITE-DECOY-DO-NOT-COPY');

    const imgBytes = Buffer.from('fake-png-binary-payload');
    const imgSha = sha256Hex(imgBytes);
    const objDir = path.join(dshHome, 'attachments', 'v1', 'objects', imgSha.slice(0, 2));
    fs.mkdirSync(objDir, { recursive: true });
    fs.writeFileSync(path.join(objDir, imgSha), imgBytes);

    const headerLine = JSON.stringify({
      type: 'session',
      version: 4,
      id: sourceSessionId,
      createdAt: 1700000000000,
      cwd: sourceCwd,
      isSeeded: false,
      delegationDepth: 0,
    });
    const eventsText = [
      JSON.stringify({
        type: 'session/title',
        seq: 0,
        time: 1700000001000,
        data: { title: 'Test Portable Migration' },
      }),
      JSON.stringify({
        type: 'user/message',
        seq: 1,
        time: 1700000002000,
        surfaceOp: { kind: 'append' },
        data: {
          text: 'Inspect image',
          apiKey: 'should-be-redacted',
          attachments: [{ attachmentId: `sha256:${imgSha}`, kind: 'image', mediaType: 'image/png', originalName: 'screen.png' }],
        },
      }),
    ].join('\n') + '\n';

    fs.writeFileSync(path.join(sessionDir, 'session.v4.jsonl.zstd'), encodeSessionLogZstd(headerLine, eventsText));

    const packed = packLocalSessionToBundle({
      dshHome,
      sessionId: sourceSessionId,
      spaceId: 'spc_1',
      now: () => 1700000010000,
    });

    assert.equal(packed.bundleVersion, '1.0');
    assert.equal(packed.bundleSha256, computeBundleSha256(packed.manifest));
    assert.equal(packed.manifest.title, 'Test Portable Migration');
    assert.equal(packed.manifest.eventsDigest.eventCount, 2);
    assert.equal(packed.manifest.attachments.length, 1);
    assert.equal(packed.manifest.attachments[0].sha256, imgSha);
    assert.equal(Buffer.from(packed.blobs[imgSha], 'base64').toString('utf8'), 'fake-png-binary-payload');

    const rawEvents = zlib.gunzipSync(Buffer.from(packed.eventsGzipBase64, 'base64')).toString('utf8');
    assert.equal(rawEvents.includes('should-be-redacted'), false);
    assert.equal(rawEvents.includes('SQLITE-DECOY'), false);

    // Import into a clean second dsh-home as an independent local session.
    const targetHome = path.join(tmpDir, 'target-dsh-home');
    const restored = restoreBundleToLocalSession(packed, {
      dshHome: targetHome,
      now: () => 1700000020000,
    });

    assert.equal(restored.ok, true);
    assert.notEqual(restored.localSessionId, sourceSessionId);
    assert.equal(restored.eventCount, 2);
    assert.equal(restored.attachmentCount, 1);
    assert.ok(fs.existsSync(restored.sessionPath));
    assert.equal(fs.existsSync(path.join(targetHome, 'sessions.sqlite')), false);

    const restoredObjPath = path.join(targetHome, 'attachments', 'v1', 'objects', imgSha.slice(0, 2), imgSha);
    assert.deepEqual(fs.readFileSync(restoredObjPath), imgBytes);

    const decodedRestored = decodeSessionLogBytes(fs.readFileSync(restored.sessionPath), true)
      .toString('utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.equal(decodedRestored[0].type, 'session');
    assert.equal(decodedRestored[0].id, restored.localSessionId);
    assert.equal(decodedRestored[0].version, 4);
    assert.equal(decodedRestored[1].type, 'session/title');
    assert.equal(decodedRestored[2].type, 'user/message');
  });
});

test('portable-bundle strictly rejects tampered SHA-256 and path-traversal payloads on import', async () => {
  await withOwnedTempDir('wisle-bundle-sec-', async (tmpDir) => {
    const dshHome = path.join(tmpDir, 'dsh-home');
    const sessionDir = path.join(dshHome, 'sessions', '_no-cwd', encodeSegment('ses_sec'));
    fs.mkdirSync(sessionDir, { recursive: true });
    fs.writeFileSync(
      path.join(sessionDir, 'session.v4.jsonl'),
      `${JSON.stringify({ type: 'session', version: 4, id: 'ses_sec', createdAt: 1, isSeeded: false, delegationDepth: 0 })}\n`
      + `${JSON.stringify({ type: 'turn/start', seq: 0, time: 2, data: {} })}\n`,
    );

    const packed = packLocalSessionToBundle({ dshHome, sessionId: 'ses_sec', spaceId: 'spc_sec' });

    const tamperedManifest = {
      ...packed,
      manifest: { ...packed.manifest, title: 'Evil Override' },
    };
    assert.throws(
      () => restoreBundleToLocalSession(tamperedManifest, { dshHome }),
      { code: 'BUNDLE_INTEGRITY_ERROR' },
    );

    const badSubdirManifest = {
      ...packed.manifest,
      workspaceRef: { mode: 'logical-folder', logicalRepoKey: 'k', relativeSubdir: '../../etc' },
    };
    const badTraversalBundle = {
      ...packed,
      manifest: badSubdirManifest,
      bundleSha256: computeBundleSha256(badSubdirManifest),
    };
    assert.throws(
      () => restoreBundleToLocalSession(badTraversalBundle, { dshHome }),
      { code: 'BUNDLE_PATH_TRAVERSAL' },
    );

    const fakeSha = crypto.createHash('sha256').update('real').digest('hex');
    const badBlobManifest = {
      ...packed.manifest,
      attachments: [{ attachmentId: 'att_1', sha256: fakeSha, kind: 'image', mediaType: 'image/png', bytes: 4 }],
    };
    assert.throws(
      () => restoreBundleToLocalSession({
        ...packed,
        manifest: badBlobManifest,
        bundleSha256: computeBundleSha256(badBlobManifest),
        blobs: { [fakeSha]: Buffer.from('evil').toString('base64') },
      }, { dshHome }),
      { code: 'BUNDLE_INTEGRITY_ERROR' },
    );
  });
});
