import { CloudGatewayError, createCloudId } from './cloud-api.js';

export const SUBPROTOCOL_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/**
 * @param {string} accessToken
 * @returns {{ canCarrySubprotocol: boolean, protocols: string[] }}
 */
export function buildWsProtocols(accessToken) {
  const canCarrySubprotocol = SUBPROTOCOL_TOKEN_RE.test(accessToken);
  return {
    canCarrySubprotocol,
    protocols: canCarrySubprotocol ? ['wisle.v1', `bearer.${accessToken}`] : ['wisle.v1'],
  };
}

/**
 * @param {WebSocket | null} ws
 * @param {Record<string, unknown>} frame
 */
export function sendGatewayJson(ws, frame) {
  if (!ws || ws.readyState !== 1) {
    throw new CloudGatewayError('云端连接已断开，草稿已保留', {
      code: 'CONNECTION_CLOSED',
      retryable: true,
    });
  }
  ws.send(JSON.stringify(frame));
}

/**
 * @param {unknown} rawData
 * @returns {Record<string, any> | null}
 */
export function parseGatewayJson(rawData) {
  try {
    const parsed = JSON.parse(typeof rawData === 'string' ? rawData : String(rawData));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * @param {Map<any, { resolve: (...args: any[]) => void, reject: (err: Error) => void, timer: ReturnType<typeof setTimeout> }>} map
 * @param {Error} error
 */
export function rejectPendingMap(map, error) {
  for (const [key, entry] of map.entries()) {
    clearTimeout(entry.timer);
    map.delete(key);
    entry.reject(error);
  }
}

/**
 * @param {WebSocket | null} ws
 * @param {Map<any, { resolve: (val: any) => void, reject: (err: Error) => void, timer: ReturnType<typeof setTimeout> }>} pendingMap
 * @param {any} key
 * @param {number} timeoutMs
 * @param {string} timeoutMsg
 * @param {string} timeoutCode
 * @param {Record<string, unknown>} frame
 * @param {Record<string, any>} [extra]
 * @returns {Promise<any>}
 */
export function dispatchTrackedFrame(ws, pendingMap, key, timeoutMs, timeoutMsg, timeoutCode, frame, extra = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingMap.delete(key);
      reject(new CloudGatewayError(timeoutMsg, { code: timeoutCode, retryable: true }));
    }, timeoutMs);
    pendingMap.set(key, { ...extra, resolve, reject, timer });
    try {
      sendGatewayJson(ws, frame);
    } catch (err) {
      clearTimeout(timer);
      pendingMap.delete(key);
      reject(err);
    }
  });
}

/**
 * @param {WebSocket | null} ws
 * @param {string} spaceId
 */
export function sendMuxSubscribeFrame(ws, spaceId) {
  sendGatewayJson(ws, {
    type: 'dshd.host.mux.subscribe',
    requestId: createCloudId('mux'),
    ...(spaceId ? { spaceId } : {}),
  });
}

/**
 * @param {Map<number, { resolve: () => void, reject: (err: Error) => void, timer: ReturnType<typeof setTimeout> }>} pendingPings
 * @param {Record<string, any>} frame
 */
export function resolveGatewayPong(pendingPings, frame) {
  const seq = typeof frame.seq === 'number' ? frame.seq : null;
  const direct = seq !== null ? pendingPings.get(seq) : undefined;
  if (seq !== null && direct) {
    clearTimeout(direct.timer);
    pendingPings.delete(seq);
    direct.resolve();
    return;
  }
  for (const [k, entry] of pendingPings.entries()) {
    clearTimeout(entry.timer);
    pendingPings.delete(k);
    entry.resolve();
  }
}

/**
 * @param {Map<string, { spaceId: string, resolve: (ack: any) => void, reject: (err: Error) => void, timer: ReturnType<typeof setTimeout> }>} pendingSpaceSelects
 * @param {Map<string, { resolve: (val: any) => void, reject: (err: Error) => void, timer: ReturnType<typeof setTimeout> }>} pendingRequests
 * @param {Record<string, any>} frame
 * @param {Record<string, any> | null} fallbackAck
 */
export function resolveGatewayRpcResponse(pendingSpaceSelects, pendingRequests, frame, fallbackAck) {
  const payload = frame.payload;
  const requestId = typeof payload?.requestId === 'string' ? payload.requestId : '';
  if (!requestId) return;

  const pendingSelect = pendingSpaceSelects.get(requestId);
  if (pendingSelect) {
    clearTimeout(pendingSelect.timer);
    pendingSpaceSelects.delete(requestId);
    if (payload?.ok === true) {
      pendingSelect.resolve(payload.value ?? fallbackAck);
    } else {
      pendingSelect.reject(new CloudGatewayError(
        String(payload?.error || '切换云端空间失败'),
        { code: 'SPACE_SELECT_FAILED' },
      ));
    }
    return;
  }

  const entry = pendingRequests.get(requestId);
  if (entry) {
    clearTimeout(entry.timer);
    pendingRequests.delete(requestId);
    entry.resolve(payload);
  }
}

/**
 * @param {Set<(frame: { rpcId?: string, envelope: any }) => void>} listeners
 * @param {Record<string, any>} frame
 */
export function emitGatewayMuxFrame(listeners, frame) {
  const muxFrame = {
    rpcId: frame.payload?.rpcId,
    envelope: frame.payload?.envelope ?? null,
  };
  for (const listener of [...listeners]) {
    try {
      listener(muxFrame);
    } catch { /* isolate consumer errors */ }
  }
}
