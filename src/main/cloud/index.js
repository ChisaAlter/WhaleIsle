'use strict';

/**
 * Public entry point for Wisle desktop cloud security stores, device-trust seal
 * enforcement, Capy-style Git handoff engine, OAuth2 PKCE + `wisle://` deep links,
 * outbound device tunnel, Mode A credential broker, local reverse proxy, and IPC wiring.
 */

const sessionStore = require('./session-store');
const deviceStore = require('./device-store');
const deviceTrust = require('./device-trust');
const trustPolicy = require('./trust-policy');
const handoffSnapshot = require('./handoff-snapshot');
const oauthPkce = require('./oauth-pkce');
const deepLink = require('./deep-link');
const tunnelDispatch = require('./tunnel-dispatch');
const tunnelClient = require('./tunnel-client');
const credentialBroker = require('./credential-broker');
const cloudProxy = require('./cloud-proxy');
const cloudRuntime = require('./cloud-runtime');
const cloudIpc = require('./cloud-ipc');
const desktopCloudControl = require('./desktop-cloud-control');
const portableBundle = require('./portable-bundle');
const cloudPhase2Ops = require('./cloud-phase2-ops');

module.exports = {
  ...sessionStore,
  ...deviceStore,
  ...deviceTrust,
  ...trustPolicy,
  ...handoffSnapshot,
  ...oauthPkce,
  ...deepLink,
  ...tunnelDispatch,
  ...tunnelClient,
  ...credentialBroker,
  ...cloudProxy,
  ...cloudRuntime,
  ...cloudIpc,
  ...desktopCloudControl,
  ...portableBundle,
  ...cloudPhase2Ops,
};
