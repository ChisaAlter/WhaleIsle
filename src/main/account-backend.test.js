'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { WebSocketServer } = require('ws');
const { accountView, desktopAccountBackend } = require('./account-backend');

const snapshot = {
  status: 'credential-stored',
  links: { usageUrl: 'https://platform.deepseek.com/usage', topUpUrl: 'https://platform.deepseek.com/topup' },
  attempt: null,
};

test('accountView accepts a no-response login failure', () => {
  const failed = {
    ...snapshot,
    status: 'signed-out',
    attempt: { id: 'attempt-1', phase: 'failed', errorCode: 'no-response' },
  };
  assert.deepEqual(accountView(failed), failed);
});

for (const type of ['snapshot', 'credentials-changed']) {
  test(`account watch unwraps ${type} state updates`, async (t) => {
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    t.after(async () => {
      for (const client of server.clients) client.terminate();
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    });
    await new Promise((resolve) => server.once('listening', resolve));
    const address = server.address();
    assert.equal(typeof address.port, 'number');

    const streams = new Map();
    let opened;
    const openedPromise = new Promise((resolve) => { opened = resolve; });
    const connectedPromise = new Promise((resolve) => {
      server.once('connection', (socket) => {
        socket.on('message', (data) => {
          const frame = JSON.parse(data.toString('utf8'));
          streams.set(frame.endpoint, frame.streamId);
          if (streams.size === 2) opened();
        });
        resolve(socket);
      });
    });

    const outcome = Promise.withResolvers();
    const backend = desktopAccountBackend(
      `http://127.0.0.1:${address.port}`,
      async () => snapshot,
      async () => 'dsh-auth-fixture=signed',
    );
    const stop = backend.watch(
      (value) => {
        try {
          assert.deepEqual(value, snapshot);
          outcome.resolve();
        } catch (error) {
          outcome.reject(error);
        }
      },
      () => outcome.reject(new Error('account watch failed before delivering the update')),
      () => {},
    );
    t.after(stop);

    const socket = await connectedPromise;
    await openedPromise;
    socket.send(JSON.stringify({
      type: 'item',
      streamId: streams.get('account/watch'),
      value: { type, state: snapshot },
    }));
    await outcome.promise;
  });
}
