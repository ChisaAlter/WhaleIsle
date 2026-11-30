'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { app, nativeImage } = require('electron');

const execFileAsync = promisify(execFile);
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const VISIBLE_CONTROL = `(el) => {
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1 || r.x < 0 || r.y < 0 || r.right > innerWidth || r.bottom > innerHeight
      || !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return hit === el || el.contains(hit);
}`;

async function waitFor(probe, label, deadline = Date.now() + 12_000) {
  while (Date.now() < deadline) {
    if (await probe()) return;
    await sleep(150);
  }
  throw new Error(`${label} did not settle`);
}

// BrowserWindow's macOS handle is an NSView*. Query actual AppKit buttons,
// then invoke their normal target/action. This does not test physical hit areas.
function cocoaButtons() {
  const objc = require('koffi').load('/usr/lib/libobjc.A.dylib');
  const selector = objc.func('sel_registerName', 'void *', ['str']);
  const object = objc.func('objc_msgSend', 'void *', ['void *', 'void *']);
  const button = objc.func('objc_msgSend', 'void *', ['void *', 'void *', 'uintptr_t']);
  const flag = objc.func('objc_msgSend', 'int8_t', ['void *', 'void *']);
  const number = objc.func('objc_msgSend', 'intptr_t', ['void *', 'void *']);
  const queueAction = objc.func('objc_msgSend', 'void', ['void *', 'void *', 'void *', 'void *', 'double']);
  const names = new Map();
  const sel = name => {
    if (!names.has(name)) names.set(name, selector(name));
    return names.get(name);
  };
  const windowFor = win => object(win.getNativeWindowHandle().readBigUInt64LE(), sel('window'));
  return {
    snapshot(win) {
      const nsWindow = windowFor(win);
      assert.ok(nsWindow, 'NSView must belong to the packaged NSWindow');
      return {
        windowNumber: Number(number(nsWindow, sel('windowNumber'))),
        position: win.getWindowButtonPosition(),
        buttons: ['close', 'minimize', 'zoom'].map((name, type) => {
          const native = button(nsWindow, sel('standardWindowButton:'), type);
          return {
            name,
            present: Boolean(native),
            hidden: native ? Boolean(flag(native, sel('isHiddenOrHasHiddenAncestor'))) : true,
            enabled: native ? Boolean(flag(native, sel('isEnabled'))) : false,
          };
        }),
      };
    },
    click(win, type) {
      const native = button(windowFor(win), sel('standardWindowButton:'), type);
      assert.ok(native, `native window button ${type} must exist`);
      assert.ok(flag(native, sel('isEnabled')), `native window button ${type} must be enabled`);
      // Koffi uses a separate native stack. Queue the same button action on
      // AppKit's run loop so Electron's JS events run after that stack exits.
      queueAction(native, sel('performSelector:withObject:afterDelay:'), sel('performClick:'), null, 0);
    },
  };
}

/**
 * @param {{ isEmpty: () => boolean, getSize: () => { width: number, height: number }, toBitmap: () => Buffer }} image
 * @returns {boolean}
 */
function isNonFlatImage(image) {
  if (!image || image.isEmpty()) return false;
  const size = image.getSize();
  const pixels = image.toBitmap();
  const colors = new Set();
  let lit = 0;
  let sampled = 0;
  for (let offset = 0; offset + 3 < pixels.length; offset += 64) {
    sampled += 1;
    if (Math.max(pixels[offset], pixels[offset + 1], pixels[offset + 2]) > 16) lit += 1;
    if (colors.size < 32) colors.add(pixels.subarray(offset, offset + 3).toString('hex'));
  }
  return size.width > 200 && size.height > 200 && sampled > 0 && lit / sampled > 0.02 && colors.size > 12;
}

/**
 * Wait until an uncovered/resized WebContents commits two rAF ticks and a real
 * non-flat Chromium frame before invoking macOS OS-level `screencapture`.
 *
 * @param {{ executeJavaScript: (code: string) => Promise<any>, capturePage: () => Promise<any>, invalidate?: () => void }} targetWc
 * @param {string} label
 * @param {number} [deadline]
 * @param {{ waitForImpl?: typeof waitFor }} [deps]
 */
async function waitForPaintSurface(targetWc, label, deadline = Date.now() + 12_000, deps = {}) {
  const waitForImpl = deps.waitForImpl || waitFor;
  const remaining = Math.max(0, deadline - Date.now());
  await targetWc.executeJavaScript(`new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(${JSON.stringify(`${label} rAF did not settle`)})), ${remaining});
    requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve(); }));
  })`);
  /** @type {any} */
  let painted = null;
  await waitForImpl(async () => {
    const left = Math.max(1, deadline - Date.now());
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const frame = await Promise.race([
      targetWc.capturePage(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} capture did not settle`)), left);
      }),
    ]).finally(() => clearTimeout(timer));
    if (isNonFlatImage(frame)) {
      painted = frame;
      return true;
    }
    if (typeof targetWc.invalidate === 'function') targetWc.invalidate();
    return false;
  }, label, deadline);
  return painted;
}

async function captureWindow(win, native, dir, name) {
  const file = path.join(dir, `${name}.png`);
  const snapshot = native.snapshot(win);
  // Let AppKit and Chromium present the resized frame while the OS captures it.
  await execFileAsync('/usr/sbin/screencapture', ['-x', '-o', '-l', String(snapshot.windowNumber), file], { timeout: 10_000 });
  const image = nativeImage.createFromPath(file);
  assert.equal(image.isEmpty(), false, `${name}: OS capture must be readable`);
  const size = image.getSize();
  assert.ok(isNonFlatImage(image), `${name}: OS screenshot is empty, black, or a flat surface`);
  return { file: path.basename(file), size, native: snapshot };
}

async function mainLayout(wc) {
  return wc.executeJavaScript(`(() => {
    const visibleControl = ${VISIBLE_CONTROL};
    const frame = document.querySelector('[data-sidebar-collapsed]') || document.querySelector('[class*="frame"]');
    const rect = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
    const fullscreen = document.documentElement.hasAttribute('data-fullscreen');
    const leading = document.querySelector('[data-shell-leading-band]');
    const reopen = leading && Array.from(leading.querySelectorAll('button')).find(el =>
      /open sidebar|打开侧边栏/i.test(el.getAttribute('aria-label') || ''));
    const composer = document.querySelector('[data-composer-seat]');
    const send = composer?.querySelector('button[aria-label="Send message"], button[aria-label="发送消息"]');
    const toolbar = document.querySelector('[data-titlebar-trailing]');
    const geometry = el => el ? { rect: rect(el), visibleAndHit: visibleControl(el) } : null;
    const overlap = fullscreen ? [] : Array.from(document.querySelectorAll('button, input, a[href]')).filter(el => {
      const r = el.getBoundingClientRect();
      return visibleControl(el) && r.y < 40 && r.bottom > 8 && r.x < 80 && r.right > 8;
    }).map(el => ({ label: el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 50), rect: rect(el) }));
    return {
      viewport: { width: innerWidth, height: innerHeight },
      platform: document.documentElement.dataset.platform,
      fullscreen,
      collapsed: frame?.hasAttribute('data-sidebar-collapsed') || false,
      leading: leading ? rect(leading) : null,
      reopen: reopen ? { rect: rect(reopen), visibleAndHit: visibleControl(reopen) } : null,
      geometry: {
        frame: geometry(frame),
        composer: geometry(composer),
        send: geometry(send),
        toolbar: toolbar ? { ...geometry(toolbar), buttons: Array.from(toolbar.querySelectorAll('button')).map(geometry) } : null,
      },
      overlap,
      customButtons: document.querySelectorAll('#dshd-shell-controls [data-act]').length,
      bodyRadius: getComputedStyle(document.body).borderTopLeftRadius,
      ringDisplay: getComputedStyle(document.getElementById('dshd-frame-ring')).display,
    };
  })()`);
}

async function setSidebar(wc, collapsed) {
  if ((await mainLayout(wc)).collapsed === collapsed) return;
  const clicked = await wc.executeJavaScript(`(() => {
    const visibleControl = ${VISIBLE_CONTROL};
    const scope = ${collapsed} ? document : document.querySelector('[data-shell-leading-band]');
    const button = scope && Array.from(scope.querySelectorAll('button')).find(el => {
      const r = el.getBoundingClientRect();
      return visibleControl(el) && r.y < 60 && /open sidebar|collapse sidebar|打开侧边栏|收起侧边栏/i.test(el.getAttribute('aria-label') || '');
    });
    if (!button) return null;
    const r = button.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  assert.ok(clicked, 'the sidebar toggle must be visible, inside the viewport, and hit at its center');
  wc.sendInputEvent({ type: 'mouseMove', ...clicked });
  wc.sendInputEvent({ type: 'mouseDown', ...clicked, button: 'left', clickCount: 1 });
  wc.sendInputEvent({ type: 'mouseUp', ...clicked, button: 'left', clickCount: 1 });
  await waitFor(async () => (await mainLayout(wc)).collapsed === collapsed, 'sidebar toggle');
  await sleep(300);
}

/**
 * @param {string} baseUrl
 * @param {string} method
 * @param {Record<string, unknown>} [params]
 * @param {typeof fetch} [fetchImpl]
 * @param {{ cookie?: string }} [options]
 */
async function botsRpc(baseUrl, method, params = {}, fetchImpl = fetch, options = {}) {
  const endpoint = new URL('/dsh-bots/rpc', baseUrl).toString();
  /** @type {Record<string, string>} */
  const headers = { 'content-type': 'application/json' };
  if (options.cookie) headers.Cookie = options.cookie;
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ method, params }),
  });
  const body = await response.text();
  /** @type {{ ok?: boolean, result?: any, error?: { code?: string, message?: string } }} */
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error(`bots RPC ${method} returned non-JSON (HTTP ${response.status})`);
  }
  if (!response.ok || !parsed || parsed.ok !== true) {
    const message = parsed?.error?.message || parsed?.error?.code || `HTTP ${response.status}`;
    throw new Error(`bots RPC ${method} failed: ${message}`);
  }
  return parsed.result;
}

/**
 * Orca Bots starts with zero bots on a fresh throwaway profile, where
 * `window.__dshWhaleOpen()` intentionally opens the New Bot modal and returns
 * `null`. Seed one silent bot (`skipKickoff: true`, zero model calls) when the
 * roster is empty, wait for the sidebar store to hydrate via SSE, then open
 * its real persistent home Session through `window.__dshWhaleOpen()`.
 *
 * @param {{ executeJavaScript: (code: string) => Promise<any> }} wc
 * @param {string} baseUrl
 * @param {{ cookie?: string }} auth
 * @param {{ fetchImpl?: typeof fetch, waitForImpl?: typeof waitFor, botName?: string }} [deps]
 */
async function ensureSmokeBotSession(wc, baseUrl, auth, deps = {}) {
  const fetchImpl = deps.fetchImpl || fetch;
  const waitForImpl = deps.waitForImpl || waitFor;
  const botName = deps.botName || 'mac-caption-qa';
  await waitForImpl(
    () => wc.executeJavaScript(`typeof window.__dshWhaleOpen === 'function' && Boolean(document.querySelector('.dsh-bots-section'))`),
    'built-in Session navigation',
  );
  const listed = await botsRpc(baseUrl, 'bots.list', {}, fetchImpl, auth);
  let seededBot = false;
  if (!Array.isArray(listed?.bots) || listed.bots.length === 0) {
    const created = await botsRpc(baseUrl, 'bots.create', { name: botName, skipKickoff: true }, fetchImpl, auth);
    assert.equal(typeof created?.sessionId, 'string', 'bots.create must provision a real home Session');
    seededBot = true;
  }
  await waitForImpl(() => wc.executeJavaScript(`Boolean(document.querySelector('.dsh-bots-card'))`), 'built-in Bot sidebar card');
  const sessionId = await wc.executeJavaScript('window.__dshWhaleOpen()');
  assert.equal(typeof sessionId, 'string', 'the product entry must open a real Session');
  assert.ok(sessionId.length > 0, 'the product entry must return a non-empty Session id');
  return { sessionId, seededBot };
}

async function runMacosChromeQa(win, wc, helpers) {
  const dir = process.env.DSH_MACOS_CHROME_EVIDENCE_DIR || path.join(app.getPath('userData'), 'macos-chrome');
  fs.mkdirSync(dir, { recursive: true });
  const result = { ok: false, nativeAction: 'NSButton performClick: queued on AppKit run loop, not physical mouse hit testing', visualReview: 'pending', steps: [], screenshots: [] };
  const persist = () => fs.writeFileSync(path.join(dir, 'macos-chrome.json'), JSON.stringify(result, null, 2));
  const originalBounds = win.getBounds();
  const originalConfig = helpers.loadConfig();
  let launcher;
  const record = async (name, work) => {
    result.activeStep = name;
    persist();
    console.log(`[DSH_MACOS_STEP] ${name} start`);
    const detail = await work();
    result.steps.push({ name, ok: true, detail });
    delete result.activeStep;
    persist();
    console.log(`[DSH_MACOS_STEP] ${name} passed`);
    return detail;
  };
  const prepareMainCapture = async (width, collapsed, deadline) => {
    let observed;
    try {
      await waitFor(async () => {
        const layout = await mainLayout(wc);
        const view = require('../window').getHarnessView();
        assert.ok(view && view.webContents === wc, 'capture must inspect the live Harness view');
        observed = { layout, windowBounds: win.getContentBounds(), viewBounds: view.getBounds() };
        const { frame, composer, send, toolbar } = layout.geometry;
        return Math.abs(layout.viewport.width - width) < 2 && layout.collapsed === collapsed
          && Math.abs(observed.windowBounds.width - width) < 2
          && Math.abs(observed.viewBounds.width - width) < 2
          && Math.abs(observed.viewBounds.height - layout.viewport.height) < 2
          && frame?.visibleAndHit && Math.abs(frame.rect.width - width) < 2
          && composer?.visibleAndHit && send?.visibleAndHit
          && toolbar?.visibleAndHit && toolbar.buttons.length > 0
          && toolbar.buttons.every(button => button?.visibleAndHit);
      }, `main ${width} complete layout and control hits`, deadline);
    } finally {
      result.layoutEvidence ||= [];
      result.layoutEvidence.push(observed || { width, collapsed, error: 'layout unavailable' });
      persist();
    }
    // innerWidth updates before responsive observers and native surface commits.
    // Keep the two paint frames and capture fence inside the same resize budget.
    await wc.executeJavaScript(`new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('resize paint frames did not settle')), ${Math.max(0, deadline - Date.now())});
      requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve(); }));
    })`);
    let timer;
    const paint = await Promise.race([
      wc.capturePage(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('resize paint capture did not settle')), Math.max(0, deadline - Date.now())); }),
    ]).finally(() => clearTimeout(timer));
    assert.equal(paint.isEmpty(), false, 'resize paint fence must contain a Chromium frame');
    observed.paintFence = { size: paint.getSize(), scaleFactors: paint.getScaleFactors() };
    if (width === 960 && !collapsed) {
      observed.paintFence.file = 'main-960-expanded-renderer.png';
      fs.writeFileSync(path.join(dir, observed.paintFence.file), paint.toPNG());
    }
    persist();
    return observed.layout;
  };
  try {
    const native = cocoaButtons();
    win.show();
    win.focus();
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'ESC' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'ESC' });
    await sleep(250);
    await record('main.1440.workspace-baseline', async () => {
      const deadline = Date.now() + 12_000;
      win.setSize(1440, 780);
      await waitFor(async () => Math.abs((await mainLayout(wc)).viewport.width - 1440) < 2, 'baseline main width', deadline);
      await setSidebar(wc, false);
      await prepareMainCapture(1440, false, deadline);
      result.screenshots.push(await captureWindow(win, native, dir, 'main-1440-baseline'));
      return 'original workspace view before the long-caption Session';
    });
    await record('main.persisted-long-title', async () => {
      const { rpc } = require('../workspace-rpc');
      const title = '验证 macOS 原生窗口按钮、标题栏留白与侧栏折叠后的完整长会话标题 / Reviewing native window controls, narrow layouts and sidebar reopening';
      const auth = { cookie: helpers.dsh.sessionCookie };
      // The built-in assistant's product entry opens a real persistent Session
      // without a prompt once a bot exists in the throwaway profile. Blank/owned
      // Sessions are intentionally absent from the ordinary sidebar.
      const { sessionId, seededBot } = await ensureSmokeBotSession(wc, helpers.dsh.baseUrl, auth);
      assert.equal(
        await wc.executeJavaScript(`Boolean(document.querySelector('[role="dialog"]'))`),
        false,
        'opening the seeded Bot Session must not leave a blocking modal dialog',
      );
      await rpc(helpers.dsh.baseUrl, 'session/rename', { request: { sessionId, title } }, fetch, auth);
      await rpc(helpers.dsh.baseUrl, 'session/setPresentation', { request: {
        sessionId, presentation: { owner: 'mac-caption-qa', title },
      } }, fetch, auth);
      await waitFor(() => wc.executeJavaScript(`Boolean(document.querySelector('[data-dshd-caption="title"]')?.textContent.includes(${JSON.stringify(title)}))`), 'persisted long caption');
      return { sessionId, title, entry: 'window.__dshWhaleOpen', seededBot, presentationOwner: 'mac-caption-qa', modelCalls: 0 };
    });
    await record('main.native-buttons', async () => {
      const snapshot = native.snapshot(win);
      assert.deepEqual(snapshot.position, { x: 16, y: 18 });
      assert.ok(snapshot.buttons.every(item => item.present && !item.hidden && item.enabled));
      return snapshot;
    });
    await record('boot.native-buttons-layout', async () => {
      const { getHarnessView, setBootHarnessCovered } = require('../window');
      const view = getHarnessView();
      assert.ok(view && view.webContents === wc && win.getBrowserViews().includes(view));
      const bounds = view.getBounds();
      try {
        const deadline = Date.now() + 12_000;
        win.removeBrowserView(view);
        setBootHarnessCovered(win, false);
        await waitFor(() => win.webContents.executeJavaScript(`Boolean(document.body && !document.body.hasAttribute('data-harness-covered') && getComputedStyle(document.body).visibility === 'visible')`), 'real boot visibility', deadline);
        // The underlying boot WebContents can be throttled while covered by the
        // Harness BrowserView; wait for Chromium to commit a real non-flat frame
        // before macOS `screencapture` reads the NSWindow backing store.
        await waitForPaintSurface(win.webContents, 'boot paint surface', deadline);
        await sleep(250);
        result.screenshots.push(await captureWindow(win, native, dir, 'boot'));
        return 'existing boot document uncovered; live Harness view retained';
      } finally {
        win.addBrowserView(view);
        view.setBounds(bounds);
        setBootHarnessCovered(win, true);
        await waitFor(() => win.webContents.executeJavaScript(`Boolean(document.body?.hasAttribute('data-harness-covered'))`), 'Harness coverage restored');
      }
    });
    for (const { width, collapsed } of [
      { width: 1440, collapsed: false },
      { width: 960, collapsed: false },
      { width: 960, collapsed: true },
    ]) {
      const deadline = Date.now() + 12_000;
      win.setSize(width, 780);
      win.center();
      await waitFor(async () => Math.abs((await mainLayout(wc)).viewport.width - width) < 2, `main width ${width}`, deadline);
      await setSidebar(wc, collapsed);
      await record(`main.${width}.${collapsed ? 'collapsed' : 'expanded'}`, async () => {
        const layout = await prepareMainCapture(width, collapsed, deadline);
        assert.equal(layout.platform, 'darwin');
        assert.equal(layout.customButtons, 0);
        assert.deepEqual(layout.overlap, [], 'HTML controls must clear native traffic lights');
        if (collapsed) {
          assert.ok(layout.leading && layout.leading.x >= 80, 'collapsed sidebar controls must clear traffic lights');
          assert.ok(layout.reopen?.visibleAndHit && layout.reopen.rect.x >= 80, 'the leading seat must contain a visible and hittable reopen button');
        }
        result.screenshots.push(await captureWindow(win, native, dir, `main-${width}-${collapsed ? 'collapsed' : 'expanded'}`));
        return layout;
      });
    }
    await record('main.collapsed-seat-reopens-sidebar', async () => {
      await setSidebar(wc, false);
      assert.equal((await mainLayout(wc)).collapsed, false);
      await setSidebar(wc, true);
      return 'visible leading-seat button coordinate input reopened the sidebar; sidebar collapsed again for fullscreen';
    });
    await record('main.native-minimize-restore', async () => {
      native.click(win, 1);
      await waitFor(() => win.isMinimized(), 'native minimize');
      win.restore();
      win.show();
      win.focus();
      await waitFor(() => !win.isMinimized() && win.isVisible(), 'restore');
      assert.ok(native.snapshot(win).buttons.every(item => !item.hidden));
      return 'native yellow target/action minimized; Electron restore reopened the window';
    });
    await record('main.native-fullscreen-enter-exit', async () => {
      let entered = false;
      let exited = false;
      const onEntered = () => { entered = true; };
      const onExited = () => { exited = true; };
      // isFullScreen/resize can update before AppKit's Spaces animation ends.
      // Its completion events are the boundary for OS capture and restoration.
      win.once('enter-full-screen', onEntered);
      win.once('leave-full-screen', onExited);
      try {
        native.click(win, 2);
        await waitFor(async () => entered && win.isFullScreen() && (await mainLayout(wc)).fullscreen, 'native fullscreen completion and preload');
        await sleep(500);
        const layout = await mainLayout(wc);
        assert.equal(layout.bodyRadius, '0px');
        assert.equal(layout.ringDisplay, 'none');
        // AppKit keeps standard buttons unhidden in its fullscreen title bar.
        // That flag does not prove they cover the content: retain the OS image
        // for visual review and verify the native green control stays available.
        const fullscreenNative = native.snapshot(win);
        result.screenshots.push(await captureWindow(win, native, dir, 'main-fullscreen'));
        assert.ok(fullscreenNative.buttons.some(item => item.name === 'zoom' && item.present && item.enabled),
          'native green control must remain available in AppKit fullscreen');
        win.setFullScreen(false);
        await waitFor(async () => exited && !win.isFullScreen() && !(await mainLayout(wc)).fullscreen, 'native fullscreen exit completion and preload');
        await sleep(500);
        assert.ok(native.snapshot(win).buttons.every(item => !item.hidden), 'native buttons must return after fullscreen');
        return { layout, native: fullscreenNative, nativeEvents: { entered, exited }, entry: 'native green NSButton performClick:', exit: 'Electron win.setFullScreen(false); native and preload state synchronized' };
      } finally {
        win.removeListener('enter-full-screen', onEntered);
        win.removeListener('leave-full-screen', onExited);
      }
    });
    await record('main.native-close-to-tray', async () => {
      helpers.saveConfig({ closeToTray: true });
      native.click(win, 0);
      await waitFor(() => !win.isVisible(), 'native close-to-tray');
      assert.equal(win.isDestroyed(), false);
      win.show();
      win.focus();
      return 'native red target/action hid the live main window';
    });
    await record('launcher.860.native-buttons-layout-close', async () => {
      await wc.executeJavaScript('window.shell.openLauncher()');
      launcher = require('../window').getLauncherWindow();
      assert.ok(launcher && !launcher.isDestroyed(), 'product launcher must open');
      launcher.setSize(860, 660);
      launcher.center();
      launcher.show();
      launcher.focus();
      await sleep(400);
      const snapshot = native.snapshot(launcher);
      assert.deepEqual(snapshot.position, { x: 16, y: 9 });
      assert.ok(snapshot.buttons.every(item => item.present && !item.hidden && item.enabled));
      const layout = await launcher.webContents.executeJavaScript(`(() => ({
        width: innerWidth,
        platform: document.documentElement.dataset.platform,
        customButtons: document.querySelectorAll('.window-controls [data-act]').length,
        horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
      }))()`);
      assert.equal(layout.platform, 'darwin');
      assert.equal(layout.customButtons, 0);
      assert.equal(layout.horizontalOverflow, false);
      result.screenshots.push(await captureWindow(launcher, native, dir, 'launcher-860'));
      native.click(launcher, 0);
      await waitFor(() => launcher.isDestroyed(), 'native launcher close');
      assert.equal(win.isDestroyed(), false, 'closing the launcher must preserve the main window');
      return { native: snapshot, layout };
    });
    result.ok = true;
  } catch (error) {
    result.error = String(error);
    result.steps.push({ name: 'macos-chrome-failed', ok: false, detail: String(error) });
  } finally {
    helpers.saveConfig({ closeToTray: originalConfig.closeToTray });
    if (launcher && !launcher.isDestroyed()) launcher.destroy();
    if (!win.isDestroyed()) {
      if (win.isFullScreen()) win.setFullScreen(false);
      if (win.isMinimized()) win.restore();
      win.setBounds(originalBounds);
      win.show();
    }
    persist();
  }
  return result;
}

module.exports = {
  runMacosChromeQa,
  cocoaButtons,
  botsRpc,
  ensureSmokeBotSession,
  isNonFlatImage,
  waitForPaintSurface,
};
