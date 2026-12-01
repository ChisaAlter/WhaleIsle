'use strict';

/**
 * Dual-backend file-upload router compatible with Harness `window.__DSH_FILE_UPLOAD__`.
 * Routes binary uploads (`api/session/uploadFileBinary?sessionId=...`) by `sessionId`
 * to local or cloud, stripping `cloud:<spaceId>:` prefix from `sessionId` on cloud hops.
 */

const { createIdRouter } = require('./id-routing.js');

const RELATIVE_DUMMY_ORIGIN = 'http://wisle-upload.invalid';

/**
 * @typedef {(input: string | URL, init?: RequestInit) => Promise<Response>} FileUploadFetch
 */

/**
 * @typedef {Object} CloudUploadDescriptor
 * @property {string} [spaceId]
 * @property {FileUploadFetch} fetch
 * @property {() => boolean} [isAvailable]
 * @property {boolean} [connected]
 * @property {boolean} [authenticated]
 */

/**
 * @typedef {Object} UploadMuxOptions
 * @property {FileUploadFetch | { fetch: FileUploadFetch }} local
 * @property {FileUploadFetch | CloudUploadDescriptor | null} [cloud]
 * @property {readonly CloudUploadDescriptor[] | Map<string, CloudUploadDescriptor>} [clouds]
 * @property {import('./id-routing.js').IdRouter} [router]
 */

/**
 * @param {FileUploadFetch | { fetch?: FileUploadFetch } | null | undefined} target
 * @param {string} label
 * @returns {{ fetch: FileUploadFetch, spaceId: string, isAvailable: () => boolean } | null}
 */
function normalizeUploadTarget(target, label) {
  if (!target) return null;
  if (typeof target === 'function') {
    return { fetch: target, spaceId: 'default', isAvailable: () => true };
  }
  if (typeof target === 'object' && typeof target.fetch === 'function') {
    const desc = /** @type {CloudUploadDescriptor} */ (target);
    const fetchFn = desc.fetch.bind(desc);
    return {
      fetch: fetchFn,
      spaceId: desc.spaceId || 'default',
      isAvailable: () => {
        if (typeof desc.isAvailable === 'function') return Boolean(desc.isAvailable());
        if (desc.connected === false || desc.authenticated === false) return false;
        return true;
      },
    };
  }
  throw new TypeError(`upload-mux: ${label} must provide a fetch function`);
}

/**
 * Parse upload input (`string` or `URL`) and return the parsed URL plus a reconstructor
 * preserving relative vs absolute path format.
 * @param {string | URL} input
 * @returns {{ url: URL, formatWith: (updated: URL) => string | URL }}
 */
function parseUploadInput(input) {
  if (input instanceof URL) {
    const cloned = new URL(input.href);
    return {
      url: cloned,
      formatWith: (updated) => new URL(updated.href),
    };
  }
  if (typeof input !== 'string' || input.length === 0) {
    throw new TypeError('upload-mux: upload input must be a non-empty string or URL');
  }
  const isAbsolute = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(input);
  if (isAbsolute) {
    const parsed = new URL(input);
    return {
      url: parsed,
      formatWith: (updated) => updated.href,
    };
  }
  const hasLeadingSlash = input.startsWith('/');
  const parsed = new URL(hasLeadingSlash ? input : `/${input}`, RELATIVE_DUMMY_ORIGIN);
  return {
    url: parsed,
    formatWith: (updated) => {
      const path = hasLeadingSlash ? updated.pathname : updated.pathname.slice(1);
      return `${path}${updated.search}`;
    },
  };
}

/**
 * Create a `window.__DSH_FILE_UPLOAD__`-compatible upload router (`{ fetch }`).
 * @param {UploadMuxOptions} options
 * @returns {{
 *   fetch: FileUploadFetch,
 *   setCloud: (cloud?: FileUploadFetch | CloudUploadDescriptor | null, clouds?: readonly CloudUploadDescriptor[] | Map<string, CloudUploadDescriptor>) => void,
 *   router: import('./id-routing.js').IdRouter,
 * }}
 */
function createDualFileUpload(options) {
  if (!options || !options.local) {
    throw new TypeError('upload-mux: options.local is required');
  }
  const normalizedLocal = normalizeUploadTarget(options.local, 'options.local');
  if (!normalizedLocal) {
    throw new TypeError('upload-mux: options.local is required');
  }
  const localTarget = normalizedLocal;
  const router = options.router || createIdRouter();

  /** @type {Map<string, { fetch: FileUploadFetch, spaceId: string, isAvailable: () => boolean }>} */
  const cloudTargets = new Map();

  /**
   * @param {FileUploadFetch | CloudUploadDescriptor | null | undefined} cloud
   * @param {readonly CloudUploadDescriptor[] | Map<string, CloudUploadDescriptor>} [clouds]
   */
  const setCloud = (cloud, clouds) => {
    cloudTargets.clear();
    const single = normalizeUploadTarget(cloud, 'options.cloud');
    if (single) cloudTargets.set(single.spaceId, single);
    const list = clouds instanceof Map ? [...clouds.values()] : (Array.isArray(clouds) ? clouds : []);
    for (const item of list) {
      const norm = normalizeUploadTarget(item, 'options.clouds[]');
      if (norm) cloudTargets.set(norm.spaceId, norm);
    }
  };
  setCloud(options.cloud, options.clouds);

  /**
   * Route one binary upload fetch call by `sessionId` query parameter.
   * @param {string | URL} input
   * @param {RequestInit} [init]
   * @returns {Promise<Response>}
   */
  async function uploadFetch(input, init) {
    const { url, formatWith } = parseUploadInput(input);
    const sessionId = url.searchParams.get('sessionId');
    if (!sessionId) {
      throw new TypeError('upload-mux: missing sessionId query parameter in upload request');
    }
    const resolved = router.resolveSessionId(sessionId);
    if (resolved.backend === 'local') {
      return localTarget.fetch(input, init);
    }
    const spaceId = resolved.spaceId;
    const cloudTarget = spaceId ? cloudTargets.get(spaceId) : undefined;
    if (!cloudTarget || !cloudTarget.isAvailable()) {
      throw new Error(`upload-mux: cloud upload backend for space "${spaceId}" is unavailable`);
    }
    url.searchParams.set('sessionId', resolved.rawId);
    return cloudTarget.fetch(formatWith(url), init);
  }

  return {
    fetch: uploadFetch,
    setCloud,
    router,
  };
}

module.exports = {
  createDualFileUpload,
  parseUploadInput,
};
