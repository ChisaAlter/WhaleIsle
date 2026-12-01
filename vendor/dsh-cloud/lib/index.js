/**
 * Wisle Cloud — Cordis host entry point.
 * Provides read-only metadata for desktop cloud capability without mutating local mode.
 */

export const name = 'dsh-cloud';

/** @type {string[]} */
export const inject = [];

/**
 * Register the Wisle Cloud host descriptor service.
 * Keeps pure local `dsh web` unaffected when desktop cloud state is signed out.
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
    ]),
  });
}
