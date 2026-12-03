'use strict';

/**
 * Unified Wisle dual-backend multiplexer entry point combining:
 * - `id-routing`: cloud ID encoding/decoding, authoritative routing table, RPC target extraction
 * - `events-mux`: virtual `$events` stream merging + isolated cloud reconnect
 * - `transport-mux`: `ClientTransportHooks` (`window.__DSH_TRANSPORT__`) factory
 * - `upload-mux`: `ClientFileUploadHooks` (`window.__DSH_FILE_UPLOAD__`) binary upload router
 */

const {
  HOST_GLOBAL_NAMESPACES,
  createIdRouter,
  decodeCloudEventId,
  decodeCloudId,
  encodeCloudEventId,
  encodeCloudId,
  extractTargetFromCall,
  isHostGlobalEndpoint,
} = require('./id-routing.js');
const {
  rewritePayloadToRaw,
  rewriteValueToVirtual,
} = require('./wire-rewriter.js');
const { createEventsMultiplexer } = require('./events-mux.js');
const { createDualBackendTransport } = require('./transport-mux.js');
const { createDualFileUpload } = require('./upload-mux.js');
const { AsyncQueue } = require('./stream-utils.js');

/**
 * @typedef {import('./transport-mux.js').DualTransportOptions & {
 *   localUpload?: import('./upload-mux.js').FileUploadFetch | { fetch: import('./upload-mux.js').FileUploadFetch },
 *   cloudUpload?: import('./upload-mux.js').FileUploadFetch | import('./upload-mux.js').CloudUploadDescriptor | null,
 *   cloudUploads?: readonly import('./upload-mux.js').CloudUploadDescriptor[] | Map<string, import('./upload-mux.js').CloudUploadDescriptor>,
 * }} WisleCloudMultiplexerOptions
 */

/**
 * Build a complete dual-backend multiplexer pair (`transport` + `fileUpload`) sharing
 * a single authoritative `IdRouter` and cloud connection lifecycle.
 * @param {WisleCloudMultiplexerOptions} options
 */
function createWisleCloudMultiplexer(options) {
  const router = options.router || createIdRouter();
  const transport = createDualBackendTransport({
    ...options,
    router,
  });

  const localUpload = options.localUpload || (options.local.fetch ? { fetch: options.local.fetch } : null);
  const resolvedCloudUpload = options.cloudUpload
    || (options.cloud && options.cloud.fetch
      ? {
        fetch: options.cloud.fetch,
        spaceId: options.cloud.spaceId,
        isAvailable: options.cloud.isAvailable,
        connected: options.cloud.connected,
        authenticated: options.cloud.authenticated,
      }
      : null);

  const cloudUploadsFromArray = options.cloudUploads || extractCloudUploads(options.clouds);
  const fileUpload = localUpload
    ? createDualFileUpload({
      local: localUpload,
      cloud: resolvedCloudUpload,
      clouds: cloudUploadsFromArray,
      router,
    })
    : null;

  return {
    transport,
    fileUpload,
    router,
    $mux: transport.$mux,
    setCloud(
      /** @type {import('./stream-utils.js').BackendDescriptor | null | undefined} */ cloud,
      /** @type {readonly import('./stream-utils.js').BackendDescriptor[] | Map<string, import('./stream-utils.js').BackendDescriptor> | undefined} */ clouds,
    ) {
      transport.$mux.setCloud(cloud, clouds);
      if (fileUpload) {
        const nextCloudUpload = cloud && cloud.fetch
          ? {
            fetch: cloud.fetch,
            spaceId: cloud.spaceId,
            isAvailable: cloud.isAvailable,
            connected: cloud.connected,
            authenticated: cloud.authenticated,
          }
          : null;
        fileUpload.setCloud(nextCloudUpload, extractCloudUploads(clouds));
      }
    },
    dispose() {
      transport.$mux.dispose();
    },
  };
}

/**
 * @param {readonly import('./stream-utils.js').BackendDescriptor[] | Map<string, import('./stream-utils.js').BackendDescriptor> | undefined} clouds
 * @returns {import('./upload-mux.js').CloudUploadDescriptor[] | undefined}
 */
function extractCloudUploads(clouds) {
  if (!clouds) return undefined;
  const list = clouds instanceof Map ? [...clouds.values()] : clouds;
  /** @type {import('./upload-mux.js').CloudUploadDescriptor[]} */
  const out = [];
  for (const item of list) {
    if (item && typeof item.fetch === 'function') {
      out.push({
        fetch: item.fetch,
        spaceId: item.spaceId,
        isAvailable: item.isAvailable,
        connected: item.connected,
        authenticated: item.authenticated,
      });
    }
  }
  return out;
}

module.exports = {
  AsyncQueue,
  HOST_GLOBAL_NAMESPACES,
  createDualBackendTransport,
  createDualFileUpload,
  createEventsMultiplexer,
  createIdRouter,
  createWisleCloudMultiplexer,
  decodeCloudEventId,
  decodeCloudId,
  encodeCloudEventId,
  encodeCloudId,
  extractTargetFromCall,
  isHostGlobalEndpoint,
  rewritePayloadToRaw,
  rewriteValueToVirtual,
};
