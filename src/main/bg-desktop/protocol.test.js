'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  parseSidecarLine,
  createLineDecoder,
  formatSidecarCommand,
  validateBgDesktopCommand,
} = require('./protocol');

test('createLineDecoder handles split chunks, CRLF, and trailing flush', () => {
  const lines = [];
  const decoder = createLineDecoder((line) => lines.push(line));
  decoder.push('{"event":"con');
  decoder.push('necting"}\r\n{"event":"connected"}\n{"event":"ready"');
  assert.deepEqual(lines, ['{"event":"connecting"}', '{"event":"connected"}']);
  decoder.flush();
  assert.deepEqual(lines, ['{"event":"connecting"}', '{"event":"connected"}', '{"event":"ready"']);
});

test('parseSidecarLine rejects malformed lines and non-object JSON', () => {
  assert.equal(parseSidecarLine(''), null);
  assert.equal(parseSidecarLine('not-json'), null);
  assert.equal(parseSidecarLine('[1,2,3]'), null);
  assert.equal(parseSidecarLine('{broken'), null);
  assert.deepEqual(parseSidecarLine('  {"event":"ready"}  '), { event: 'ready' });
});

test('formatSidecarCommand serializes supported sidecar commands and rejects unknown ones', () => {
  assert.equal(formatSidecarCommand({ cmd: 'set_visibility', mode: 'hidden' }), '{"cmd":"set_visibility","mode":"hidden"}\n');
  assert.equal(formatSidecarCommand({ cmd: 'focus' }), '{"cmd":"focus"}\n');
  assert.equal(formatSidecarCommand({ cmd: 'quit' }), '{"cmd":"quit"}\n');
  assert.throws(() => formatSidecarCommand({ cmd: 'shell' }), /Unsupported/);
});

test('validateBgDesktopCommand enforces boundary shapes and defaults', () => {
  assert.deepEqual(validateBgDesktopCommand({ action: 'precheck' }), { action: 'precheck' });
  assert.deepEqual(validateBgDesktopCommand({ action: 'enable', suppressMinimized: true }), {
    action: 'enable',
    allowTsConnections: false,
    suppressMinimized: true,
  });
  assert.deepEqual(validateBgDesktopCommand({ action: 'start' }), {
    action: 'start',
    authMode: 'credui',
    windowMode: 'pip',
  });
  assert.deepEqual(validateBgDesktopCommand({ action: 'set_visibility', windowMode: 'normal' }), {
    action: 'set_visibility',
    windowMode: 'normal',
  });
  assert.throws(() => validateBgDesktopCommand({ action: 'set_visibility', windowMode: 'bogus' }), /window mode/);
  assert.throws(() => validateBgDesktopCommand({ action: 'hack' }), /Unknown/);
  assert.throws(() => validateBgDesktopCommand(null), /plain object/);
});
