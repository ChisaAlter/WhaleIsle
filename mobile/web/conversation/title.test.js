import test from 'node:test';
import assert from 'node:assert/strict';
import { isBlankSession, sessionTitle } from './title.js';

test('sessionTitle prefers projection title over a leftover blank flag', () => {
  assert.equal(sessionTitle({
    sessionId: 'abcdefghij',
    blank: true,
    projections: { values: { title: '验证连接并生成验证码' } },
  }), '验证连接并生成验证码');
});

test('sessionTitle prefers blank then projection then short id', () => {
  assert.equal(sessionTitle({ sessionId: 'abcdefghij', blank: true }), '新会话');
  assert.equal(sessionTitle({
    sessionId: 'abcdefghij',
    blank: false,
    projections: { values: { title: '修远程' } },
  }), '修远程');
  assert.equal(sessionTitle({ sessionId: 'abcdefghij', blank: false }), 'abcdefg');
});

test('isBlankSession matches desktop zero-turn semantics even when renamed and honors sessionListMetadata.blank', () => {
  assert.equal(isBlankSession({ blank: true }), true);
  assert.equal(isBlankSession({
    blank: true,
    projections: { values: { title: 'QA_F-NONGIT' } },
  }), true);
  assert.equal(isBlankSession({
    blank: true,
    projections: { values: { title: 'Started', sessionListMetadata: { blank: false } } },
  }), false);
  assert.equal(isBlankSession({
    blank: false,
    projections: { values: { sessionListMetadata: { blank: true } } },
  }), true);
  assert.equal(isBlankSession({ blank: false }), false);
});
