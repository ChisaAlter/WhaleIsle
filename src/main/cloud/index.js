'use strict';

/**
 * Public entry point for Wisle desktop cloud security stores, device-trust seal
 * enforcement, and Capy-style Git handoff snapshot/worktree engine.
 */

const sessionStore = require('./session-store');
const deviceStore = require('./device-store');
const deviceTrust = require('./device-trust');
const trustPolicy = require('./trust-policy');
const handoffSnapshot = require('./handoff-snapshot');

module.exports = {
  ...sessionStore,
  ...deviceStore,
  ...deviceTrust,
  ...trustPolicy,
  ...handoffSnapshot,
};
