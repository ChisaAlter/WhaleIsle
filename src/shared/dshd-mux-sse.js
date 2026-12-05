'use strict';

/**
 * Harness `/api/events.mux` is SSE (`text/event-stream`), not WebSocket.
 * Daemon must parse `data:` frames the same way dsh web `readSse` does.
 */

/**
 * @param {unknown} buffer
 * @returns {{ envelopes: object[], rest: string }}
 */
function consumeSse(buffer) {
  let rest = typeof buffer === 'string' ? buffer : '';
  /** @type {object[]} */
  const envelopes = [];
  let boundary = rest.indexOf('\n\n');
  while (boundary !== -1) {
    const chunk = rest.slice(0, boundary);
    rest = rest.slice(boundary + 2);
    const data = chunk
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => line.slice(6))
      .join('');
    if (data) {
      try {
        const full = JSON.parse(data);
        if (full && full.type === 'server-request' && typeof full.rpcId === 'string') {
          envelopes.push(full);
        }
      } catch {
        /* drop malformed frame; keep the stream */
      }
    }
    boundary = rest.indexOf('\n\n');
  }
  return { envelopes, rest };
}

/** Raw uncoalesced chunks starve approval frames; coalesced chunks carry `payload.coalesced = true`. */
const MUX_DROP_EVENT_TYPES = new Set(['assistant/chunk']);

/**
 * @param {unknown} envelope
 * @returns {boolean}
 */
function shouldForwardMuxEnvelope(envelope) {
  const record = envelope && typeof envelope === 'object'
    ? /** @type {Record<string, unknown>} */ (envelope) : null;
  const payload = record && typeof record.payload === 'object' && record.payload !== null
    ? /** @type {Record<string, unknown>} */ (record.payload) : null;
  if (!payload) return true;
  if (payload.type !== 'session/event') return true;
  if (payload.coalesced === true) return true;
  const event = payload.event && typeof payload.event === 'object'
    ? /** @type {Record<string, unknown>} */ (payload.event) : null;
  const eventType = typeof event?.type === 'string' ? event.type : '';
  return !MUX_DROP_EVENT_TYPES.has(eventType);
}

/**
 * Live Gateway WebSocket `/api/remote.mux` logical streams subscribed by the daemon:
 *   `$events`             Cordis `api-session/*` & waterfall approvals/questions
 *   `session/control`     projection/queue/jobs updates
 *   `workspace/follow`    workspace/pin/archive increments
 *   `sessionStatus/follow` authoritative read/unread badges
 */
const MUX_STREAMS = Object.freeze(['$events', 'session/control', 'workspace/follow', 'sessionStatus/follow']);

const SESSION_EMIT_TYPES = Object.freeze({
  'api-session/added': 'host/session-added',
  'api-session/removed': 'host/session-removed',
  'api-session/status': 'host/session-status',
  'api-session/error': 'host/agent-error',
});

const WORKSPACE_INCREMENT_TYPES = Object.freeze({
  upsert: 'host/workspace-changed',
  remove: 'host/workspace-removed',
  order: 'host/workspace-order-changed',
  archived: 'host/archived-sessions-changed',
  pinned: 'host/pinned-sessions-changed',
});

/**
 * @param {unknown} summary
 * @returns {boolean | undefined}
 */
function summaryBlank(summary) {
  if (!summary || typeof summary !== 'object') return undefined;
  const record = /** @type {{ blank?: unknown, projections?: unknown }} */ (summary);
  if (typeof record.blank === 'boolean') return record.blank;
  const projections = record.projections && typeof record.projections === 'object'
    ? /** @type {{ values?: unknown }} */ (record.projections) : null;
  const values = projections && typeof projections.values === 'object' && projections.values !== null
    ? /** @type {{ sessionListMetadata?: unknown }} */ (projections.values) : null;
  const meta = values && typeof values.sessionListMetadata === 'object' && values.sessionListMetadata !== null
    ? /** @type {{ blank?: unknown }} */ (values.sessionListMetadata) : null;
  return typeof meta?.blank === 'boolean' ? meta.blank : undefined;
}

/**
 * @param {Record<string, unknown>} item
 * @returns {Record<string, unknown> | null}
 */
function mapEventsStreamItem(item) {
  if (item.type !== 'emit' || typeof item.event !== 'string') return null;
  if (!Object.hasOwn(SESSION_EMIT_TYPES, item.event)) return null;
  const type = SESSION_EMIT_TYPES[/** @type {keyof typeof SESSION_EMIT_TYPES} */ (item.event)];
  const args = Array.isArray(item.args) ? item.args : [];
  if (item.event === 'api-session/added') {
    const summary = args[0] && typeof args[0] === 'object'
      ? /** @type {Record<string, unknown>} */ (args[0]) : {};
    const blank = summaryBlank(summary);
    return { ...summary, type, sessionId: summary.sessionId, ...(blank === undefined ? {} : { blank }) };
  }
  if (item.event === 'api-session/status') {
    return { type, sessionId: args[0], running: args[1] === true };
  }
  if (item.event === 'api-session/error') {
    return { type, sessionId: args[0], message: typeof args[1] === 'string' ? args[1] : '' };
  }
  return { type, sessionId: args[0] };
}

/**
 * @param {Record<string, unknown>} item
 * @returns {Record<string, unknown> | null}
 */
function mapControlStreamItem(item) {
  if (item.type === 'projection') {
    return { type: 'session/projection', sessionId: item.sessionId, key: item.key, value: item.value, seq: item.seq };
  }
  if (item.type === 'queue') return { type: 'session/queue', sessionId: item.sessionId, items: item.items };
  if (item.type === 'jobs') return { type: 'session/jobs', sessionId: item.sessionId, jobs: item.jobs };
  return null;
}

/**
 * @param {Record<string, unknown>} item
 * @returns {Record<string, unknown> | null}
 */
function mapWorkspaceStreamItem(item) {
  if (typeof item.type !== 'string' || !Object.hasOwn(WORKSPACE_INCREMENT_TYPES, item.type)) return null;
  const type = WORKSPACE_INCREMENT_TYPES[/** @type {keyof typeof WORKSPACE_INCREMENT_TYPES} */ (item.type)];
  const { type: _drop, ...rest } = item;
  return { type, ...rest };
}

/**
 * @param {Record<string, unknown>} item
 * @returns {Record<string, unknown> | null}
 */
function mapSessionStatusItem(item) {
  if (item.type === 'baseline') {
    return { type: 'host/session-status-baseline', items: Array.isArray(item.items) ? item.items : [] };
  }
  if ((item.type === 'changed' || item.type === 'change') && item.state && typeof item.state === 'object') {
    return { type: 'host/session-unread-changed', state: item.state };
  }
  return null;
}

/** @type {Record<string, (item: Record<string, unknown>) => Record<string, unknown> | null>} */
const STREAM_ITEM_MAPPERS = {
  $events: mapEventsStreamItem,
  'session/control': mapControlStreamItem,
  'workspace/follow': mapWorkspaceStreamItem,
  'sessionStatus/follow': mapSessionStatusItem,
};

/**
 * Translate one logical-stream item into the mux payload the client consumes.
 * @param {string} endpoint
 * @param {unknown} value
 * @returns {Record<string, unknown> | null} payload, or null for ready/baseline/unknown items.
 */
function mapRemoteStreamItem(endpoint, value) {
  if (!value || typeof value !== 'object') return null;
  const mapper = Object.hasOwn(STREAM_ITEM_MAPPERS, endpoint) ? STREAM_ITEM_MAPPERS[endpoint] : null;
  return mapper ? mapper(/** @type {Record<string, unknown>} */ (value)) : null;
}

/**
 * @param {unknown} chunk
 * @returns {{ blockIndex: number, deltaType: string, text: string } | null}
 */
function parseChunkDelta(chunk) {
  if (typeof chunk === 'string') {
    return { blockIndex: 0, deltaType: 'text-delta', text: chunk };
  }
  if (!chunk || typeof chunk !== 'object') return null;
  const record = /** @type {Record<string, unknown>} */ (chunk);
  if (typeof record.text !== 'string') return null;
  const deltaType = String(record.type || 'text-delta');
  if (!['text', 'text-delta', 'reasoning', 'reasoning-delta'].includes(deltaType)) return null;
  const blockIndex = Number.isInteger(record.index)
    ? /** @type {number} */ (record.index)
    : (deltaType.startsWith('reasoning') ? -1 : 0);
  return { blockIndex, deltaType, text: record.text };
}

/**
 * Extract merge metadata from an `assistant/chunk` envelope, or null if non-mergeable.
 * @param {unknown} envelope
 * @returns {{ key: string, envelope: Record<string, any>, event: Record<string, any>, blockIndex: number, deltaType: string, text: string } | null}
 */
function extractChunkMergeInfo(envelope) {
  if (!envelope || typeof envelope !== 'object') return null;
  const env = /** @type {Record<string, any>} */ (envelope);
  const payload = env.payload;
  if (!payload || typeof payload !== 'object' || payload.type !== 'session/event') return null;
  const event = payload.event;
  if (!event || typeof event !== 'object' || event.type !== 'assistant/chunk') return null;
  const parsed = parseChunkDelta(event.data?.chunk);
  if (!parsed) return null;
  const sid = String(payload.sessionId || '');
  return {
    key: `${sid}:${parsed.blockIndex}:${parsed.deltaType}`,
    envelope: env,
    event,
    blockIndex: parsed.blockIndex,
    deltaType: parsed.deltaType,
    text: parsed.text,
  };
}

/**
 * Coalesce rapid `assistant/chunk` frames over an interval while flushing immediately
 * before any control, approval, or non-chunk frame so approvals never starve.
 * @param {object} options
 * @param {(envelope: Record<string, any>) => void} options.onEmit
 * @param {number} [options.intervalMs]
 * @param {number} [options.maxBuffered]
 * @returns {{ push: (envelope: Record<string, any>) => void, flush: () => void, clear: () => void }}
 */
function createChunkCoalescer({ onEmit, intervalMs = 80, maxBuffered = 32 }) {
  /** @type {Map<string, { envelope: Record<string, any>, event: Record<string, any>, blockIndex: number, deltaType: string, text: string }>} */
  const buffered = new Map();
  /** @type {(ReturnType<typeof setTimeout> & { unref?: () => void }) | null} */
  let timer = null;

  function cancelTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function flush() {
    cancelTimer();
    if (buffered.size === 0) return;
    const entries = [...buffered.values()];
    buffered.clear();
    for (const entry of entries) {
      const prevData = entry.event.data && typeof entry.event.data === 'object' ? entry.event.data : {};
      const mergedEvent = {
        ...entry.event,
        data: {
          ...prevData,
          chunk: { type: entry.deltaType, index: entry.blockIndex, text: entry.text },
        },
      };
      onEmit({
        ...entry.envelope,
        payload: { ...entry.envelope.payload, coalesced: true, event: mergedEvent },
      });
    }
  }

  /** @param {Record<string, any>} envelope */
  function push(envelope) {
    const info = extractChunkMergeInfo(envelope);
    if (!info) {
      flush();
      onEmit(envelope);
      return;
    }
    const existing = buffered.get(info.key);
    if (existing) {
      existing.text += info.text;
      existing.event = info.event;
      existing.envelope = info.envelope;
    } else {
      if (buffered.size >= maxBuffered) {
        const oldest = buffered.keys().next().value;
        if (oldest !== undefined) buffered.delete(oldest);
      }
      buffered.set(info.key, {
        envelope: info.envelope,
        event: info.event,
        blockIndex: info.blockIndex,
        deltaType: info.deltaType,
        text: info.text,
      });
    }
    if (timer === null) {
      timer = setTimeout(flush, intervalMs);
      if (typeof timer.unref === 'function') timer.unref();
    }
  }

  function clear() {
    cancelTimer();
    buffered.clear();
  }

  return { push, flush, clear };
}

/**
 * @param {number} ms
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<void>}
 */
function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal && signal.aborted) { resolve(undefined); return; }
    /** @type {ReturnType<typeof setTimeout> & { unref?: () => void }} */
    const timer = setTimeout(done, ms);
    if (typeof timer.unref === 'function') timer.unref();
    function done() {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', done);
      resolve(undefined);
    }
    if (signal) signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * @param {Map<unknown, Record<string, unknown>>} map
 * @param {unknown} eventId
 * @param {Record<string, unknown>} payload
 */
function recordPendingEntry(map, eventId, payload) {
  if (map.size >= 512) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(eventId, payload);
}

/**
 * @param {any} value
 * @returns {Record<string, unknown>}
 */
function buildQuestionRequestedPayload(value) {
  const request = value.request && typeof value.request === 'object' ? value.request : {};
  return {
    type: 'question/requested',
    sessionId: value.agentId,
    requestId: request.requestId || value.eventId,
    callId: request.callId || '',
    questions: Array.isArray(request.questions) ? request.questions : [],
  };
}

/**
 * @param {any} value
 * @param {string} eventClientId
 * @param {Record<string, unknown>} payload
 * @returns {{ type: string, rpcId: string, payload: Record<string, unknown> }}
 */
function waterfallEnvelope(value, eventClientId, payload) {
  return {
    type: 'server-request',
    rpcId: `remote-event:${JSON.stringify({ clientId: eventClientId, eventId: value.eventId })}`,
    payload,
  };
}

/**
 * @param {object} ctx
 * @param {any} ctx.value
 * @param {string} ctx.eventClientId
 * @param {Map<unknown, Record<string, unknown>>} ctx.approvals
 * @param {Map<unknown, Record<string, unknown>>} [ctx.questions]
 * @param {(envelope: object) => void} ctx.onEnvelope
 * @param {() => number} ctx.nextSeq
 * @param {string} ctx.endpoint
 * @param {(eventId: unknown) => void} ctx.forwardNext
 * @returns {boolean}
 */
function handleEventControlValue({
  value,
  eventClientId,
  approvals,
  questions,
  onEnvelope,
  nextSeq,
  endpoint,
  forwardNext,
}) {
  if (value?.type === 'waterfall' && eventClientId) {
    if (value.event === 'approval/request') {
      const request = value.request || {};
      const payload = {
        type: 'approval/requested',
        sessionId: value.agentId,
        approvalId: request.requestId || value.eventId,
        toolName: request.toolName,
        reason: request.reason || '',
      };
      recordPendingEntry(approvals, value.eventId, payload);
      onEnvelope(waterfallEnvelope(value, eventClientId, payload));
    } else if (value.event === 'user-questions/request') {
      const payload = buildQuestionRequestedPayload(value);
      if (questions) recordPendingEntry(questions, value.eventId, payload);
      onEnvelope(waterfallEnvelope(value, eventClientId, payload));
    } else {
      forwardNext(value.eventId);
    }
    return true;
  }
  if (value?.type === 'cancel') {
    const approval = approvals.get(value.eventId);
    if (approval) {
      approvals.delete(value.eventId);
      onEnvelope({
        type: 'server-request',
        rpcId: `${endpoint}#${nextSeq()}`,
        payload: { type: 'approval/resolved', sessionId: approval.sessionId, approvalId: approval.approvalId },
      });
    }
    const question = questions?.get(value.eventId);
    if (question && questions) {
      questions.delete(value.eventId);
      onEnvelope({
        type: 'server-request',
        rpcId: `${endpoint}#${nextSeq()}`,
        payload: {
          type: 'question/resolved',
          sessionId: question.sessionId,
          requestId: question.requestId,
          callId: question.callId,
        },
      });
    }
    return true;
  }
  return false;
}

/**
 * Minimal WebSocket surface this loop needs.
 * @typedef {Object} MuxSocket
 * @property {number} readyState
 * @property {(data: string) => void} send
 * @property {() => void} close
 * @property {(type: string, listener: (event: unknown) => void) => void} addEventListener
 */

/**
 * @param {object} ctx
 * @param {unknown} ctx.rawData
 * @param {Map<string, string>} ctx.streamIds
 * @param {() => string} ctx.getClientId
 * @param {(id: string) => void} ctx.setClientId
 * @param {Map<unknown, Record<string, unknown>>} ctx.approvals
 * @param {Map<unknown, Record<string, unknown>>} ctx.questions
 * @param {{ push: (envelope: Record<string, any>) => void, flush: () => void }} ctx.coalescer
 * @param {(envelope: object) => void} ctx.onEnvelope
 * @param {() => number} ctx.nextSeq
 * @param {(eventId: unknown) => void} ctx.forwardNext
 * @returns {boolean} true if a valid subscribed stream item was handled.
 */
function dispatchRawSocketFrame({
  rawData,
  streamIds,
  getClientId,
  setClientId,
  approvals,
  questions,
  coalescer,
  onEnvelope,
  nextSeq,
  forwardNext,
}) {
  let frame;
  try {
    frame = JSON.parse(typeof rawData === 'string'
      ? rawData : Buffer.from(/** @type {Uint8Array} */ (rawData)).toString('utf8'));
  } catch { return false; }
  if (!frame || frame.type !== 'item') return false;
  const endpoint = streamIds.get(frame.streamId);
  if (!endpoint) return false;
  const value = frame.value;
  if (endpoint === '$events' && value?.type === 'ready') {
    setClientId(value.clientId);
    return true;
  }
  if (endpoint === '$events' && handleEventControlValue({
    value,
    eventClientId: getClientId(),
    approvals,
    questions,
    onEnvelope: (envelope) => { coalescer.flush(); onEnvelope(envelope); },
    nextSeq,
    endpoint,
    forwardNext,
  })) {
    return true;
  }
  const payload = mapRemoteStreamItem(endpoint, value);
  if (!payload) return true;
  const envelope = { type: 'server-request', rpcId: `${endpoint}#${nextSeq()}`, payload };
  coalescer.push(envelope);
  return true;
}

/**
 * Keep the catalog streams open until `signal` aborts; reconnect with backoff
 * when the socket closes. Resolves only on abort; rejects only on a bad origin.
 * @param {object} options
 * @param {string} options.origin
 * @param {string | null | undefined} [options.cookie]
 * @param {(envelope: object) => void} options.onEnvelope
 * @param {() => void} [options.onDisconnect]
 * @param {AbortSignal} [options.signal]
 * @param {unknown} [options.WebSocketImpl]
 * @param {unknown} [options.fetchImpl]
 * @param {number} [options.reconnectDelayMs]
 * @param {number} [options.coalesceIntervalMs]
 * @returns {Promise<void>}
 */
async function openMuxSse({
  origin,
  cookie,
  onEnvelope,
  onDisconnect,
  signal,
  WebSocketImpl,
  fetchImpl,
  reconnectDelayMs = 1_000,
  coalesceIntervalMs = 80,
}) {
  const { assertLoopbackHarnessOrigin, sanitizeHarnessCookie, forwardRemoteEventResult } = require('./dshd-host-tunnel.js');
  const originUrl = new URL(assertLoopbackHarnessOrigin(origin));
  const target = new URL('/api/remote.mux', `${originUrl.origin}/`);
  target.protocol = 'ws:';
  const WS = WebSocketImpl || globalThis.WebSocket;
  if (typeof WS !== 'function') throw new Error('mux: WebSocket unavailable');
  const SocketCtor = /** @type {new (url: string, options?: { headers?: Record<string, string> }) => MuxSocket} */ (WS);
  const pair = sanitizeHarnessCookie(cookie);
  let seq = 0;
  let attempt = 0;

  while (!(signal && signal.aborted)) {
    const streamIds = new Map(MUX_STREAMS.map((endpoint) => /** @type {[string, string]} */ ([
      `mux-${endpoint}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      endpoint,
    ])));
    /** @type {{ headers: Record<string, string> }} */
    const options = { headers: {} };
    if (pair) options.headers.Cookie = pair;
    const socket = new SocketCtor(target.href, options);
    let eventClientId = '';
    /** @type {Map<unknown, Record<string, unknown>>} */
    const approvals = new Map();
    /** @type {Map<unknown, Record<string, unknown>>} */
    const questions = new Map();
    let sawItem = false;
    const emitChecked = (/** @type {Record<string, any>} */ envelope) => {
      if (shouldForwardMuxEnvelope(envelope)) {
        try { onEnvelope(envelope); } catch { /* listener errors must not kill the loop */ }
      }
    };
    const coalescer = createChunkCoalescer({ onEmit: emitChecked, intervalMs: coalesceIntervalMs });

    await new Promise((resolve) => {
      let closed = false;
      const finish = () => {
        if (closed) return;
        closed = true;
        coalescer.clear();
        if (signal) signal.removeEventListener('abort', onAbort);
        onDisconnect?.();
        resolve(undefined);
      };
      function onAbort() {
        try {
          if (socket.readyState === 1) {
            for (const streamId of streamIds.keys()) socket.send(JSON.stringify({ type: 'cancel', streamId }));
          }
          socket.close();
        } catch { /* teardown */ }
        finish();
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      socket.addEventListener('open', () => {
        try {
          for (const [streamId, endpoint] of streamIds) {
            socket.send(JSON.stringify({ type: 'open', streamId, endpoint, payload: { args: {} } }));
          }
        } catch { /* close event follows */ }
      });
      socket.addEventListener('message', (event) => {
        const handled = dispatchRawSocketFrame({
          rawData: /** @type {{ data?: unknown }} */ (event).data,
          streamIds,
          getClientId: () => eventClientId,
          setClientId: (id) => { eventClientId = id; },
          approvals,
          questions,
          coalescer,
          onEnvelope: emitChecked,
          nextSeq: () => { seq += 1; return seq; },
          forwardNext: (eventId) => {
            void forwardRemoteEventResult({
              origin, cookie, signal, fetchImpl, clientId: eventClientId,
              eventId, outcome: { kind: 'next' },
            }).catch(() => socket.close());
          },
        });
        if (handled) sawItem = true;
      });
      socket.addEventListener('error', () => { /* close follows */ });
      socket.addEventListener('close', finish);
    });

    if (signal && signal.aborted) break;
    attempt = sawItem ? 0 : attempt + 1;
    await sleep(Math.min(reconnectDelayMs * (2 ** Math.min(attempt, 4)), 15_000), signal);
  }
}

module.exports = {
  MUX_STREAMS,
  consumeSse,
  createChunkCoalescer,
  mapRemoteStreamItem,
  openMuxSse,
  shouldForwardMuxEnvelope,
};
