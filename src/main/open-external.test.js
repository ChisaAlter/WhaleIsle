'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openExternalHttp, openExternalFixedTarget } = require('./open-external');

function withStubbedShellOpenExternal(fn) {
  const electronId = require.resolve('electron');
  const prev = require.cache[electronId];
  const calls = [];
  require.cache[electronId] = {
    id: electronId,
    filename: electronId,
    loaded: true,
    exports: {
      shell: {
        async openExternal(url) {
          calls.push(url);
        },
      },
    },
  };
  return Promise.resolve()
    .then(() => fn(calls))
    .finally(() => {
      if (prev) require.cache[electronId] = prev;
      else delete require.cache[electronId];
    });
}

test('openExternalHttp allows only http and https URLs', async () => {
  await withStubbedShellOpenExternal(async (calls) => {
    assert.equal(await openExternalHttp('https://example.com/docs?q=1'), true);
    assert.equal(await openExternalHttp('http://127.0.0.1:3000/auth'), true);
    assert.deepEqual(calls, ['https://example.com/docs?q=1', 'http://127.0.0.1:3000/auth']);

    for (const rejected of [
      'file:///C:/Windows/System32/cmd.exe',
      'javascript:alert(1)',
      'ms-settings:appsfeatures',
      'wisle://auth/callback',
      'ftp://example.com/a',
      '',
      '   ',
      'not a url',
      null,
      undefined,
      42,
      {},
    ]) {
      assert.equal(await openExternalHttp(rejected), false, `expected reject for ${String(rejected)}`);
    }
    assert.equal(calls.length, 2);
  });
});

test('openExternalFixedTarget allows only exact whitelisted OS targets', async () => {
  await withStubbedShellOpenExternal(async (calls) => {
    assert.equal(await openExternalFixedTarget('ms-settings:appsfeatures'), true);
    assert.deepEqual(calls, ['ms-settings:appsfeatures']);

    for (const rejected of [
      'MS-SETTINGS:appsfeatures',
      'ms-settings:appsfeatures ',
      'ms-settings:privacy',
      'https://example.com',
      'file:///C:/Windows/notepad.exe',
      '',
      null,
      123,
    ]) {
      assert.equal(await openExternalFixedTarget(rejected), false, `expected reject for ${String(rejected)}`);
    }
    assert.equal(calls.length, 1);
  });
});
