'use strict';

const crypto = require('crypto');
const http = require('http');
const { constantTimeEqual } = require('../../shared/secret');
const { openExternalHttp } = require('../open-external');
const {
  createCloudError,
  errorMessageOf,
  normalizeNonEmptyId,
  normalizeServerOrigin,
  sha256Base64Url,
} = require('./crypto-envelope');

const DEFAULT_CLIENT_ID = 'wisle-desktop';
const DEFAULT_FLOW_TTL_MS = 5 * 60 * 1000;
const DEFAULT_LOOPBACK_HOST = '127.0.0.1';
const DEFAULT_LOOPBACK_PATH = '/auth/callback';
const DEFAULT_DEEP_LINK_REDIRECT_URI = 'wisle://auth/callback';
const MAX_CONSUMED_STATE_DIGESTS = 256;
const ACCEPTED_LOOPBACK_PATHS = new Set(['/auth/callback', '/callback']);

const CALLBACK_PAGE_STYLE = [
  '*{box-sizing:border-box}',
  'body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;',
  'background:radial-gradient(circle at 20% 0%,rgba(37,99,235,.28),transparent 52%),#060911;',
  'color:#f8fafc;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}',
  'main{width:100%;max-width:420px;padding:30px;border-radius:18px;background:rgba(15,23,42,.82);',
  'border:1px solid rgba(148,163,184,.2);box-shadow:0 24px 60px rgba(2,6,23,.55);text-align:center}',
  '.badge{width:52px;height:52px;margin:0 auto 16px;border-radius:50%;display:flex;align-items:center;justify-content:center;',
  'font-size:24px;font-weight:700}',
  '.ok{background:rgba(52,211,153,.14);color:#34d399;border:1px solid rgba(52,211,153,.35)}',
  '.err{background:rgba(248,113,113,.14);color:#f87171;border:1px solid rgba(248,113,113,.35)}',
  'h1{margin:0 0 8px;font-size:20px;font-weight:700}p{margin:0;font-size:14px;line-height:1.6;color:#94a3b8}',
].join('');

const SUCCESS_HTML = [
  '<!doctype html>',
  '<html lang="zh-CN">',
  `<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>鲸屿账号授权完成</title><style>${CALLBACK_PAGE_STYLE}</style></head>`,
  '<body><main><div class="badge ok">✓</div><h1>Wisle 授权已完成</h1><p>凭证已安全回传至 Wisle 桌面端，您可以关闭此页面并返回应用。</p></main></body>',
  '</html>',
].join('');

const ERROR_HTML = [
  '<!doctype html>',
  '<html lang="zh-CN">',
  `<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>鲸屿账号授权未完成</title><style>${CALLBACK_PAGE_STYLE}</style></head>`,
  '<body><main><div class="badge err">!</div><h1>授权未完成</h1><p>授权流程已取消或校验未通过，请返回 Wisle 桌面端查看详情并重试。</p></main></body>',
  '</html>',
].join('');

/**
 * @typedef {object} OAuthCallbackResult
 * @property {string} flowId
 * @property {string} code
 * @property {string} state
 * @property {string} redirectUri
 * @property {string} codeVerifier
 * @property {'loopback' | 'deep-link'} channel
 */

/**
 * @typedef {object} OAuthPkceFlowHandle
 * @property {string} flowId
 * @property {string} state
 * @property {string} codeVerifier
 * @property {string} codeChallenge
 * @property {'S256'} codeChallengeMethod
 * @property {string} clientId
 * @property {string} serverOrigin
 * @property {string} authorizationUrl
 * @property {string} redirectUri
 * @property {string | null} loopbackRedirectUri
 * @property {string} deepLinkRedirectUri
 * @property {() => Promise<OAuthCallbackResult>} waitForCallback
 * @property {(reason?: string) => Promise<void>} cancel
 */

/**
 * Generate a PKCE RFC 7636 S256 verifier/challenge pair.
 * 64 random bytes yield 86 base64url characters (within 43..128 spec bounds).
 * @returns {{ codeVerifier: string, codeChallenge: string, codeChallengeMethod: 'S256' }}
 */
function generatePkcePair() {
  const codeVerifier = crypto.randomBytes(64).toString('base64url');
  const codeChallenge = sha256Base64Url(codeVerifier);
  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: 'S256',
  };
}

/**
 * Generate a high-entropy single-use OAuth CSRF state parameter.
 * @returns {string}
 */
function generateOAuthState() {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Write a static CSP-locked HTML response to a loopback OAuth callback request.
 * Never reflects query parameters back into HTML to prevent XSS.
 * @param {import('http').ServerResponse} res
 * @param {number} statusCode
 * @param {string} html
 * @param {() => void} [onFlushed]
 */
function sendStaticCallbackHtml(res, statusCode, html, onFlushed) {
  if (res.headersSent || res.writableEnded) {
    if (onFlushed) onFlushed();
    return;
  }
  const body = Buffer.from(html, 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': String(body.byteLength),
    'Cache-Control': 'no-store, max-age=0',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
    'X-Content-Type-Options': 'nosniff',
    Connection: 'close',
  });
  res.end(body, () => {
    if (onFlushed) onFlushed();
  });
}

/**
 * Resolve an endpoint relative/absolute URL and enforce matching `serverOrigin`.
 * @param {string} serverOrigin
 * @param {string | undefined} rawEndpoint
 * @param {string} defaultPath
 * @param {string} label
 * @returns {URL}
 */
function resolveOriginEndpoint(serverOrigin, rawEndpoint, defaultPath, label) {
  const endpointPath = typeof rawEndpoint === 'string' && rawEndpoint.trim() ? rawEndpoint.trim() : defaultPath;
  let parsed;
  try {
    parsed = /^https?:\/\//i.test(endpointPath) ? new URL(endpointPath) : new URL(endpointPath, serverOrigin);
  } catch {
    throw createCloudError('VALIDATION_ERROR', `Invalid ${label}: ${endpointPath}`);
  }
  if (parsed.origin !== serverOrigin) {
    throw createCloudError('VALIDATION_ERROR', `${label} must match configured serverOrigin`);
  }
  return parsed;
}

/**
 * Unwrap OAuth token endpoint JSON response or throw structured error.
 * @param {Response} response
 * @returns {Promise<Record<string, any>>}
 */
async function readTokenExchangeResponse(response) {
  const payload = /** @type {any} */ (await response.json().catch(() => null));
  if (!response.ok || (payload && payload.ok === false)) {
    const apiErr = payload && payload.error;
    const codeName = apiErr && typeof apiErr.code === 'string' ? apiErr.code : 'OAUTH_TOKEN_EXCHANGE_FAILED';
    const message = apiErr && typeof apiErr.message === 'string'
      ? apiErr.message
      : `OAuth token exchange failed with HTTP ${response.status}`;
    throw createCloudError(codeName, message);
  }
  if (payload && payload.ok === true && payload.data && typeof payload.data === 'object') {
    return payload.data;
  }
  if (payload && typeof payload === 'object') {
    return payload;
  }
  throw createCloudError('OAUTH_TOKEN_EXCHANGE_FAILED', 'Invalid token exchange JSON response');
}

/**
 * Build the browser authorization URL with S256 PKCE parameters.
 * @param {{
 *   serverOrigin: string,
 *   authorizationEndpoint?: string,
 *   clientId: string,
 *   redirectUri: string,
 *   state: string,
 *   codeChallenge: string,
 *   spaceId?: string,
 *   scope?: string,
 * }} params
 * @returns {string}
 */
function buildAuthorizationUrl(params) {
  const origin = normalizeServerOrigin(params.serverOrigin);
  const url = resolveOriginEndpoint(origin, params.authorizationEndpoint, '/auth/authorize', 'authorizationEndpoint');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (typeof params.spaceId === 'string' && params.spaceId.trim()) {
    url.searchParams.set('space_id', params.spaceId.trim());
  }
  if (typeof params.scope === 'string' && params.scope.trim()) {
    url.searchParams.set('scope', params.scope.trim());
  }
  return url.toString();
}

/**
 * Create an OAuth2 PKCE S256 manager supporting both loopback HTTP callbacks
 * (`http://127.0.0.1:<port>/auth/callback` and `/callback`) and deep-link
 * callbacks (`wisle://auth/callback`) with constant-time single-use state verification.
 * @param {{
 *   now?: () => number,
 *   openExternal?: (url: string) => Promise<boolean>,
 *   fetchImpl?: typeof fetch,
 *   defaultClientId?: string,
 *   flowTtlMs?: number,
 * }} [options]
 */
function createOAuthPkceManager(options = {}) {
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const openExternal = typeof options.openExternal === 'function' ? options.openExternal : openExternalHttp;
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : fetch;
  const defaultClientId = typeof options.defaultClientId === 'string' && options.defaultClientId.trim()
    ? options.defaultClientId.trim()
    : DEFAULT_CLIENT_ID;
  const defaultTtlMs = Number.isFinite(options.flowTtlMs) && Number(options.flowTtlMs) > 0
    ? Number(options.flowTtlMs)
    : DEFAULT_FLOW_TTL_MS;

  /**
   * @typedef {object} PendingFlowRecord
   * @property {string} flowId
   * @property {string} state
   * @property {string} codeVerifier
   * @property {string} codeChallenge
   * @property {string} clientId
   * @property {string} serverOrigin
   * @property {string} redirectUri
   * @property {string | null} loopbackRedirectUri
   * @property {string} deepLinkRedirectUri
   * @property {number} expiresAtMs
   * @property {http.Server | null} server
   * @property {ReturnType<typeof setTimeout> | null} timer
   * @property {Promise<void> | null} closePromise
   * @property {boolean} settled
   * @property {Promise<OAuthCallbackResult>} promise
   * @property {(result: OAuthCallbackResult) => void} resolve
   * @property {(error: Error) => void} reject
   */

  /** @type {Map<string, PendingFlowRecord>} */
  const pendingFlows = new Map();
  /** @type {Set<string>} */
  const consumedStateDigests = new Set();

  /** @param {string} rawState */
  function recordConsumedState(rawState) {
    const digest = sha256Base64Url(rawState);
    if (consumedStateDigests.has(digest)) return;
    if (consumedStateDigests.size >= MAX_CONSUMED_STATE_DIGESTS) {
      const oldest = consumedStateDigests.values().next().value;
      if (oldest) consumedStateDigests.delete(oldest);
    }
    consumedStateDigests.add(digest);
  }

  /** @param {PendingFlowRecord} flow */
  async function closeFlowResources(flow) {
    if (flow.timer) {
      clearTimeout(flow.timer);
      flow.timer = null;
    }
    if (flow.closePromise) {
      await flow.closePromise;
      return;
    }
    const server = flow.server;
    flow.server = null;
    if (!server) return;
    flow.closePromise = new Promise((resolve) => {
      try {
        if (typeof server.closeAllConnections === 'function') {
          server.closeAllConnections();
        }
        server.close(() => resolve(undefined));
      } catch {
        resolve(undefined);
      }
    });
    await flow.closePromise;
  }

  /**
   * Purge expired pending flows before checking or starting flows.
   */
  function purgeExpiredFlows() {
    const currentMs = now();
    for (const [flowId, flow] of pendingFlows.entries()) {
      if (currentMs <= flow.expiresAtMs) continue;
      pendingFlows.delete(flowId);
      recordConsumedState(flow.state);
      flow.settled = true;
      void closeFlowResources(flow);
      flow.reject(createCloudError('OAUTH_TIMEOUT', 'OAuth PKCE login timed out'));
    }
  }

  /**
   * Look up and atomically consume a pending flow by `state` using constant-time equality.
   * Scans all active flows without short-circuiting so map ordering never leaks timing.
   * @param {string} candidateState
   * @returns {PendingFlowRecord | null}
   */
  function consumeFlowByState(candidateState) {
    purgeExpiredFlows();
    /** @type {PendingFlowRecord | null} */
    let matched = null;
    for (const flow of pendingFlows.values()) {
      if (constantTimeEqual(flow.state, candidateState)) {
        matched = flow;
      }
    }
    if (!matched) return null;
    pendingFlows.delete(matched.flowId);
    recordConsumedState(matched.state);
    return matched;
  }

  /**
   * Parse callback query parameters and settle the matching pending flow once.
   * @param {URLSearchParams} searchParams
   * @param {'loopback' | 'deep-link'} channel
   * @param {string | null} [expectedFlowId]
   * @param {boolean} [deferClose]
   * @returns {{ ok: boolean, statusCode: number, html: string, error?: Error, closeTarget?: PendingFlowRecord }}
   */
  function applyCallbackParams(searchParams, channel, expectedFlowId = null, deferClose = false) {
    const receivedState = searchParams.get('state') || '';
    const oauthError = searchParams.get('error');
    const oauthErrorDesc = searchParams.get('error_description');
    const code = searchParams.get('code') || '';

    if (!receivedState) {
      return {
        ok: false,
        statusCode: 400,
        html: ERROR_HTML,
        error: createCloudError('OAUTH_STATE_MISSING', 'OAuth callback did not include state'),
      };
    }

    const digest = sha256Base64Url(receivedState);
    const flow = consumeFlowByState(receivedState);
    if (!flow) {
      const codeName = consumedStateDigests.has(digest) ? 'OAUTH_STATE_REPLAYED' : 'OAUTH_STATE_INVALID';
      return {
        ok: false,
        statusCode: 400,
        html: ERROR_HTML,
        error: createCloudError(codeName, 'OAuth callback state is invalid, expired, or already consumed'),
      };
    }

    if (expectedFlowId && flow.flowId !== expectedFlowId) {
      const err = createCloudError('OAUTH_FLOW_MISMATCH', 'OAuth callback reached unexpected loopback port');
      flow.settled = true;
      if (!deferClose) void closeFlowResources(flow);
      flow.reject(err);
      return { ok: false, statusCode: 400, html: ERROR_HTML, error: err, closeTarget: flow };
    }

    if (oauthError) {
      const msg = oauthErrorDesc ? `${oauthError}: ${oauthErrorDesc}` : oauthError;
      const err = createCloudError('OAUTH_CALLBACK_ERROR', msg);
      flow.settled = true;
      if (!deferClose) void closeFlowResources(flow);
      flow.reject(err);
      return { ok: false, statusCode: 400, html: ERROR_HTML, error: err, closeTarget: flow };
    }

    if (!code.trim() || /[\0\r\n]/.test(code)) {
      const err = createCloudError('OAUTH_CODE_MISSING', 'OAuth callback did not include authorization code');
      flow.settled = true;
      if (!deferClose) void closeFlowResources(flow);
      flow.reject(err);
      return { ok: false, statusCode: 400, html: ERROR_HTML, error: err, closeTarget: flow };
    }

    flow.settled = true;
    if (!deferClose) void closeFlowResources(flow);
    flow.resolve({
      flowId: flow.flowId,
      code: code.trim(),
      state: receivedState,
      redirectUri: flow.redirectUri,
      codeVerifier: flow.codeVerifier,
      channel,
    });
    return { ok: true, statusCode: 200, html: SUCCESS_HTML, closeTarget: flow };
  }

  /**
   * Bind an ephemeral loopback HTTP listener strictly on 127.0.0.1:0.
   * @param {string} flowId
   * @param {string} preferredPath
   * @returns {Promise<{ server: http.Server, redirectUri: string }>}
   */
  async function startLoopbackListener(flowId, preferredPath) {
    const cleanPath = ACCEPTED_LOOPBACK_PATHS.has(preferredPath) ? preferredPath : DEFAULT_LOOPBACK_PATH;
    const server = http.createServer((req, res) => {
      if (req.method !== 'GET') {
        sendStaticCallbackHtml(res, 405, ERROR_HTML);
        return;
      }
      let parsed;
      try {
        parsed = new URL(req.url || '/', `http://${DEFAULT_LOOPBACK_HOST}`);
      } catch {
        sendStaticCallbackHtml(res, 400, ERROR_HTML);
        return;
      }
      if (!ACCEPTED_LOOPBACK_PATHS.has(parsed.pathname)) {
        sendStaticCallbackHtml(res, 404, ERROR_HTML);
        return;
      }
      const outcome = applyCallbackParams(parsed.searchParams, 'loopback', flowId, true);
      sendStaticCallbackHtml(res, outcome.statusCode, outcome.html, () => {
        if (outcome.closeTarget) {
          void closeFlowResources(outcome.closeTarget);
        }
      });
    });

    await new Promise((resolve, reject) => {
      const onError = (/** @type {Error} */ err) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve(undefined);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(0, DEFAULT_LOOPBACK_HOST);
    });

    const address = server.address();
    if (!address || typeof address === 'string' || !address.port) {
      server.close();
      throw createCloudError('OAUTH_LOOPBACK_FAILED', 'Failed to allocate loopback OAuth callback port');
    }
    return {
      server,
      redirectUri: `http://${DEFAULT_LOOPBACK_HOST}:${address.port}${cleanPath}`,
    };
  }

  /**
   * Start a new PKCE S256 authorization flow.
   * Supports both ephemeral loopback HTTP and `wisle://auth/callback` deep-link completion.
   * @param {{
   *   serverOrigin: string,
   *   authorizationEndpoint?: string,
   *   clientId?: string,
   *   spaceId?: string,
   *   scope?: string,
   *   redirectChannel?: 'loopback' | 'deep-link',
   *   loopbackPath?: '/auth/callback' | '/callback',
   *   redirectUri?: string,
   *   enableLoopback?: boolean,
   *   ttlMs?: number,
   *   onFlowReady?: (flow: OAuthPkceFlowHandle) => void,
   * }} flowOptions
   * @returns {Promise<OAuthPkceFlowHandle>}
   */
  async function startFlow(flowOptions) {
    purgeExpiredFlows();
    const serverOrigin = normalizeServerOrigin(flowOptions && flowOptions.serverOrigin);
    const clientId = typeof flowOptions.clientId === 'string' && flowOptions.clientId.trim()
      ? flowOptions.clientId.trim()
      : defaultClientId;
    const ttlMs = Number.isFinite(flowOptions.ttlMs) && Number(flowOptions.ttlMs) > 0
      ? Number(flowOptions.ttlMs)
      : defaultTtlMs;
    const enableLoopback = flowOptions.enableLoopback !== false && flowOptions.redirectChannel !== 'deep-link';
    const flowId = crypto.randomUUID();
    const pkce = generatePkcePair();
    const state = generateOAuthState();

    /** @type {http.Server | null} */
    let server = null;
    /** @type {string | null} */
    let loopbackRedirectUri = null;
    if (enableLoopback) {
      const loopback = await startLoopbackListener(flowId, flowOptions.loopbackPath || DEFAULT_LOOPBACK_PATH);
      server = loopback.server;
      loopbackRedirectUri = loopback.redirectUri;
    }

    const redirectUri = typeof flowOptions.redirectUri === 'string' && flowOptions.redirectUri.trim()
      ? flowOptions.redirectUri.trim()
      : (flowOptions.redirectChannel === 'deep-link' || !loopbackRedirectUri
        ? DEFAULT_DEEP_LINK_REDIRECT_URI
        : loopbackRedirectUri);

    let authorizationUrl;
    try {
      authorizationUrl = buildAuthorizationUrl({
        serverOrigin,
        authorizationEndpoint: flowOptions.authorizationEndpoint,
        clientId,
        redirectUri,
        state,
        codeChallenge: pkce.codeChallenge,
        spaceId: flowOptions.spaceId,
        scope: flowOptions.scope,
      });
    } catch (error) {
      if (server) server.close();
      throw error;
    }

    /** @type {(value: OAuthCallbackResult) => void} */
    let resolvePromise = () => {};
    /** @type {(reason: Error) => void} */
    let rejectPromise = () => {};
    /** @type {Promise<OAuthCallbackResult>} */
    const promise = new Promise((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });
    // Prevent unhandled rejection if caller cancels before awaiting waitForCallback().
    promise.catch(() => undefined);

    /** @type {PendingFlowRecord} */
    const record = {
      flowId,
      state,
      codeVerifier: pkce.codeVerifier,
      codeChallenge: pkce.codeChallenge,
      clientId,
      serverOrigin,
      redirectUri,
      loopbackRedirectUri,
      deepLinkRedirectUri: DEFAULT_DEEP_LINK_REDIRECT_URI,
      expiresAtMs: now() + ttlMs,
      server,
      timer: null,
      closePromise: null,
      settled: false,
      promise,
      resolve: resolvePromise,
      reject: rejectPromise,
    };

    const timer = setTimeout(() => {
      if (!pendingFlows.has(flowId)) return;
      pendingFlows.delete(flowId);
      recordConsumedState(record.state);
      record.settled = true;
      void closeFlowResources(record);
      record.reject(createCloudError('OAUTH_TIMEOUT', 'OAuth PKCE login timed out'));
    }, ttlMs);
    if (typeof timer.unref === 'function') timer.unref();
    record.timer = timer;

    pendingFlows.set(flowId, record);

    return {
      flowId,
      state,
      codeVerifier: pkce.codeVerifier,
      codeChallenge: pkce.codeChallenge,
      codeChallengeMethod: 'S256',
      clientId,
      serverOrigin,
      authorizationUrl,
      redirectUri,
      loopbackRedirectUri,
      deepLinkRedirectUri: DEFAULT_DEEP_LINK_REDIRECT_URI,
      waitForCallback: () => record.promise,
      cancel: async (reason = 'OAuth PKCE flow cancelled') => {
        if (pendingFlows.delete(flowId)) {
          recordConsumedState(record.state);
        }
        if (!record.settled) {
          record.settled = true;
          record.reject(createCloudError('OAUTH_CANCELLED', reason));
        }
        await closeFlowResources(record);
      },
    };
  }

  /**
   * Consume a `wisle://auth/callback?...` deep-link callback URL (single-use).
   * Rejects non-`wisle:` schemes or mismatched/replayed states cleanly.
   * @param {string} rawUrl
   * @returns {boolean} True when a pending flow was matched and settled with a code.
   */
  function consumeDeepLinkCallback(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
      throw createCloudError('OAUTH_CALLBACK_INVALID', 'Empty deep-link callback URL');
    }
    let parsed;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      throw createCloudError('OAUTH_CALLBACK_INVALID', 'Malformed deep-link callback URL');
    }
    if (parsed.protocol !== 'wisle:' || parsed.hostname.toLowerCase() !== 'auth' || parsed.pathname !== '/callback') {
      throw createCloudError('OAUTH_CALLBACK_INVALID', 'Unexpected deep-link callback route');
    }
    const outcome = applyCallbackParams(parsed.searchParams, 'deep-link');
    if (outcome.error) {
      throw outcome.error;
    }
    return outcome.ok;
  }

  /**
   * Exchange an authorization code + PKCE verifier at `/api/v1/auth/oauth/token`.
   * @param {{
   *   serverOrigin: string,
   *   tokenEndpoint?: string,
   *   code: string,
   *   codeVerifier: string,
   *   redirectUri: string,
   *   clientId?: string,
   * }} exchangeOptions
   * @returns {Promise<Record<string, any>>}
   */
  async function exchangeCodeForTokens(exchangeOptions) {
    const serverOrigin = normalizeServerOrigin(exchangeOptions.serverOrigin);
    const tokenUrl = resolveOriginEndpoint(
      serverOrigin,
      exchangeOptions.tokenEndpoint,
      '/api/v1/auth/oauth/token',
      'tokenEndpoint',
    );
    const code = normalizeNonEmptyId(exchangeOptions.code, 'code');
    const codeVerifier = normalizeNonEmptyId(exchangeOptions.codeVerifier, 'codeVerifier', 256);
    const redirectUri = normalizeNonEmptyId(exchangeOptions.redirectUri, 'redirectUri');
    const clientId = typeof exchangeOptions.clientId === 'string' && exchangeOptions.clientId.trim()
      ? exchangeOptions.clientId.trim()
      : defaultClientId;

    const response = await fetchImpl(tokenUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        grantType: 'authorization_code',
        code,
        redirectUri,
        clientId,
        codeVerifier,
      }),
    });
    return await readTokenExchangeResponse(response);
  }

  /**
   * Run a full browser OAuth2 PKCE login end-to-end.
   * @param {{
   *   serverOrigin: string,
   *   authorizationEndpoint?: string,
   *   tokenEndpoint?: string,
   *   clientId?: string,
   *   spaceId?: string,
   *   scope?: string,
   *   redirectChannel?: 'loopback' | 'deep-link',
   *   loopbackPath?: '/auth/callback' | '/callback',
   *   redirectUri?: string,
   *   enableLoopback?: boolean,
   *   ttlMs?: number,
   *   onFlowReady?: (flow: OAuthPkceFlowHandle) => void,
   * }} flowOptions
   * @returns {Promise<{ tokens: Record<string, any>, callback: OAuthCallbackResult }>}
   */
  async function authenticateWithBrowser(flowOptions) {
    const flow = await startFlow(flowOptions);
    if (typeof flowOptions.onFlowReady === 'function') {
      try {
        flowOptions.onFlowReady(flow);
      } catch {
        // Observer errors must not block login.
      }
    }
    try {
      if (!pendingFlows.has(flow.flowId)) {
        await flow.waitForCallback();
        throw createCloudError('OAUTH_CANCELLED', 'OAuth PKCE flow cancelled');
      }
      const opened = await openExternal(flow.authorizationUrl);
      if (!opened) {
        throw createCloudError('OAUTH_OPEN_BROWSER_FAILED', 'Refused to open non-HTTP OAuth authorization URL');
      }
      const callback = await flow.waitForCallback();
      const tokens = await exchangeCodeForTokens({
        serverOrigin: flow.serverOrigin,
        tokenEndpoint: flowOptions.tokenEndpoint,
        code: callback.code,
        codeVerifier: callback.codeVerifier,
        redirectUri: callback.redirectUri,
        clientId: flow.clientId,
      });
      return { tokens, callback };
    } catch (error) {
      await flow.cancel(errorMessageOf(error));
      throw error;
    }
  }

  /**
   * Cancel all active PKCE flows and close open loopback servers.
   * @returns {Promise<void>}
   */
  async function dispose() {
    const active = Array.from(pendingFlows.values());
    await Promise.all(active.map(async (flow) => {
      pendingFlows.delete(flow.flowId);
      recordConsumedState(flow.state);
      if (!flow.settled) {
        flow.settled = true;
        flow.reject(createCloudError('OAUTH_CANCELLED', 'OAuth PKCE manager disposed'));
      }
      await closeFlowResources(flow);
    }));
  }

  return {
    startFlow,
    consumeDeepLinkCallback,
    exchangeCodeForTokens,
    authenticateWithBrowser,
    dispose,
    pendingCount: () => pendingFlows.size,
  };
}

module.exports = {
  generatePkcePair,
  buildAuthorizationUrl,
  createOAuthPkceManager,
};
