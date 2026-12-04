'use strict';

// In-window confirmations for the launcher surface: the main process asks on
// `shell:app-confirm`, the launcher renderer renders its own app-confirm card,
// and the answer returns on `shell:app-confirm:response` (mounted as a lane
// channel through registerLauncherChannels' extraChannels). ask() resolves
// `null` when the bridge cannot reach the renderer — callers then use their
// native-messagebox fallback, so a dead window can never silently authorize.

const CONFIRM_EVENT = 'shell:app-confirm';
const RESPONSE_CHANNEL = 'shell:app-confirm:response';

/** @param {any} win */
function confirmTarget(win) {
  const contents = win && !win.isDestroyed?.() ? win.webContents : null;
  const blocked = !contents
    || contents.isDestroyed?.()
    || (typeof contents.isCrashed === 'function' && contents.isCrashed())
    || (typeof win.isMinimized === 'function' && win.isMinimized())
    || (typeof win.isVisible === 'function' && !win.isVisible());
  return blocked ? null : contents;
}

/** @param {any} win @param {any} contents @param {() => void} onCancel */
function watchConfirmTarget(win, contents, onCancel) {
  const onNavigate = (/** @type {any} */ event, /** @type {any} */ _url, /** @type {any} */ inPlace, /** @type {any} */ isMainFrame) => {
    const mainFrame = event?.isMainFrame ?? isMainFrame;
    const sameDoc = event?.isSameDocument ?? event?.isInPlace ?? inPlace;
    if (mainFrame !== false && sameDoc !== true) {
      onCancel();
    }
  };
  const hasWinEvents = typeof win.once === 'function' && typeof win.removeListener === 'function';
  contents.once('destroyed', onCancel);
  contents.once('render-process-gone', onCancel);
  contents.on('did-start-navigation', onNavigate);
  if (hasWinEvents) {
    win.once('closed', onCancel);
    win.once('hide', onCancel);
    win.once('minimize', onCancel);
  }
  return () => {
    contents.removeListener('destroyed', onCancel);
    contents.removeListener('render-process-gone', onCancel);
    contents.removeListener('did-start-navigation', onNavigate);
    if (hasWinEvents) {
      win.removeListener('closed', onCancel);
      win.removeListener('hide', onCancel);
      win.removeListener('minimize', onCancel);
    }
  };
}

/** @param {{ getWindow?: () => any }} [deps] */
function createLauncherConfirm({ getWindow } = {}) {
  let seq = 0;
  // appConfirm is a single shared modal in the renderer — serialize asks so a
  // second confirm waits for the first to settle instead of racing it.
  let queue = Promise.resolve();
  /** @type {Map<string, { resolve: (value: any) => void, cleanup: () => void }>} */
  const pending = new Map();

  /**
   * @param {string} id
   * @param {any} value
   */
  function settle(id, value) {
    const item = pending.get(id);
    if (!item) {
      return false;
    }
    pending.delete(id);
    item.cleanup();
    item.resolve(value);
    return true;
  }

  /** @param {any} payload */
  function respond(payload) {
    const id = payload && payload.id;
    if (typeof id !== 'string' || !id) {
      return false;
    }
    return settle(id, payload.ok === true);
  }

  /** @param {{ title?: any, body?: any, confirmText?: any, cancelText?: any, danger?: boolean }} [options] */
  function ask(options = {}) {
    const run = () => new Promise((resolve) => {
      const win = typeof getWindow === 'function' ? getWindow() : null;
      const contents = confirmTarget(win);
      if (!contents) {
        resolve(null);
        return;
      }
      const id = `lc${++seq}`;
      const cleanup = watchConfirmTarget(win, contents, () => settle(id, null));
      pending.set(id, { resolve, cleanup });
      try {
        contents.send(CONFIRM_EVENT, {
          id,
          title: String(options.title || ''),
          body: String(options.body || ''),
          confirmText: options.confirmText ? String(options.confirmText) : '',
          cancelText: options.cancelText ? String(options.cancelText) : '',
          danger: options.danger === true,
        });
      } catch {
        settle(id, null);
      }
    });
    const result = queue.then(run, run);
    queue = result.then(() => {}, () => {});
    return result;
  }

  // Lane-module seam: registerLauncherChannels mounts this through the same
  // authorized `handle` wrapper as every other launcher channel.
  /** @param {{ handle: (channel: string, listener: (event: any, payload?: any) => any) => void }} ctx */
  function register(ctx) {
    ctx.handle(RESPONSE_CHANNEL, (/** @type {any} */ _event, /** @type {any} */ payload) => respond(payload));
  }

  return { ask, respond, register };
}

module.exports = { createLauncherConfirm, CONFIRM_EVENT, RESPONSE_CHANNEL };
