'use strict';

// Real Electron + Win32 WM_NCHITTEST regression gate for the integrated 48px
// caption band. Loads the production ui-web base.css directly from disk into
// the same transparent BrowserWindow + BrowserView shell Wisle ships on Windows.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserView, BrowserWindow, screen } = require('electron');
const koffi = require('koffi');
const { createSupervisedDir, startDirCleanupSupervisor } = require('./lib/owned-dir-supervisor.cjs');

const profile = createSupervisedDir({
  prefix: 'dsh-caption-drag-',
  receiptPrefix: 'dsh-caption-drag-cleanup-',
});
app.setPath('userData', profile.root);
startDirCleanupSupervisor(profile);
app.on('window-all-closed', () => {});

const WM_NCHITTEST = 0x0084;
const HTCLIENT = 1;
const HTCAPTION = 2;

const user32 = koffi.load('user32.dll');
const POINT = koffi.struct('POINT', { x: 'long', y: 'long' });
const ClientToScreen = user32.func('bool __stdcall ClientToScreen(uintptr_t hwnd, _Inout_ POINT *pt)');
const SendMessageW = user32.func('intptr_t __stdcall SendMessageW(uintptr_t hwnd, uint msg, uintptr_t wParam, intptr_t lParam)');

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @param {Electron.BrowserWindow} win
 * @param {number} dipX
 * @param {number} dipY
 * @returns {number}
 */
function hitTest(win, dipX, dipY) {
  const handle = win.getNativeWindowHandle();
  const hwnd = handle.length === 8 ? handle.readBigUInt64LE() : BigInt(handle.readUInt32LE());
  const scale = screen.getDisplayMatching(win.getBounds()).scaleFactor || 1;
  const pt = { x: Math.round(dipX * scale), y: Math.round(dipY * scale) };
  assert.ok(ClientToScreen(hwnd, pt), 'ClientToScreen failed');
  const lParam = ((pt.y & 0xffff) << 16) | (pt.x & 0xffff);
  return Number(SendMessageW(hwnd, WM_NCHITTEST, 0, lParam));
}

/**
 * @param {Electron.BrowserWindow} win
 * @param {number} dipX
 * @param {number} dipY
 * @param {number} expected
 * @param {string} label
 */
async function expectHit(win, dipX, dipY, expected, label) {
  let actual = hitTest(win, dipX, dipY);
  const deadline = Date.now() + 2000;
  while (actual !== expected && Date.now() < deadline) {
    await sleep(40);
    actual = hitTest(win, dipX, dipY);
  }
  assert.equal(actual, expected, `${label} at (${dipX},${dipY}): expected ${expected}, got ${actual}`);
  console.log(`PASS ${label} (${dipX},${dipY}) -> ${actual}`);
}

const { shellWindowChrome, attachIntegratedChrome, markWindowTransparent } = require('../src/main/chrome');

app.whenReady().then(async () => {
  const baseCssPath = path.join(__dirname, '..', 'vendor', 'deepseek-harness', 'packages', 'client', 'web', 'src', 'base.css');
  const baseCss = fs.readFileSync(baseCssPath, 'utf8');

  const win = new BrowserWindow({
    ...shellWindowChrome({
      width: 1100,
      height: 680,
      x: 80,
      y: 80,
      show: true,
    }),
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
    },
  });
  markWindowTransparent(win);
  attachIntegratedChrome(win);

  try {
    const bootHtml = `<!doctype html><html><head><style>
      html, body { margin:0; height:100%; background:transparent; }
      .caption { position:fixed; top:0; left:0; right:120px; height:48px; -webkit-app-region:drag; }
      body[data-harness-covered] .caption { -webkit-app-region:no-drag; pointer-events:none; }
      body[data-harness-covered] { visibility:hidden; }
    </style></head><body><div class="caption"></div></body></html>`;
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(bootHtml)}`);

    const view = new BrowserView({
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
      },
    });
    view.setBackgroundColor('#00000000');
    win.addBrowserView(view);
    const cb = win.getContentBounds();
    view.setBounds({ x: 0, y: 0, width: cb.width, height: cb.height });
    win.setTopBrowserView(view);

    const harnessHtml = `<!doctype html><html data-platform="win32"><head><style id="prod-base">${baseCss}</style><style>
      html, body { margin:0; height:100%; overflow:hidden; background:#15171c; color:#fff; }
      #root { height:100%; }
      .frame { position:relative; display:grid; grid-template-columns:240px 1fr; grid-template-rows:auto 1fr; width:100%; height:100%; overflow:clip; }
      .captionDrag { grid-column:1 / -1; grid-row:1; align-self:start; height:48px; -webkit-app-region:drag; }
      .sidebarCol { grid-column:1; grid-row:1 / 3; display:flex; flex-direction:column; overflow:hidden; min-height:0; }
      .logoRow { height:48px; flex:none; display:flex; align-items:center; justify-content:space-between; padding:0 12px; box-sizing:border-box; }
      .sidebarScroll { flex:1; overflow-y:auto; min-height:0; }
      .sidebarRowBtn { display:block; width:100%; height:44px; border:0; background:transparent; color:#fff; text-align:left; }
      .centerCol { grid-column:2; grid-row:1 / 3; display:grid; grid-template-rows:subgrid; overflow:hidden; isolation:isolate; min-height:0; }
      .root { display:grid; grid-template-rows:subgrid; grid-row:1 / -1; overflow:clip; min-height:0; }
      .header { grid-row:1; height:76px; padding:8px 20px 0; box-sizing:border-box; display:flex; align-items:flex-start; gap:12px; }
      .headerBtn { height:28px; padding:0 10px; }
      .body { grid-row:2; position:relative; display:flex; flex-direction:column; min-height:0; }
      .scrollBody { flex:1; overflow-y:auto; min-height:0; padding:0 24px; }
      .procBtn { display:block; width:100%; height:44px; margin:8px 0; }
      .codePre { display:block; width:100%; height:260px; margin:8px 0; background:#1e222b; }
      .linkRow { display:block; width:100%; height:44px; margin:8px 0; }
      .filler { height:2200px; }
      .titlebarTrailing { grid-column:2 / -1; grid-row:1; justify-self:end; align-self:start; z-index:21; display:flex; align-items:center; gap:16px; height:32px; margin-top:8px; margin-right:120px; }
      .trailBtn { width:40px; height:28px; }
      .pjTopbar { display:none; grid-column:2; grid-row:1; height:48px; align-items:center; gap:16px; padding:0 16px; box-sizing:border-box; z-index:20; }
      .pjPill { width:80px; height:28px; }
      .portalDialog { position:fixed; top:0; left:300px; width:400px; height:120px; z-index:999; background:#222; display:none; }
      #dsh-wallpaper, #dshd-frame-canvas, #dshd-frame-ring { position:fixed; inset:0; pointer-events:none; }
    </style></head><body>
      <div id="dsh-wallpaper" aria-hidden="true" data-window-decoration=""></div>
      <div id="root">
        <div class="frame">
          <div class="captionDrag" data-dshd-caption="band" aria-hidden="true"></div>
          <div class="sidebarCol">
            <div class="logoRow" data-window-drag>
              <button type="button" id="sidebar-brand" style="width:60px;height:28px;">Wisle</button>
              <button type="button" id="sidebar-toggle" style="width:28px;height:28px;">=</button>
            </div>
            <div class="sidebarScroll" id="sidebar-scroll">
              <button type="button" class="sidebarRowBtn" id="sidebar-row-1">Session 1</button>
              <button type="button" class="sidebarRowBtn">Session 2</button>
              <div class="filler"></div>
            </div>
          </div>
          <div class="centerCol">
            <div class="root" id="conv-root">
              <header class="header" data-window-drag data-dsh-header>
                <span>Title</span>
                <button type="button" class="headerBtn" id="header-btn">Action</button>
              </header>
              <div class="body">
                <div class="scrollBody" id="conv-scroll">
                  <button type="button" class="procBtn" id="proc-btn">Process Group</button>
                  <pre class="codePre" id="code-pre" tabindex="0"><code>const x = 1;</code></pre>
                  <a class="linkRow" id="msg-link" href="#x">Link inside message</a>
                  <div class="filler"></div>
                </div>
              </div>
            </div>
          </div>
          <header class="pjTopbar" id="pj-topbar" data-projects-topbar="true" data-window-drag-controls="">
            <button type="button" class="pjPill" id="pj-pill">Project</button>
          </header>
          <div class="titlebarTrailing" data-titlebar-trailing data-window-drag-controls>
            <button type="button" class="trailBtn" id="trail-btn-1">Git</button>
            <button type="button" class="trailBtn" id="trail-btn-2">Tab</button>
          </div>
        </div>
      </div>
      <div id="dshd-frame-canvas" aria-hidden="true" data-window-decoration=""></div>
      <div id="dshd-frame-ring" aria-hidden="true" data-window-decoration=""></div>
      <div class="portalDialog" id="portal-dialog" role="dialog">Portal Menu</div>
    </body></html>`;

    await view.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(harnessHtml)}`);
    await win.webContents.executeJavaScript("document.body.setAttribute('data-harness-covered', '')");
    await sleep(300);

    // 1. Baseline unscrolled titlebar blank and controls.
    await expectHit(win, 550, 24, HTCAPTION, 'unscrolled conversation titlebar blank');

    const rects = await view.webContents.executeJavaScript(`(() => {
      const mid = (id) => {
        const r = document.getElementById(id).getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      };
      return {
        headerBtn: mid('header-btn'),
        trail1: mid('trail-btn-1'),
        trail2: mid('trail-btn-2'),
        sidebarBrand: mid('sidebar-brand'),
        sidebarToggle: mid('sidebar-toggle'),
      };
    })()`);

    await expectHit(win, rects.headerBtn.x, rects.headerBtn.y, HTCLIENT, 'header button stays clickable');
    await expectHit(win, rects.trail1.x, rects.trail1.y, HTCLIENT, 'titlebarTrailing button 1 stays clickable');
    await expectHit(win, rects.trail2.x, rects.trail2.y, HTCLIENT, 'titlebarTrailing button 2 stays clickable');
    const gapX = Math.round((rects.trail1.right + rects.trail2.left) / 2);
    await expectHit(win, gapX, rects.trail1.y, HTCAPTION, 'gap between titlebarTrailing buttons drags');
    await expectHit(win, rects.sidebarBrand.x, rects.sidebarBrand.y, HTCLIENT, 'sidebar brand button stays clickable');
    await expectHit(win, 140, 24, HTCAPTION, 'sidebar logoRow blank drags');

    // 2. Scroll conversation so <button>, <pre tabindex="0">, and <a> land directly behind y=0..48.
    const scrolledBtn = await view.webContents.executeJavaScript(`(() => {
      const s = document.getElementById('conv-scroll');
      const b = document.getElementById('proc-btn');
      s.scrollTop += Math.max(0, b.getBoundingClientRect().top - 10);
      const r = b.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, region: getComputedStyle(b).getPropertyValue('-webkit-app-region') };
    })()`);
    assert.ok(scrolledBtn.top < 24 && scrolledBtn.bottom > 24, 'proc-btn must overlap y=24');
    assert.equal(scrolledBtn.region, 'none', 'scrolled transcript button must not carry no-drag');
    await expectHit(win, 550, 24, HTCAPTION, 'scrolled transcript button behind header still drags');

    const scrolledPre = await view.webContents.executeJavaScript(`(() => {
      const s = document.getElementById('conv-scroll');
      const p = document.getElementById('code-pre');
      s.scrollTop += Math.max(0, p.getBoundingClientRect().top - 10);
      const r = p.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, region: getComputedStyle(p).getPropertyValue('-webkit-app-region') };
    })()`);
    assert.ok(scrolledPre.top < 24 && scrolledPre.bottom > 24, 'code-pre must overlap y=24');
    assert.equal(scrolledPre.region, 'none', 'scrolled CodeBlock pre[tabindex] must not carry no-drag');
    await expectHit(win, 550, 24, HTCAPTION, 'scrolled CodeBlock pre[tabindex] behind header still drags');

    // 3. Scroll sidebar session list so a session button overlaps y=0..48 behind .logoRow.
    const scrolledSide = await view.webContents.executeJavaScript(`(() => {
      const s = document.getElementById('sidebar-scroll');
      const row = document.getElementById('sidebar-row-1');
      s.scrollTop += Math.max(0, row.getBoundingClientRect().top - 10);
      const r = row.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, region: getComputedStyle(row).getPropertyValue('-webkit-app-region') };
    })()`);
    assert.ok(scrolledSide.top < 24 && scrolledSide.bottom > 24, 'sidebar-row-1 must overlap y=24');
    assert.equal(scrolledSide.region, 'none', 'scrolled sidebar row button must not carry no-drag');
    await expectHit(win, 140, 24, HTCAPTION, 'scrolled sidebar session button behind logoRow still drags');

    // 4. dsh-project topbar (`data-window-drag-controls`): pill stays clickable, blank still drags.
    const pjPill = await view.webContents.executeJavaScript(`(() => {
      document.getElementById('conv-root').style.display = 'none';
      const bar = document.getElementById('pj-topbar');
      bar.style.display = 'flex';
      const r = document.getElementById('pj-pill').getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
    await expectHit(win, pjPill.x, pjPill.y, HTCLIENT, 'dsh-project topbar pill stays clickable');
    await expectHit(win, 550, 24, HTCAPTION, 'dsh-project topbar blank drags');
    await view.webContents.executeJavaScript(`(() => {
      document.getElementById('pj-topbar').style.display = 'none';
      document.getElementById('conv-root').style.display = '';
    })()`);

    // 5. Body portal overlay punches no-drag while open and restores drag once closed.
    await view.webContents.executeJavaScript(`document.getElementById('portal-dialog').style.display = 'block'`);
    await expectHit(win, 550, 24, HTCLIENT, 'body portal overlay over caption band receives clicks');
    await view.webContents.executeJavaScript(`document.getElementById('portal-dialog').style.display = 'none'`);
    await expectHit(win, 550, 24, HTCAPTION, 'caption band drags again after portal overlay closes');

    // 6. Negative control: prove this Win32 probe actually catches an unscoped no-drag regression.
    await view.webContents.executeJavaScript(`(() => {
      const style = document.createElement('style');
      style.id = 'regression-probe';
      style.textContent = 'pre[tabindex] { -webkit-app-region: no-drag; }';
      document.head.appendChild(style);
    })()`);
    await expectHit(win, 550, 24, HTCLIENT, 'negative control: unscoped pre[tabindex] no-drag breaks caption drag');
    await view.webContents.executeJavaScript(`document.getElementById('regression-probe')?.remove()`);
    await expectHit(win, 550, 24, HTCAPTION, 'removing unscoped rule restores caption drag');

    console.log('ALL caption drag Win32 WM_NCHITTEST checks passed');
  } finally {
    if (!win.isDestroyed()) win.destroy();
    app.exit(0);
  }
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
