/**
 * Wisle Cloud — Cordis host entry point.
 * Provides read-only metadata for desktop cloud capability without mutating local mode,
 * mounts Mode A cloud credential decoration when desktop install-control is active,
 * and mounts remote device / handoff / dev-loop tools ONLY inside isolated cloud runners.
 */

import { registerCloudCredentialDecorator } from './cloud-credential-decorator.js';
import { registerRemoteDeviceTools } from './remote-device-tools.js';

export const name = 'dsh-cloud';

/** @type {string[]} */
export const inject = [];

/**
 * Register the Wisle Cloud host descriptor service and conditional host integrations.
 * Keeps pure local `dsh web` unaffected when desktop cloud state is signed out or isolated env is unset.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @returns {void}
 */
export function apply(ctx) {
  if (!ctx || typeof ctx.provide !== 'function') return;
  ctx.provide('cloudStatus', {
    plugin: name,
    capabilities: Object.freeze([
      'account',
      'device-trust',
      'credential-sync',
      'hybrid-execution',
      'cloud-multiplexer',
      'remote-device-tools',
      'cloud-credential-decorator',
    ]),
  });

  registerCloudCredentialDecorator(ctx);
  registerRemoteDeviceTools(ctx);
}

export { registerCloudCredentialDecorator, registerRemoteDeviceTools };
