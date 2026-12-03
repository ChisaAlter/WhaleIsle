'use strict';

const http = require('node:http');
const https = require('node:https');
const { readBodyLimited } = require('../../shared/secret');
const { createCloudError, errorMessageOf, normalizeNonEmptyId, normalizeServerOrigin } = require('./crypto-envelope');

const DEFAULT_MAX_PROXY_BODY_BYTES = 16 * 1024 * 1024;
const PROXY_PREFIX = '/cloud-proxy/';
const STRIPPED_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-length',
  'cookie',
  'authorization',
  'origin',
  'referer',
]);
const STRIPPED_RESPONSE_HEADERS = new Set([
  'set-cookie',
  'set-cookie2',
  'www-authenticate',
  'authorization',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-encoding',
  'content-length',
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'access-control-allow-headers',
  'access-control-allow-methods',
]);

/**
 * Verify TCP peer is loopback (`127.0.0.1` or `::1` or IPv4-mapped `::ffff:127.0.0.1`).
 * @param {string | undefined} remoteAddress
 * @returns {boolean}
 */
function isLoopbackAddress(remoteAddress) {
  return remoteAddress === '127.0.0.1'
    || remoteAddress === '::1'
    || remoteAddress === '::ffff:127.0.0.1';
}

/**
 * Determine safe loopback CORS `Access-Control-Allow-Origin` value if the request
 * comes from the desktop Harness loopback renderer.
 * @param {string | undefined} originHeader
 * @param {string | null} allowedOrigin
 * @returns {string | null}
 */
function resolveLoopbackCorsOrigin(originHeader, allowedOrigin) {
  if (typeof originHeader !== 'string' || !originHeader.trim()) return null;
  if (allowedOrigin) {
    try {
      const normalized = new URL(originHeader).origin;
      return normalized === new URL(allowedOrigin).origin ? normalized : null;
    } catch {
      return null;
    }
  }
  try {
    const parsed = new URL(originHeader);
    const isLoopbackHost = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]';
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && isLoopbackHost) {
      return parsed.origin;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Parse `/cloud-proxy/<spaceId>/<upstreamPathAndQuery>` strictly rejecting path traversal.
 * @param {string | undefined} rawUrl
 * @returns {{ spaceId: string, upstreamPath: string } | null}
 */
function parseProxyTarget(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith(PROXY_PREFIX)) return null;
  const qIndex = rawUrl.indexOf('?');
  const pathOnly = qIndex >= 0 ? rawUrl.slice(0, qIndex) : rawUrl;
  const query = qIndex >= 0 ? rawUrl.slice(qIndex) : '';
  const rest = pathOnly.slice(PROXY_PREFIX.length);
  const slashIdx = rest.indexOf('/');
  if (slashIdx <= 0) return null;
  const rawSpaceId = rest.slice(0, slashIdx);
  const rawUpstreamPath = rest.slice(slashIdx);

  let spaceId;
  try {
    spaceId = normalizeNonEmptyId(decodeURIComponent(rawSpaceId), 'spaceId', 256);
  } catch {
    return null;
  }
  if (/[/\\]/.test(spaceId) || spaceId === '.' || spaceId === '..') return null;

  const segments = rawUpstreamPath.split('/').filter(Boolean);
  for (const seg of segments) {
    let decoded = seg;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      return null;
    }
    if (decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\')) {
      return null;
    }
  }
  const normalizedPath = segments.length > 0 ? `/${segments.join('/')}` : '/';
  return {
    spaceId,
    upstreamPath: `${normalizedPath}${query}`,
  };
}

/**
 * Write JSON error response without leaking session tokens.
 * @param {import('http').ServerResponse} res
 * @param {number} statusCode
 * @param {string} code
 * @param {string} message
 * @param {Record<string, string>} extraHeaders
 */
function sendJsonError(res, statusCode, code, message, extraHeaders) {
  if (res.headersSent || res.writableEnded) return;
  const body = Buffer.from(JSON.stringify({ ok: false, error: { code, message } }), 'utf8');
  res.writeHead(statusCode, {
    ...extraHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.byteLength),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/**
 * Build loopback CORS headers for a validated request origin.
 * @param {string | null} corsOrigin
 * @returns {Record<string, string>}
 */
function buildCorsHeaders(corsOrigin) {
  if (!corsOrigin) return {};
  return {
    'Access-Control-Allow-Origin': corsOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, X-Request-Id, X-Wisle-Space-Id',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

/**
 * Copy safe request headers while stripping cookies/auth/hop-by-hop headers and
 * injecting the main-process Wisle Bearer JWT + `X-Wisle-Space-Id`.
 * @param {import('http').IncomingMessage} req
 * @param {string} accessToken
 * @param {string} spaceId
 * @returns {Record<string, string>}
 */
function buildUpstreamHeaders(req, accessToken, spaceId) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const [key, value] of Object.entries(req.headers || {})) {
    const lower = key.toLowerCase();
    if (STRIPPED_REQUEST_HEADERS.has(lower)) continue;
    if (typeof value === 'string') out[key] = value;
    else if (Array.isArray(value)) out[key] = value.join(', ');
  }
  out.authorization = `Bearer ${accessToken}`;
  out['x-wisle-space-id'] = spaceId;
  return out;
}

/**
 * Copy safe upstream response headers while hiding auth/cookie headers from renderer.
 * @param {Headers} upstreamHeaders
 * @param {Record<string, string>} corsHeaders
 * @returns {Record<string, string>}
 */
function buildClientResponseHeaders(upstreamHeaders, corsHeaders) {
  /** @type {Record<string, string>} */
  const out = { ...corsHeaders, 'Cache-Control': 'no-store' };
  upstreamHeaders.forEach((value, key) => {
    if (STRIPPED_RESPONSE_HEADERS.has(key.toLowerCase())) return;
    out[key] = value;
  });
  return out;
}

/**
 * Write minimal HTTP rejection response on an un-upgraded socket and close cleanly.
 * @param {import('node:stream').Duplex} socket
 * @param {number} statusCode
 * @param {string} reasonPhrase
 */
function writeUpgradeRejection(socket, statusCode, reasonPhrase) {
  if (socket.destroyed) return;
  const safeReason = String(reasonPhrase || 'Error').replace(/[\r\n]+/g, ' ').trim() || 'Error';
  if (socket.writable) {
    socket.end(
      `HTTP/1.1 ${statusCode} ${safeReason}\r\nConnection: close\r\nContent-Length: 0\r\nCache-Control: no-store\r\n\r\n`,
    );
  } else {
    socket.destroy();
  }
}

/**
 * Serialize safe HTTP 101 Switching Protocols response headers without leaking auth/cookies.
 * @param {import('node:http').IncomingHttpHeaders} upstreamHeaders
 * @returns {string}
 */
function buildClientUpgradeResponse(upstreamHeaders) {
  const lines = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
  ];
  for (const [key, value] of Object.entries(upstreamHeaders || {})) {
    const lower = key.toLowerCase();
    if (lower === 'upgrade' || STRIPPED_RESPONSE_HEADERS.has(lower)) continue;
    const values = Array.isArray(value) ? value : (typeof value === 'string' ? [value] : []);
    for (const item of values) {
      const clean = String(item).replace(/[\r\n]+/g, ' ');
      lines.push(`${key}: ${clean}`);
    }
  }
  return `${lines.join('\r\n')}\r\n\r\n`;
}

/**
 * Bridge client and upstream upgraded sockets bidirectionally with mutual teardown.
 * @param {import('node:net').Socket | import('node:stream').Duplex} clientSocket
 * @param {import('node:net').Socket | import('node:stream').Duplex} upstreamSocket
 * @param {Buffer} clientHead
 * @param {Buffer} upstreamHead
 * @param {import('node:http').IncomingHttpHeaders} upstreamHeaders
 * @param {{ add(sock: import('node:stream').Duplex): any, delete(sock: import('node:stream').Duplex): boolean }} activeSockets
 */
function bridgeUpgradedSockets(clientSocket, upstreamSocket, clientHead, upstreamHead, upstreamHeaders, activeSockets) {
  if ('setNoDelay' in clientSocket && typeof clientSocket.setNoDelay === 'function') clientSocket.setNoDelay(true);
  if ('setNoDelay' in upstreamSocket && typeof upstreamSocket.setNoDelay === 'function') upstreamSocket.setNoDelay(true);
  activeSockets.add(clientSocket);
  activeSockets.add(upstreamSocket);
  clientSocket.write(buildClientUpgradeResponse(upstreamHeaders));
  if (clientHead && clientHead.length > 0) upstreamSocket.write(clientHead);
  if (upstreamHead && upstreamHead.length > 0) clientSocket.write(upstreamHead);
  const cleanup = () => {
    activeSockets.delete(clientSocket);
    activeSockets.delete(upstreamSocket);
    if (!clientSocket.destroyed) clientSocket.destroy();
    if (!upstreamSocket.destroyed) upstreamSocket.destroy();
  };
  clientSocket.once('error', cleanup);
  clientSocket.once('close', cleanup);
  upstreamSocket.once('error', cleanup);
  upstreamSocket.once('close', cleanup);
  clientSocket.pipe(upstreamSocket);
  upstreamSocket.pipe(clientSocket);
}

/**
 * Validate loopback peer, optional Origin, target path, and active Wisle session for WebSocket upgrade.
 * @param {import('node:http').IncomingMessage} req
 * @param {{ getSession: () => { serverOrigin: string, accessToken: string } | null, getAllowedOrigin?: () => string | null }} options
 * @returns {{ ok: true, target: { spaceId: string, upstreamPath: string }, accessToken: string, upstreamOrigin: string } | { ok: false, status: number, reason: string }}
 */
function validateProxyUpgradeRequest(req, options) {
  if (!isLoopbackAddress(req.socket?.remoteAddress)) {
    return { ok: false, status: 403, reason: 'Forbidden' };
  }
  const allowedOrigin = typeof options.getAllowedOrigin === 'function' ? options.getAllowedOrigin() : null;
  const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (rawOrigin !== undefined && !resolveLoopbackCorsOrigin(rawOrigin, allowedOrigin)) {
    return { ok: false, status: 403, reason: 'Forbidden' };
  }
  if (String(req.headers.upgrade || '').toLowerCase() !== 'websocket') {
    return { ok: false, status: 400, reason: 'Bad Request' };
  }
  const target = parseProxyTarget(req.url);
  if (!target) return { ok: false, status: 404, reason: 'Not Found' };
  const session = options.getSession();
  if (!session || typeof session.accessToken !== 'string' || !session.accessToken.trim() || typeof session.serverOrigin !== 'string') {
    return { ok: false, status: 401, reason: 'Unauthorized' };
  }
  try {
    return { ok: true, target, accessToken: session.accessToken, upstreamOrigin: normalizeServerOrigin(session.serverOrigin) };
  } catch {
    return { ok: false, status: 502, reason: 'Bad Gateway' };
  }
}

/**
 * Open an authenticated upstream WebSocket upgrade request and pipe it back to the loopback client.
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:stream').Duplex} socket
 * @param {Buffer} head
 * @param {{ target: { spaceId: string, upstreamPath: string }, accessToken: string, upstreamOrigin: string }} validated
 * @param {{ add(sock: import('node:stream').Duplex): any, delete(sock: import('node:stream').Duplex): boolean }} activeSockets
 */
function forwardUpgradeRequest(req, socket, head, validated, activeSockets) {
  const upstreamUrl = new URL(validated.target.upstreamPath, validated.upstreamOrigin);
  const headers = buildUpstreamHeaders(req, validated.accessToken, validated.target.spaceId);
  headers.connection = 'Upgrade';
  headers.upgrade = 'websocket';
  const transport = upstreamUrl.protocol === 'https:' ? https : http;
  let settled = false;
  activeSockets.add(socket);
  const upReq = transport.request(upstreamUrl, { method: 'GET', headers, agent: false });
  const detachEarly = () => {
    socket.off('close', onClientEarlyEnd);
    socket.off('error', onClientEarlyEnd);
  };
  const onClientEarlyEnd = () => {
    activeSockets.delete(socket);
    if (settled) return;
    settled = true;
    upReq.destroy();
  };
  socket.once('close', onClientEarlyEnd);
  socket.once('error', onClientEarlyEnd);
  upReq.once('upgrade', (upRes, upSocket, upHead) => {
    if (settled || socket.destroyed) {
      activeSockets.delete(socket);
      upSocket.destroy();
      return;
    }
    settled = true;
    detachEarly();
    bridgeUpgradedSockets(socket, upSocket, head, upHead, upRes.headers, activeSockets);
  });
  upReq.once('response', (upRes) => {
    upRes.resume();
    activeSockets.delete(socket);
    if (settled) return;
    settled = true;
    detachEarly();
    const status = upRes.statusCode && upRes.statusCode >= 400 ? upRes.statusCode : 502;
    const reason = upRes.statusCode && upRes.statusCode >= 400 && upRes.statusMessage ? upRes.statusMessage : 'Bad Gateway';
    writeUpgradeRejection(socket, status, reason);
  });
  upReq.once('error', () => {
    activeSockets.delete(socket);
    if (settled) return;
    settled = true;
    detachEarly();
    writeUpgradeRejection(socket, 502, 'Bad Gateway');
  });
  upReq.end();
}

/**
 * Create a main-process loopback reverse proxy (`/cloud-proxy/<spaceId>/*`).
 * Eliminates browser CORS issues for the renderer while keeping Wisle Bearer JWT
 * strictly inside the main process.
 * @param {{
 *   getSession: () => { serverOrigin: string, accessToken: string } | null,
 *   getAllowedOrigin?: () => string | null,
 *   fetchImpl?: typeof fetch,
 *   maxBodyBytes?: number,
 * }} options
 */
function createCloudProxyServer(options) {
  if (!options || typeof options.getSession !== 'function') {
    throw createCloudError('VALIDATION_ERROR', 'createCloudProxyServer requires getSession');
  }
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : fetch;
  const maxBodyBytes = Number.isFinite(options.maxBodyBytes) && Number(options.maxBodyBytes) > 0
    ? Number(options.maxBodyBytes)
    : DEFAULT_MAX_PROXY_BODY_BYTES;

  /** @type {http.Server | null} */
  let server = null;
  /** @type {string | null} */
  let baseUrl = null;

  /**
   * Read optional HTTP request body within size bounds, writing 4xx on failure.
   * @param {import('http').IncomingMessage} req
   * @param {import('http').ServerResponse} res
   * @param {string} method
   * @param {Record<string, string>} corsHeaders
   * @returns {Promise<{ ok: true, body: Buffer | undefined } | { ok: false }>}
   */
  async function readOptionalRequestBody(req, res, method, corsHeaders) {
    if (method === 'GET' || method === 'HEAD') return { ok: true, body: undefined };
    try {
      const buf = /** @type {Buffer} */ (await readBodyLimited(req, maxBodyBytes, { buffer: true, res }));
      return { ok: true, body: buf.length > 0 ? buf : undefined };
    } catch (error) {
      const status = /** @type {any} */ (error)?.code === 'BODY_TOO_LARGE' ? 413 : 400;
      sendJsonError(res, status, 'PROXY_BODY_ERROR', errorMessageOf(error), corsHeaders);
      return { ok: false };
    }
  }

  /**
   * Forward authorized proxy request to configured upstream origin with server Bearer JWT.
   * @param {import('http').IncomingMessage} req
   * @param {import('http').ServerResponse} res
   * @param {{ spaceId: string, upstreamPath: string }} target
   * @param {{ serverOrigin: string, accessToken: string }} session
   * @param {Record<string, string>} corsHeaders
   */
  async function forwardAuthorizedRequest(req, res, target, session, corsHeaders) {
    let upstreamOrigin;
    try {
      upstreamOrigin = normalizeServerOrigin(session.serverOrigin);
    } catch {
      sendJsonError(res, 502, 'INVALID_SERVER_ORIGIN', 'Configured serverOrigin is invalid', corsHeaders);
      return;
    }

    const method = (req.method || 'GET').toUpperCase();
    const bodyOutcome = await readOptionalRequestBody(req, res, method, corsHeaders);
    if (!bodyOutcome.ok) return;

    const targetUrl = new URL(target.upstreamPath, upstreamOrigin).toString();
    const upstreamHeaders = buildUpstreamHeaders(req, session.accessToken, target.spaceId);
    try {
      const upstreamRes = await fetchImpl(targetUrl, {
        method,
        headers: upstreamHeaders,
        body: bodyOutcome.body ? /** @type {BodyInit} */ (/** @type {unknown} */ (bodyOutcome.body)) : undefined,
        redirect: 'manual',
      });
      const respBuf = Buffer.from(await upstreamRes.arrayBuffer());
      const clientHeaders = buildClientResponseHeaders(upstreamRes.headers, corsHeaders);
      clientHeaders['Content-Length'] = String(respBuf.byteLength);
      res.writeHead(upstreamRes.status, clientHeaders);
      res.end(respBuf);
    } catch {
      sendJsonError(res, 502, 'PROXY_UPSTREAM_ERROR', 'Failed to reach configured cloud server', corsHeaders);
    }
  }

  /**
   * @param {import('http').IncomingMessage} req
   * @param {import('http').ServerResponse} res
   */
  async function handleRequest(req, res) {
    if (!isLoopbackAddress(req.socket?.remoteAddress)) {
      sendJsonError(res, 403, 'FORBIDDEN', 'Loopback access only', {});
      return;
    }
    const allowedOrigin = typeof options.getAllowedOrigin === 'function' ? options.getAllowedOrigin() : null;
    const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const corsOrigin = resolveLoopbackCorsOrigin(rawOrigin, allowedOrigin);
    if (rawOrigin && !corsOrigin) {
      sendJsonError(res, 403, 'CORS_ORIGIN_DENIED', 'Origin is not authorized for local cloud proxy', {});
      return;
    }
    const corsHeaders = buildCorsHeaders(corsOrigin);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    const parsedTarget = parseProxyTarget(req.url);
    if (!parsedTarget) {
      sendJsonError(res, 404, 'PROXY_ROUTE_NOT_FOUND', 'Expected /cloud-proxy/<spaceId>/*', corsHeaders);
      return;
    }

    const session = options.getSession();
    if (!session || typeof session.accessToken !== 'string' || !session.accessToken.trim()) {
      sendJsonError(res, 401, 'CLOUD_NOT_SIGNED_IN', 'Cloud account is not signed in', corsHeaders);
      return;
    }

    await forwardAuthorizedRequest(req, res, parsedTarget, session, corsHeaders);
  }

  /**
   * Bind the loopback proxy HTTP server on `127.0.0.1:0`.
   * @returns {Promise<string>}
   */
  /** @type {Set<import('node:stream').Duplex>} */
  const rawUpgradeSockets = new Set();
  /** @type {Set<() => void>} */
  const drainWaiters = new Set();
  const activeUpgradeSockets = {
    /** @param {import('node:stream').Duplex} sock */
    add(sock) {
      rawUpgradeSockets.add(sock);
      return activeUpgradeSockets;
    },
    /** @param {import('node:stream').Duplex} sock */
    delete(sock) {
      const deleted = rawUpgradeSockets.delete(sock);
      if (deleted && rawUpgradeSockets.size === 0) {
        for (const wake of [...drainWaiters]) wake();
        drainWaiters.clear();
      }
      return deleted;
    },
  };

  async function start() {
    if (server && baseUrl) return baseUrl;
    const srv = http.createServer((req, res) => {
      void handleRequest(req, res);
    });
    srv.on('upgrade', (req, socket, head) => {
      const validated = validateProxyUpgradeRequest(req, options);
      if (!validated.ok) {
        writeUpgradeRejection(socket, validated.status, validated.reason);
        return;
      }
      forwardUpgradeRequest(req, socket, head, validated, activeUpgradeSockets);
    });
    await new Promise((resolve, reject) => {
      const onError = (/** @type {Error} */ err) => {
        srv.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        srv.off('error', onError);
        resolve(undefined);
      };
      srv.once('error', onError);
      srv.once('listening', onListening);
      srv.listen(0, '127.0.0.1');
    });
    const addr = srv.address();
    if (!addr || typeof addr === 'string' || !addr.port) {
      srv.close();
      throw createCloudError('PROXY_START_FAILED', 'Failed to bind loopback cloud proxy listener');
    }
    server = srv;
    baseUrl = `http://127.0.0.1:${addr.port}/cloud-proxy`;
    return baseUrl;
  }

  /**
   * Close the loopback proxy server gracefully.
   * @param {{ drainTimeoutMs?: number }} [stopOpts]
   * @returns {Promise<void>}
   */
  async function stop(stopOpts = {}) {
    const srv = server;
    const drainTimeoutMs = Number.isFinite(stopOpts?.drainTimeoutMs) && Number(stopOpts.drainTimeoutMs) > 0
      ? Number(stopOpts.drainTimeoutMs)
      : 0;
    if (drainTimeoutMs > 0 && rawUpgradeSockets.size > 0) {
      await new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          drainWaiters.delete(finish);
          clearTimeout(timer);
          resolve(undefined);
        };
        const timer = setTimeout(finish, drainTimeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
        drainWaiters.add(finish);
        if (rawUpgradeSockets.size === 0) finish();
      });
    }
    server = null;
    baseUrl = null;
    for (const sock of rawUpgradeSockets) {
      if (!sock.destroyed) sock.destroy();
    }
    rawUpgradeSockets.clear();
    if (!srv) return;
    await new Promise((resolve) => {
      if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
      srv.close(() => resolve(undefined));
    });
  }

  return {
    start,
    stop,
    getBaseUrl: () => baseUrl,
    isRunning: () => server !== null,
  };
}

module.exports = {
  createCloudProxyServer,
};
