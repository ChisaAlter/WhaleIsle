'use strict';

// Slim launcher package entry. This process never loads the harness/vendor
// runtime: the desktop app is a separately installed product this launcher
// downloads, installs, updates, starts, and probes. Only the launcher window
// and the launcher IPC surface exist here.

const { app, dialog, Notification } = require('electron');
// Respect OS GPU power policy by default; opt in to discrete GPU only when explicitly requested.
if (process.env.DSHD_FORCE_HIGH_PERF_GPU === '1') {
  app.commandLine.appendSwitch('force_high_performance_gpu');
}
const { systemNotificationsSupported } = require('../main/system-notifications');
const { LAUNCHER_NAME, LEGACY_LAUNCHER_USER_DATA, preserveUserDataPath } = require('../shared/product-identity');
const { plainReleaseNotes } = require('../shared/release-notes');
preserveUserDataPath(app, LEGACY_LAUNCHER_USER_DATA);
app.setName(LAUNCHER_NAME);

const fs = require('fs');
const path = require('path');

// Packaged GUI processes have no console: fatal failures must leave a trace.
/** @type {(line: string) => void} */
let trace = () => {};
// A fatal failure is answered with a crash report and an exit, never an error box.
/** @type {(error: unknown) => void} */
let exitAfterReport = () => app.exit(1);
try {
  const logDir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, 'main.log');
  const write = (/** @type {string} */ line) => {
    try { fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`); } catch { /* The emergency logger cannot report its own disk failure recursively. */ }
  };
  trace = write;
  const { createMainFailureReporter } = require('../main/crash-report');
  const reportFailure = createMainFailureReporter({
    directory: () => path.join(app.getPath('logs'), 'crash'),
    isReady: () => app.isReady(),
    describeApp: () => ({
      name: LAUNCHER_NAME,
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron || '',
      node: process.versions.node || '',
      locale: app.isReady() ? app.getLocale() : '',
    }),
  });
  exitAfterReport = (error) => {
    const timer = setTimeout(() => app.exit(1), 3000);
    void Promise.resolve(reportFailure(error)).finally(() => {
      clearTimeout(timer);
      app.exit(1);
    });
  };
  let fatalReported = false;
  process.on('uncaughtException', (error) => {
    write(`uncaughtException: ${error && error.stack ? error.stack : error}`);
    // A log-only handler would leave a window-less zombie: fail visible.
    if (fatalReported) {
      app.exit(1);
      return;
    }
    fatalReported = true;
    exitAfterReport(error);
  });
  process.on('unhandledRejection', (reason) => {
    write(`unhandledRejection: ${reason instanceof Error && reason.stack ? reason.stack : reason}`);
  });
} catch { /* Logging initialization must not prevent the launcher from showing its diagnostics UI. */ }
const { getLauncherWindow, prepareLauncher, showLauncher, sendToLauncher } = require('../main/window');
const { watchSystemTheme } = require('../main/chrome');
const { loadConfig, saveConfig } = require('../main/config');
const { hideOnClose } = require('../main/close-behavior');
const ipcComponents = require('../main/ipc-components');
const { createLauncherTray } = require('./tray');
const { desktopStateDir } = require('../launcher/product');
const {
  setDesktopDshHome,
  sanitizePackagedDshHomeEnv,
} = require('../shared/dsh-home');
const { recoverInterruptedImport } = require('../main/data-import');
const { recoverPendingDeltas } = require('../launcher/delta/apply');
const runtimeInstall = require('../launcher/runtime-install');
const {
  runColdStartGate,
  createParkedUpdateDrainer,
  presentUpdateAsk,
} = require('../main/launcher-gate');
const { registerSlimIpc } = require('./ipc');
const { createLauncherConfirm } = require('../launcher/launcher-confirm');

let quitting = false;
/** @type {import('electron').Tray | null} */
let tray = null;

// Launcher-owned confirmations (update ask, unverified installer) render as
// the renderer's app-confirm card via this bridge; a null answer falls back
// to the native messagebox so a dead window can never silently authorize.
const launcherConfirm = createLauncherConfirm({ getWindow: getLauncherWindow });

function quitApp() {
  quitting = true;
  app.quit();
}

// Close hides to the tray (A5): supervised components keep running while the
// window is hidden, and before-quit is still what tears them down on a real
// quit. If the tray could not be created we must not strand a windowless
// process — fall through to the default close.
function supervisedComponentsLabel() {
  try {
    const snap = ipcComponents.contributeStatus()?.components;
    const { isPidAlive } = require('../launcher/components/lifecycle');
    const running = Array.isArray(snap) ? snap.filter((c) => {
      if (!c) return false;
      if (c.ownership === 'external') return false;
      if (c.ownership === 'external-ui-companion') {
        return Boolean(c.companionPid && isPidAlive(c.companionPid));
      }
      if (c.ownership === 'managed' || c.ownership === 'managed-shared-config') {
        return c.state === 'running' && (!c.pid || isPidAlive(c.pid));
      }
      return c.state === 'running' && (!c.pid || isPidAlive(c.pid));
    }).length : 0;
    return running > 0 ? `组件运行中：${running} 个` : '无组件运行';
  } catch {
    return undefined;
  }
}

/** @param {import('electron').BrowserWindow} win */
function bindLauncherClose(win) {
  win.on('close', (event) => {
    if (quitting || !tray || !hideOnClose(loadConfig(), quitting)) {
      return;
    }
    event.preventDefault();
    win.hide();
    // First hide only: explain where the window went. Persisted under the
    // launcher config; written via saveConfig (not the renderer whitelist).
    try {
      if (!loadConfig().trayHintShown && systemNotificationsSupported(Notification)) {
        new Notification({
          title: '已最小化到托盘',
          body: '双击托盘图标可重新打开启动器；从托盘菜单可完全退出。',
        }).show();
        saveConfig({ trayHintShown: true });
      }
    } catch (error) {
      trace(`tray hint failed: ${error instanceof Error && error.message ? error.message : String(error)}`);
    }
  });
}

/** @param {{tag?: string, latest?: string} | null | undefined} info */
async function confirmUnverified(info) {
  const message = `版本 ${info?.tag || info?.latest || ''} 未提供 SHA512SUMS.txt 校验清单，无法验证安装包完整性。仍要下载并安装吗？`;
  const bridged = await launcherConfirm.ask({
    title: '安装包无法校验',
    body: message,
    confirmText: '仍要安装',
    cancelText: '取消',
    danger: true,
  });
  if (bridged !== null) {
    return bridged;
  }
  const result = await dialog.showMessageBox(getLauncherWindow() || undefined, {
    type: 'warning',
    buttons: ['仍要安装', '取消'],
    defaultId: 1,
    cancelId: 1,
    title: '安装包无法校验',
    message,
    noLink: true,
  });
  return result.response === 0;
}

/** @param {{latest?: string, version?: string, notes?: unknown}} check */
async function confirmUpdateAsk(check) {
  const notes = plainReleaseNotes(check?.notes);
  const body = `是否更新到 ${check.latest || check.version || ''}？`
    + '\n启动器将下载完整安装包。增量更新可在已安装的桌面程序中选择。'
    + (notes ? `\n\n${notes}` : '');
  const bridged = await launcherConfirm.ask({
    title: '发现新版本',
    body,
    confirmText: '完全下载',
    cancelText: '稍后',
  });
  if (bridged !== null) {
    return bridged;
  }
  const result = await dialog.showMessageBox(getLauncherWindow() || undefined, {
    type: 'question',
    buttons: ['完全下载', '稍后'],
    defaultId: 0,
    cancelId: 1,
    title: '发现新版本',
    message: `是否更新到 ${check.latest || check.version || ''}？`,
    detail: notes || undefined,
    noLink: true,
  });
  return result.response === 0;
}

// The cold-start install path is the runtime install lane: the launcher
// stays alive, the installer runs elevated, and the registration settles by
// polling rather than by this process quitting.
/**
 * @param {(payload: unknown) => void} onProgress
 * @param {{tag?: string, route?: string} | undefined} check
 */
function gateInstallUpdate(onProgress, check) {
  return runtimeInstall.installRuntime(
    check ? { tag: check.tag, route: check.route } : {},
    onProgress,
    { confirmUnverified, expectedCheck: check },
  );
}

function launcherVisible() {
  const win = getLauncherWindow();
  return Boolean(win && !win.isDestroyed() && win.isVisible());
}

const boundLauncherWindows = new WeakSet();

/**
 * Attach close-to-tray and show listeners once per created launcher BrowserWindow.
 * @param {import('electron').BrowserWindow | null | undefined} win
 */
function attachLauncherWindowListeners(win) {
  if (!win || win.isDestroyed() || boundLauncherWindows.has(win)) {
    return;
  }
  boundLauncherWindows.add(win);
  bindLauncherClose(win);
  // A visible launcher is the only surface allowed to consume a parked
  // late update check.
  win.on('show', () => {
    void drainParkedUpdateCheck.drain({ generation: win });
  });
}

async function openLauncher() {
  const prepared = await prepareLauncher();
  attachLauncherWindowListeners(prepared);
  const win = await showLauncher();
  attachLauncherWindowListeners(win);
  void drainParkedUpdateCheck.drain({ generation: win });
  return win;
}

const drainParkedUpdateCheck = createParkedUpdateDrainer({
  readConfig: () => loadConfig(),
  isVisible: launcherVisible,
  isQuitting: () => quitting,
  isCurrentGeneration: (generation) => (
    generation === undefined || (getLauncherWindow() === generation && launcherVisible())
  ),
  log: (message) => console.error(`[launcher] ${message}`),
  present: (check, { generation }) => presentUpdateAsk({
    config: loadConfig(),
    isPackaged: app.isPackaged,
    check,
    confirmUpdate: confirmUpdateAsk,
    installUpdate: gateInstallUpdate,
    openLauncher,
    sendToLauncher,
    alreadyVisible: true,
    shouldContinue: () => {
      if (quitting) return false;
      const win = getLauncherWindow();
      return Boolean(win && win.isVisible() && (generation === undefined || generation === win));
    },
  }),
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    void openLauncher();
  });

  app.on('before-quit', () => {
    quitting = true;
    if (tray) {
      tray.destroy();
      tray = null;
    }
  });

  app.whenReady().then(async () => {
    trace('whenReady');
    const homeEnv = sanitizePackagedDshHomeEnv({ isPackaged: app.isPackaged });
    if (homeEnv.dropped) {
      console.error(`[launcher] 忽略继承的 DSHD_HOME=${homeEnv.value}（packaged 下需要 DSHD_ALLOW_ENV_HOME=1）`);
    }
    // The launcher keeps its own userData (own config + own single-instance
    // lock); dsh-home, the plugin profiles and the import/last-start journal
    // are the runtime's state, so they point at the desktop home explicitly.
    const desktopDir = desktopStateDir(app);
    fs.mkdirSync(setDesktopDshHome(path.join(desktopDir, 'dsh-home')), { recursive: true });

    trace(`dsh-home=${path.join(desktopDir, 'dsh-home')}`);

    // Window chrome IPC binds inside attachIntegratedChrome on window create.
    watchSystemTheme({});
    registerSlimIpc({ launcherConfirm });
    trace('ipc-registered');

    const win = await prepareLauncher();
    trace('launcher-prepared');
    try {
      tray = createLauncherTray({
        onShow: () => void openLauncher(),
        onQuit: quitApp,
        toolTip: LAUNCHER_NAME,
        statusLabel: supervisedComponentsLabel,
      });
    } catch (error) {
      trace(`tray create failed: ${error instanceof Error && error.stack ? error.stack : String(error)}`);
    }
    attachLauncherWindowListeners(win);

    try {
      const installed = runtimeInstall.installedInfo({ fresh: true });
      if (installed?.installPath) {
        const res = recoverPendingDeltas(installed.installPath);
        if (res.recovered > 0) {
          trace(`delta-recover restored ${res.recovered} interrupted transaction(s)`);
        }
      }
    } catch (error) {
      trace(`delta-recover failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    await runColdStartGate({
      config: loadConfig(),
      userDataDir: desktopDir,
      isPackaged: app.isPackaged,
      checkUpdate: () => runtimeInstall.checkDesktopUpdate(),
      confirmUpdate: confirmUpdateAsk,
      installUpdate: gateInstallUpdate,
      openLauncher,
      sendToLauncher,
      recoverInterruptedImport: () => recoverInterruptedImport({ userDataDir: desktopDir }),
      startDesktop: () => runtimeInstall.startExternalDesktop(),
      log: /** @type {(line: string, level?: string) => void} */ ((line, level) => {
        trace(`gate:${line}`);
        (level === 'error' ? console.error : console.log)(`[launcher] ${line}`);
      }),
    });
    trace('gate-done');
  }).catch((error) => {
    trace(`whenReady chain failed: ${error instanceof Error && error.stack ? error.stack : String(error)}`);
    // Never strand a hidden window-less process: leave a crash report and exit.
    exitAfterReport(error);
  });
}
