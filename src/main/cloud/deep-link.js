'use strict';

const { errorMessageOf } = require('./crypto-envelope');

const MAX_DEEP_LINK_LENGTH = 8192;
const DEFAULT_MAX_QUEUE_SIZE = 32;
// Reject C0 controls, DEL, and whitespace in deep-link URLs.
const UNSAFE_CHARS_RE = /[\u0000-\u001f\u007f\s]/;
const VALID_HOST_RE = /^[a-z0-9-]+$/i;

/**
 * @typedef {object} ParsedWisleDeepLink
 * @property {'wisle'} scheme
 * @property {string} host
 * @property {string} pathname
 * @property {string} route
 * @property {Record<string, string>} params
 * @property {URLSearchParams} searchParams
 * @property {string} rawUrl
 */

/**
 * Reject dot segments (`..`, `.`), invalid percent-encodings, and path separators.
 * @param {string[]} rawSegments
 * @returns {string[] | null}
 */
function parseCleanSegments(rawSegments) {
  /** @type {string[]} */
  const clean = [];
  for (const seg of rawSegments) {
    if (!seg) continue;
    let decoded;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      return null;
    }
    if (!decoded || decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\')) {
      return null;
    }
    clean.push(seg);
  }
  return clean;
}

/**
 * Extract validated query params rejecting control chars and whitespace keys.
 * @param {URLSearchParams} searchParams
 * @returns {Record<string, string> | null}
 */
function extractCleanParams(searchParams) {
  /** @type {Record<string, string>} */
  const params = {};
  for (const [key, value] of searchParams.entries()) {
    if (UNSAFE_CHARS_RE.test(key) || /[\u0000-\u001f\u007f]/.test(value)) {
      return null;
    }
    params[key] = value;
  }
  return params;
}

/**
 * Check candidate string syntax + pre-normalization URL segments before `new URL()`.
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
function normalizeCandidateWisleUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const candidate = rawUrl.trim();
  const validShape = candidate
    && candidate.length <= MAX_DEEP_LINK_LENGTH
    && !UNSAFE_CHARS_RE.test(candidate)
    && /^wisle:\/\//i.test(candidate)
    && !candidate.includes('\\');
  if (!validShape) return null;
  const rawPathPart = candidate.slice('wisle://'.length).split(/[?#]/, 1)[0];
  return parseCleanSegments(rawPathPart.split('/')) ? candidate : null;
}

/**
 * Validate and parse a `wisle://` deep-link URL.
 * Returns `null` for non-`wisle://` URLs or malformed/malicious inputs (traversal,
 * control characters, backslashes, userinfo, oversized payloads).
 * @param {unknown} rawUrl
 * @returns {ParsedWisleDeepLink | null}
 */
function parseWisleDeepLink(rawUrl) {
  const candidate = normalizeCandidateWisleUrl(rawUrl);
  if (!candidate) return null;

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'wisle:' || parsed.username || parsed.password || parsed.port) return null;

  const host = parsed.hostname.toLowerCase();
  if (!host || !VALID_HOST_RE.test(host) || (parsed.pathname || '').includes('\\')) return null;

  const segments = parseCleanSegments((parsed.pathname || '/').split('/'));
  const params = segments ? extractCleanParams(parsed.searchParams) : null;
  if (!segments || !params) return null;

  return {
    scheme: 'wisle',
    host,
    pathname: segments.length > 0 ? `/${segments.join('/')}` : '/',
    route: segments.length > 0 ? `${host}/${segments.join('/')}` : host,
    params,
    searchParams: parsed.searchParams,
    rawUrl: candidate,
  };
}

/**
 * Extract valid `wisle://` deep-link payloads from an argv / commandLine array.
 * Non-`wisle://` flags, files, or malformed links are ignored silently.
 * @param {unknown} argv
 * @returns {ParsedWisleDeepLink[]}
 */
function extractDeepLinksFromArgv(argv) {
  if (!Array.isArray(argv)) return [];
  /** @type {ParsedWisleDeepLink[]} */
  const links = [];
  for (const item of argv) {
    const parsed = parseWisleDeepLink(item);
    if (parsed) links.push(parsed);
  }
  return links;
}

/**
 * Create a deep-link coordinator handling cold-start `process.argv`,
 * `second-instance` commandLine arrays, and pre-ready `open-url` buffers.
 * Discards all `wisle://` links when running inside the Wisle Launcher package.
 * @param {{
 *   isLauncherPackage?: () => boolean,
 *   onDeepLink?: (link: ParsedWisleDeepLink) => unknown | Promise<unknown>,
 *   maxQueueSize?: number,
 *   log?: (line: string) => void,
 * }} [options]
 */
function createDeepLinkCoordinator(options = {}) {
  const checkLauncher = typeof options.isLauncherPackage === 'function' ? options.isLauncherPackage : () => false;
  const maxQueueSize = Number.isFinite(options.maxQueueSize) && Number(options.maxQueueSize) > 0
    ? Number(options.maxQueueSize)
    : DEFAULT_MAX_QUEUE_SIZE;
  const log = typeof options.log === 'function' ? options.log : () => {};

  /** @type {((link: ParsedWisleDeepLink) => unknown | Promise<unknown>) | null} */
  let dispatcher = typeof options.onDeepLink === 'function' ? options.onDeepLink : null;
  let ready = false;
  /** @type {ParsedWisleDeepLink[]} */
  const buffer = [];

  /** @param {ParsedWisleDeepLink} parsed */
  async function deliver(parsed) {
    if (!dispatcher) return false;
    try {
      await dispatcher(parsed);
      return true;
    } catch (error) {
      log(`deep-link dispatch failed (${parsed.route}): ${errorMessageOf(error)}`);
      return false;
    }
  }

  /**
   * Buffer or dispatch a single candidate URL.
   * Returns whether a valid main-package `wisle://` URL was accepted.
   * @param {unknown} rawUrl
   * @returns {boolean}
   */
  function enqueueUrl(rawUrl) {
    if (checkLauncher()) return false;
    const parsed = parseWisleDeepLink(rawUrl);
    if (!parsed) return false;
    if (ready && dispatcher) {
      void deliver(parsed);
      return true;
    }
    if (buffer.length >= maxQueueSize) {
      buffer.shift();
    }
    buffer.push(parsed);
    return true;
  }

  /**
   * Scan argv/commandLine and enqueue every valid `wisle://` deep link.
   * @param {unknown} argv
   * @returns {number} Number of accepted links
   */
  function enqueueArgv(argv) {
    if (checkLauncher()) return 0;
    const links = extractDeepLinksFromArgv(argv);
    let accepted = 0;
    for (const link of links) {
      if (enqueueUrl(link.rawUrl)) accepted += 1;
    }
    return accepted;
  }

  /**
   * Flush all buffered pre-ready deep links once the runtime dispatcher is mounted.
   * @param {(link: ParsedWisleDeepLink) => unknown | Promise<unknown>} [handler]
   * @returns {Promise<ParsedWisleDeepLink[]>}
   */
  async function flush(handler) {
    if (typeof handler === 'function') {
      dispatcher = handler;
    }
    ready = true;
    if (checkLauncher() || !dispatcher) {
      buffer.length = 0;
      return [];
    }
    const items = buffer.splice(0, buffer.length);
    for (const item of items) {
      await deliver(item);
    }
    return items;
  }

  /**
   * Clear buffered deep links without dispatching them.
   */
  function clear() {
    buffer.length = 0;
  }

  return {
    enqueueUrl,
    enqueueArgv,
    flush,
    clear,
    setHandler: (/** @type {(link: ParsedWisleDeepLink) => unknown | Promise<unknown>} */ fn) => {
      dispatcher = fn;
    },
    pendingCount: () => buffer.length,
    isReady: () => ready,
  };
}

module.exports = {
  MAX_DEEP_LINK_LENGTH,
  parseWisleDeepLink,
  extractDeepLinksFromArgv,
  createDeepLinkCoordinator,
};
