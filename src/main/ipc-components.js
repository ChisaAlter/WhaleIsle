'use strict';

// Launcher components lane (refactor plan §5.0/§5.1). Mounts the
// shell:components-* channels through the shared authorized handle and
// contributes the `components` status key; all orchestration lives in
// src/launcher/components/.
const { createComponentsService } = require('../launcher/components');

let service = null;
let serviceDeps = null;
let quitHooked = false;
let bridgeListed = false;
let bridgeService = null;
/** @type {Promise<any> | null} */
let catalogRefreshInFlight = null;

function ensureService() {
  if (!service) {
    service = createComponentsService(serviceDeps || {});
  }
  return service;
}

// Test seam — swap the deps the singleton service is built with.
function _configureForTest(deps) {
  serviceDeps = deps || {};
  service = null;
  quitHooked = false;
  bridgeListed = false;
  bridgeService = null;
  catalogRefreshInFlight = null;
}

function register({ handle, send, onQuitCommit }) {
  const svc = ensureService();
  const bridge = serviceDeps ? serviceDeps.magpie : require('../launcher/magpie').magpieService();
  const bridgeId = bridge?.id || 'magpie';
  bridgeService = bridge || null;
  const progress = (/** @type {any} */ event, /** @type {any} */ id) => (/** @type {any} */ payload) => send(event, 'shell:components-progress', { id, ...payload });
  const isBridge = (/** @type {any} */ id) => Boolean(bridge && id === bridgeId);

  const notifyBridgeRefresh = (/** @type {any} */ event) => {
    try {
      if (!event?.sender?.isDestroyed?.()) {
        send(event, 'shell:components-progress', { id: bridgeId, phase: 'done', percent: 100 });
      }
    } catch {
      // Launcher window may already be closed when background work finishes.
    }
  };

  const triggerBackgroundCatalogRefresh = (/** @type {any} */ event) => {
    if (catalogRefreshInFlight || typeof bridge?.refreshCatalog !== 'function') {
      return catalogRefreshInFlight;
    }
    const before = typeof bridge.row === 'function' ? JSON.stringify(bridge.row()) : '';
    catalogRefreshInFlight = Promise.resolve()
      .then(() => bridge.refreshCatalog())
      .then((updatedRow) => {
        if (updatedRow && JSON.stringify(updatedRow) !== before) {
          notifyBridgeRefresh(event);
        }
        return updatedRow;
      })
      .catch(() => {
        // Background catalog failure is exposed via bridge.row().message on next refresh/poll.
      })
      .finally(() => {
        catalogRefreshInFlight = null;
      });
    return catalogRefreshInFlight;
  };

  handle('shell:components-list', async (/** @type {any} */ event, options) => {
    const list = svc.list();
    if (!bridge) return list;
    if (options?.refresh === true) {
      if (catalogRefreshInFlight) {
        await catalogRefreshInFlight;
      }
      await bridge.refreshCatalog();
      bridgeListed = true;
    } else if (!bridgeListed) {
      await bridge.reconcile?.();
      bridgeListed = true;
      void triggerBackgroundCatalogRefresh(event);
    } else {
      await bridge.reconcile?.();
    }
    return { ...list, components: [bridge.row(), ...list.components] };
  });

  handle('shell:components-install', (event, arg) => {
    const id = typeof arg === 'string' ? arg : arg?.id;
    return isBridge(id) ? bridge.install(progress(event, id)) : svc.install(arg, progress(event, id));
  });

  handle('shell:components-start', (event, id) => (isBridge(id) ? bridge.start(progress(event, id)) : svc.start(id, progress(event, id))));

  handle('shell:components-stop', async (event, id) => {
    if (!isBridge(id)) return svc.stop(id, progress(event, id));
    const result = await bridge.stop(progress(event, id));
    if (result.ok) require('./magpie-window').closeMagpieWindow();
    return result;
  });

  handle('shell:components-update', async (event, id) => {
    if (!isBridge(id)) return svc.update(id, progress(event, id));
    const previousUrl = bridge.state()?.url;
    const result = await bridge.update(progress(event, id));
    // A failed switch can restore the old version on a new management URL.
    if ((result.ok && !result.message) || bridge.state()?.url !== previousUrl) require('./magpie-window').closeMagpieWindow();
    return result;
  });

  handle('shell:components-rollback', async (event, id) => {
    if (!isBridge(id)) return svc.rollback(id, progress(event, id));
    const previousUrl = bridge.state()?.url;
    const result = await bridge.rollback(progress(event, id));
    if (result.ok || bridge.state()?.url !== previousUrl) require('./magpie-window').closeMagpieWindow();
    return result;
  });

  handle('shell:components-uninstall', async (event, arg) => {
    const id = typeof arg === 'string' ? arg : arg?.id;
    if (!isBridge(id)) return svc.uninstall(id, progress(event, id));
    const previousUrl = bridge.state()?.url;
    const result = await bridge.uninstall(arg, progress(event, id));
    if (result.ok || bridge.state()?.url !== previousUrl) require('./magpie-window').closeMagpieWindow();
    return result;
  });
  handle('shell:components-uninstall-info', (_event, id) => (isBridge(id) ? bridge.uninstallInfo() : {}));
  handle('shell:components-open', async (event, id) => {
    if (!isBridge(id)) return { ok: false, error: 'unknown-component' };
    const result = await bridge.start(progress(event, id), { open: true });
    if (!result.ok) return result;
    const row = typeof bridge.row === 'function' ? bridge.row() : null;
    require('./magpie-window').openMagpieWindow({
      url: result.url,
      ownership: result.ownership || row?.ownership,
      version: result.version || row?.installedVersion,
      onClose: () => {
        const cleanup = typeof bridge.stopCompanion === 'function'
          ? Promise.resolve(bridge.stopCompanion())
          : Promise.resolve();
        void cleanup
          .catch(() => {
            // Best-effort companion stop when Magpie window closes.
          })
          .finally(() => {
            notifyBridgeRefresh(event);
          });
      },
    });
    return { ok: true };
  });

  // Services supervised by this launcher die with it (feature card:
  // 退出 Launcher 时停止其监管的服务); closing the window alone keeps them.
  // The full package routes the cleanup through the task-protection commit
  // point — `before-quit` fires even when the protection prompt cancels the
  // quit, so a plain listener would shut services down on a cancelled quit.
  if (!quitHooked) {
    quitHooked = true;
    const stopBridge = () => (typeof bridge?.shutdown === 'function' ? bridge.shutdown() : bridge?.stopCompanion?.());
    const shutdownAll = () => {
      svc.shutdown();
      return stopBridge();
    };
    if (typeof onQuitCommit === 'function') {
      onQuitCommit(shutdownAll);
    } else {
      try {
        const { app } = require('electron');
        let bridgeStopped = false;
        app.on('before-quit', (/** @type {Electron.Event} */ event) => {
          svc.shutdown();
          const hasBridgeStop = typeof bridge?.shutdown === 'function' || typeof bridge?.stopCompanion === 'function';
          if (bridgeStopped || !hasBridgeStop) return;
          bridgeStopped = true;
          event.preventDefault();
          Promise.resolve(stopBridge())
            .catch((error) => {
              console.warn('[src/main/ipc-components.js] bridge shutdown failed during before-quit', error);
            })
            .finally(() => { app.quit(); });
        });
      } catch {
        // outside Electron (unit tests) — shutdown stays reachable directly
      }
    }
  }
}

function contributeStatus() {
  if (!service) {
    return null;
  }
  return { components: [...(bridgeService ? [bridgeService.row()] : []), ...service.snapshot()] };
}

module.exports = { register, contributeStatus, _configureForTest };
