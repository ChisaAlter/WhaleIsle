'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const releaseSource = require('./release-source');
const runtimeInstall = require('./runtime-install');
const installDetect = require('./install-detect');
const update = require('../main/update');

// Release summaries read the host platform; each asset fixture pins its target
// and restores the real host before the next test.
function useReleasePlatform(t, platform, arch = process.arch) {
  const previousPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
  const previousArch = Object.getOwnPropertyDescriptor(process, 'arch');
  Object.defineProperty(process, 'platform', { ...previousPlatform, value: platform });
  Object.defineProperty(process, 'arch', { ...previousArch, value: arch });
  t.after(() => {
    Object.defineProperty(process, 'platform', previousPlatform);
    Object.defineProperty(process, 'arch', previousArch);
  });
}

// --- release-source routes --------------------------------------------------

test('normalizeRoute accepts known ids only', () => {
  assert.equal(releaseSource.normalizeRoute('github'), 'github');
  assert.equal(releaseSource.normalizeRoute('CNB'), 'cnb');
  assert.equal(releaseSource.normalizeRoute('Gitee'), 'cnb');
  assert.equal(releaseSource.normalizeRoute(''), '');
  assert.equal(releaseSource.normalizeRoute('gitlab'), '');
  assert.equal(releaseSource.normalizeRoute(undefined), '');
});

test('an unpicked route defaults to CNB on mainland-China systems only', () => {
  assert.equal(releaseSource.defaultRoute({ locale: 'zh-CN', timeZone: 'America/New_York' }), 'cnb');
  assert.equal(releaseSource.defaultRoute({ locale: 'zh-Hans-CN', timeZone: '' }), 'cnb');
  assert.equal(releaseSource.defaultRoute({ locale: 'en-US', timeZone: 'Asia/Shanghai' }), 'cnb');
  assert.equal(releaseSource.defaultRoute({ locale: 'zh-TW', timeZone: 'Asia/Taipei' }), 'github');
  assert.equal(releaseSource.defaultRoute({ locale: 'en-US', timeZone: 'Europe/Berlin' }), 'github');
  // Outside a ready Electron app (tests, source tools) nothing is inferred.
  assert.equal(releaseSource.defaultRoute(), 'github');
  assert.equal(runtimeInstall.configuredRoute({ loadConfig: () => ({ downloadRoute: '' }) }), 'github');
});

function lingeringDesktop(t, { exitsOn }) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-stop-desktop-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  let running = true;
  const kills = [];
  const execFileSync = (bin, args) => {
    if (bin === 'tasklist') return running ? '"Wisle.exe","4242"' : 'INFO: No tasks';
    if (bin === 'taskkill') {
      // Every known product image is closed; follow the current one.
      if (args.at(-1) === 'Wisle.exe') kills.push(args.join(' '));
      if (args.includes(exitsOn)) running = false;
      return '';
    }
    throw new Error(`unexpected ${bin}`);
  };
  const deps = { platform: 'win32', target: { productName: 'Wisle' }, stateDir, execFileSync,
    stopGraceMs: 20, forceWaitMs: 20, exitWaitMs: 20 };
  return { deps, kills };
}

test('stopping a desktop that ignores the graceful close ends its process tree', async (t) => {
  const { deps, kills } = lingeringDesktop(t, { exitsOn: '/F' });
  assert.deepEqual(await runtimeInstall.stopExternalDesktop(deps), { ok: true, stopped: true });
  assert.deepEqual(kills, ['/IM Wisle.exe', '/F /T /IM Wisle.exe']);
});

test('installing over a desktop that will not exit is not refused', async (t) => {
  const { deps, kills } = lingeringDesktop(t, { exitsOn: '/F' });
  const result = await runtimeInstall.ensureExternalDesktopExited(deps);
  assert.equal(result.ok, true);
  assert.equal(kills.at(-1), '/F /T /IM Wisle.exe');
});

test('a desktop that closes gracefully is never force-killed', async (t) => {
  const { deps, kills } = lingeringDesktop(t, { exitsOn: '/IM' });
  assert.deepEqual(await runtimeInstall.stopExternalDesktop(deps), { ok: true, stopped: true });
  assert.deepEqual(kills, ['/IM Wisle.exe']);
});

test('listRoutes exposes GitHub and the enabled CNB mirror', () => {
  const routes = releaseSource.listRoutes();
  const github = routes.find((row) => row.id === 'github');
  const cnb = routes.find((row) => row.id === 'cnb');
  assert.equal(github.verified, true);
  assert.equal(cnb.verified, true);
  assert.match(cnb.page, /cnb\.cool/);
});

test('latestFor(github) normalizes a release snapshot against installedVersion', async (t) => {
  useReleasePlatform(t, 'win32');
  const previousFetch = global.fetch;
  global.fetch = async (url) => {
    assert.match(String(url), /api\.github\.com/);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'v9.9.9',
        html_url: 'https://github.com/x/releases/v9.9.9',
        body: 'notes',
        assets: [
          { name: 'Deepseek-Harness-Desktop-Setup-9.9.9.exe', browser_download_url: 'https://github.com/dl/setup.exe' },
          { name: 'SHA512SUMS.txt', browser_download_url: 'https://github.com/dl/sums.txt' },
        ],
      }),
    };
  };
  try {
    const check = await releaseSource.latestFor('github', { installedVersion: '1.0.0' });
    assert.equal(check.status, 'available');
    assert.equal(check.latest, '9.9.9');
    assert.equal(check.assetUrl, 'https://github.com/dl/setup.exe');
    assert.equal(check.checksumUrl, 'https://github.com/dl/sums.txt');
    assert.equal(check.route, 'github');
    const current = await releaseSource.latestFor('github', { installedVersion: '9.9.9' });
    assert.equal(current.status, 'current');
  } finally {
    global.fetch = previousFetch;
  }
});

test('latestFor(cnb) only touches cnb hosts and uses anonymous public JSON metadata', async (t) => {
  useReleasePlatform(t, 'win32');
  const previousFetch = global.fetch;
  const seen = [];
  global.fetch = async (url, options) => {
    assert.equal(options.headers.Accept, 'application/vnd.cnb.api+json');
    assert.equal(options.headers.Authorization, undefined);
    const target = String(url);
    seen.push(target);
    assert.match(target, /cnb\.cool/, 'cnb route must not query github');
    assert.equal(new URL(target).searchParams.get('page_size'), '100');
    // The mirror route reads the list to skip incomplete staging releases and
    // skips draft/prerelease rows — the mock serves a newer prerelease first
    // plus the expected stable row to pin that behavior.
    return {
      ok: true,
      status: 200,
      json: async () => ([
        { tag_name: 'v9.9.9-beta', prerelease: true, assets: [] },
        { tag_name: 'v1.0.0', prerelease: false, assets: [] },
        {
          tag_name: 'v2.0.0',
          name: 'v2.0.0',
          body: '',
          assets: [
            { name: 'Deepseek-Harness-Desktop-Setup-2.0.0.exe', browser_download_url: 'https://cnb.cool/ayase/x/releases/download/v2.0.0/setup.exe' },
          ],
        },
      ]),
    };
  };
  try {
    const check = await releaseSource.latestFor('cnb', { installedVersion: '1.0.0' });
    assert.equal(check.status, 'available');
    assert.equal(check.route, 'cnb');
    assert.equal(check.assetUrl, 'https://cnb.cool/ayase/x/releases/download/v2.0.0/setup.exe');
    assert.ok(seen.every((url) => url.includes('cnb.cool')));
  } finally {
    global.fetch = previousFetch;
  }
});

test('CNB version list and direct tag lookup hide incomplete prerelease mirrors', async (t) => {
  const previousFetch = global.fetch;
  t.after(() => { global.fetch = previousFetch; });
  global.fetch = async (url) => ({ ok: true, status: 200, json: async () => {
    if (String(url).includes('/tags/')) return { tag_name: 'v2.0.0', prerelease: true, assets: [] };
    assert.equal(new URL(url).searchParams.get('page_size'), '100');
    return [{ tag_name: 'v2.0.0', prerelease: true, assets: [] }, { tag_name: 'v1.0.0', prerelease: false, assets: [] }];
  } });
  assert.equal((await releaseSource.listFor('cnb')).releases.length, 1);
  assert.equal(await releaseSource.releaseFor('cnb', 'v2.0.0'), null);
});

test('CNB latestFor and listFor paginate beyond 30 non-desktop releases to find v0.3.16 on page 2', async (t) => {
  useReleasePlatform(t, 'win32');
  const previousFetch = global.fetch;
  t.after(() => { global.fetch = previousFetch; });
  const page1 = Array.from({ length: 30 }, (_, index) => ({
    tag_name: index % 2 === 0 ? `magpie-v0.1.${4700 + index}` : `android-v0.3.${10 + index}`,
    draft: false,
    prerelease: false,
    assets: [
      { name: 'Whale-Isle-Setup-9.9.9.exe', browser_download_url: 'https://cnb.cool/ayase/x/releases/download/bad/setup.exe', size: 99 },
    ],
  }));
  const page2 = [
    { tag_name: 'magpie-v0.1.4699', draft: false, prerelease: false, assets: [] },
    {
      tag_name: 'v0.3.16',
      name: 'v0.3.16',
      draft: false,
      prerelease: false,
      assets: [
        { name: 'Deepseek-Harness-Desktop-Setup-0.3.16.exe', browser_download_url: 'https://cnb.cool/ayase/x/releases/download/v0.3.16/setup.exe', size: 456 },
      ],
    },
  ];
  const pagesRequested = [];
  global.fetch = async (url) => {
    const parsed = new URL(String(url));
    assert.equal(parsed.searchParams.get('page_size'), '100');
    const page = parsed.searchParams.get('page') || '1';
    pagesRequested.push(page);
    return {
      ok: true,
      status: 200,
      json: async () => (page === '1' ? page1 : page === '2' ? page2 : []),
    };
  };
  const latest = await releaseSource.latestFor('cnb', { installedVersion: '0.3.15' });
  assert.equal(latest.status, 'available');
  assert.equal(latest.latest, '0.3.16');
  assert.equal(latest.tag, 'v0.3.16');
  assert.deepEqual(pagesRequested, ['1', '2']);

  pagesRequested.length = 0;
  const list = await releaseSource.listFor('cnb', { installedVersion: '0.3.15' });
  assert.equal(list.status, 'ok');
  assert.deepEqual(list.releases.map((row) => row.tag), ['v0.3.16']);
  assert.deepEqual(pagesRequested, ['1', '2']);
});

test('listFor rows attach delta info only for the installed→to pair', async (t) => {
  useReleasePlatform(t, 'win32');
  const previousFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ([
      {
        tag_name: 'v2.0.0',
        name: 'v2.0.0',
        published_at: '2026-09-19T06:00:27Z',
        assets: [
          { name: 'Deepseek-Harness-Desktop-Setup-2.0.0.exe', browser_download_url: 'https://github.com/dl/setup.exe', size: 100 },
          { name: 'Whale-Isle-delta-1.0.0-2.0.0.zip', browser_download_url: 'https://github.com/dl/delta.zip', size: 12 },
          { name: 'Whale-Isle-delta-9.9.9-2.0.0.zip', browser_download_url: 'https://github.com/dl/other.zip', size: 34 },
        ],
      },
      {
        tag_name: 'v1.5.0',
        name: 'v1.5.0',
        assets: [
          { name: 'Deepseek-Harness-Desktop-Setup-1.5.0.exe', browser_download_url: 'https://github.com/dl/setup-1.5.exe' },
        ],
      },
    ]),
  });
  try {
    const list = await releaseSource.listFor('github', { installedVersion: '1.0.0' });
    assert.equal(list.status, 'ok');
    assert.equal(list.releases.length, 2);
    assert.deepEqual(list.releases[0].delta, {
      name: 'Whale-Isle-delta-1.0.0-2.0.0.zip',
      from: '1.0.0',
      to: '2.0.0',
      size: 12,
    });
    assert.equal(list.releases[1].delta, null);
    // Row meta fields feeding the prototype's "date · full-package size" line.
    assert.equal(list.releases[0].publishedAt, '2026-09-19T06:00:27Z');
    assert.equal(list.releases[0].assetSize, 100);
  } finally {
    global.fetch = previousFetch;
  }
});

test('macOS release routes select the matching DMG from mixed-platform assets', async (t) => {
  useReleasePlatform(t, 'darwin', 'arm64');
  const previousFetch = global.fetch;
  t.after(() => { global.fetch = previousFetch; });
  const assets = ['Setup.exe', 'Whale-Isle-mac-x64.dmg', 'Whale-Isle-mac-arm64.dmg']
    .map((name) => ({ name, download_url: `https://example.test/${name}`, size: name.endsWith('arm64.dmg') ? 200 : 100 }));
  const release = { tag_name: 'v2.0.0', assets };
  global.fetch = async (url) => ({
    ok: true,
    status: 200,
    json: async () => String(url).includes('/latest') ? release : [release],
  });
  const latest = await releaseSource.latestFor('github', { installedVersion: '1.0.0' });
  assert.equal(latest.status, 'available');
  assert.equal(latest.assetName, 'Whale-Isle-mac-arm64.dmg');
  assert.equal(latest.assetUrl, 'https://example.test/Whale-Isle-mac-arm64.dmg');
  const list = await releaseSource.listFor('cnb', { installedVersion: '1.0.0' });
  assert.equal(list.releases[0].assetName, latest.assetName);
  assert.equal(list.releases[0].assetUrl, latest.assetUrl);
  assert.equal(list.releases[0].assetSize, 200);
});

test('releaseFor returns null on 404 and an error shape on failure', async () => {
  const previousFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  try {
    assert.equal(await releaseSource.releaseFor('github', 'v0.0.0'), null);
  } finally {
    global.fetch = previousFetch;
  }
  global.fetch = async () => { throw new Error('offline'); };
  try {
    const check = await releaseSource.latestFor('github', {});
    assert.equal(check.status, 'error');
    assert.match(check.message, /offline/);
  } finally {
    global.fetch = previousFetch;
  }
});

test('current-release lookups propagate the caller cancellation to both supported routes', async (t) => {
  const previousFetch = global.fetch;
  t.after(() => { global.fetch = previousFetch; });
  for (const route of ['github', 'cnb']) {
    const controller = new AbortController();
    let observed;
    global.fetch = (_url, { signal }) => new Promise((_resolve, reject) => {
      observed = signal;
      signal.addEventListener('abort', () => reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })), { once: true });
    });
    const pending = releaseSource.releaseFor(route, 'v1.0.0', { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending);
    assert.equal(observed.aborted, true);
  }
});

// --- install-detect target ---------------------------------------------------

test('getInstalledAppInfo with an explicit target never claims the running process', () => {
  const calls = [];
  const info = installDetect.getInstalledAppInfo({
    isPackaged: true,
    platform: 'win32',
    target: { appId: 'com.example.launcher', productName: 'DSHD-Launcher' },
    existsSync: () => false,
    execFileSync: (...args) => {
      calls.push(args);
      throw new Error('missing');
    },
  });
  assert.equal(info.registeredInstall, false);
  // The target's version/path come only from the registry — a missing record
  // means unknown, not the running launcher's own version/dir.
  assert.equal(info.version, '');
  assert.equal(info.installPath, '');
  // Registry probes must key off the target appId, not the desktop identity.
  assert.ok(calls.some((args) => String(args[1]?.join(' ')).includes('com.example.launcher')));
});

test('probeDesktopProcess matches the target image name', () => {
  const seen = [];
  const found = installDetect.probeDesktopProcess({
    platform: 'win32',
    target: { appId: 'x', productName: 'MyApp' },
    execFileSync: (bin, args) => {
      seen.push([bin, ...args].join(' '));
      return '"MyApp.exe","1234","Console","1","100 K"';
    },
  });
  assert.equal(found, true);
  assert.ok(seen[0].includes('MyApp.exe'));
});

// --- runtime-install orchestration -------------------------------------------

function fakeUpdate({ installFromAsset }) {
  return { installFromAsset };
}

function fakeSource({ latest, byTag } = {}) {
  return {
    ROUTES: releaseSource.ROUTES,
    normalizeRoute: releaseSource.normalizeRoute,
    latestFor: async () => latest ?? {
      status: 'available',
      latest: '2.0.0',
      tag: 'v2.0.0',
      assetUrl: 'https://example.test/setup.exe',
      assetName: 'Setup.exe',
      checksumUrl: 'https://example.test/sums.txt',
    },
    releaseFor: async () => byTag ?? null,
    listFor: async () => ({ status: 'ok', releases: [] }),
  };
}

function installerChild() {
  const child = new EventEmitter();
  child.unref = () => {};
  return child;
}

async function promptly(pending, message) {
  let timer;
  try {
    return await Promise.race([
      pending,
      new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error(message)), 1000); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

for (const route of ['github', 'cnb']) {
  for (const lookup of ['tag', 'latest']) {
    for (const completion of ['abort rejection', 'late metadata']) {
      test(`cancelRuntimeInstall releases a stalled ${route} ${lookup} lookup after ${completion}`, async (t) => {
        useReleasePlatform(t, 'win32', 'x64');
        const previousFetch = global.fetch;
        const requests = [];
        const installs = [];
        let stops = 0;
        let stalled = true;
        let enterLookup;
        let finishLookup;
        const entered = new Promise((resolve) => { enterLookup = resolve; });
        const release = {
          tag_name: 'v2.0.0',
          assets: [{
            name: 'Whale-Isle-Setup-2.0.0.exe',
            browser_download_url: `https://${route === 'cnb' ? 'cnb.cool' : 'github.com'}/releases/setup.exe`,
          }],
        };
        const response = { ok: true, status: 200, json: async () => route === 'cnb' && lookup === 'latest' ? [release] : release };
        global.fetch = (url, { signal }) => {
          requests.push({ url: String(url), signal });
          if (!stalled) return Promise.resolve(response);
          return new Promise((resolve, reject) => {
            finishLookup = () => resolve(response);
            signal.addEventListener('abort', () => {
              // A successful response can race the abort. The runtime must
              // inspect its own signal even when metadata still resolves.
              if (completion === 'late metadata') resolve(response);
              else reject(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
            }, { once: true });
            enterLookup();
          });
        };
        const deps = {
          isLauncherPackage: () => true,
          isPackaged: true,
          releaseSource,
          installedInfo: () => ({ registeredInstall: false, version: '' }),
          ensureDesktopExited: async () => { stops += 1; return { ok: true }; },
          update: fakeUpdate({
            installFromAsset: async (info, _progress, options) => {
              installs.push(info);
              await options.beforeInstall();
              return { ...info, launched: false, declined: true };
            },
          }),
        };
        const options = { route, ...(lookup === 'tag' ? { tag: 'v2.0.0' } : {}) };
        let pending;
        try {
          pending = runtimeInstall.installRuntime(options, null, deps);
          await promptly(entered, 'release resolution did not start');
          assert.equal(requests.length, 1);
          assert.equal(new URL(requests[0].url).hostname, route === 'cnb' ? 'cnb.cool' : 'api.github.com');
          assert.equal(requests[0].signal.aborted, false);
          assert.deepEqual(runtimeInstall.cancelRuntimeInstall(), { ok: true });
          const result = await promptly(pending, 'cancel must settle without waiting for the metadata timeout');
          assert.equal(requests[0].signal.aborted, true, 'cancel must reach the real metadata request');
          assert.equal(result.ok, false);
          assert.equal(result.status, 'cancelled');
          assert.equal(result.cancelled, true);
          assert.equal(installs.length, 0, 'cancelled resolution must not download or launch an installer');
          assert.equal(stops, 0, 'cancelled resolution must not stop the desktop');
          assert.deepEqual(runtimeInstall.cancelRuntimeInstall(), { ok: false }, 'the cancelled operation must release its controller');

          stalled = false;
          const retry = await promptly(runtimeInstall.installRuntime(options, null, deps), 'a new install must be admitted after cancellation');
          assert.equal(retry.declined, true);
          assert.equal(installs.length, 1);
          assert.equal(stops, 1);
          assert.equal(requests.length, 2);
        } finally {
          runtimeInstall.cancelRuntimeInstall();
          finishLookup?.();
          if (pending) await pending.catch(() => { /* The test awaits the original promise; this observer prevents an early unhandled rejection. */ });
          global.fetch = previousFetch;
        }
      });
    }
  }
}

test('installRuntime preserves the main-confirmed CNB snapshot after the configured route changes', async () => {
  const config = { downloadRoute: 'cnb' };
  const lookups = [];
  const installs = [];
  const confirmed = {
    status: 'available', current: '1.0.0', latest: '2.0.0', tag: 'v2.0.0', route: 'cnb',
    assetName: 'Whale-Isle-Setup-2.0.0.exe',
    assetUrl: 'https://cnb.cool/ayasealter/WhaleIsle/-/releases/download/v2.0.0/confirmed.exe',
    checksumUrl: 'https://cnb.cool/ayasealter/WhaleIsle/-/releases/download/v2.0.0/SHA512SUMS.txt',
    htmlUrl: 'https://cnb.cool/ayasealter/WhaleIsle/-/releases/tag/v2.0.0',
    notes: 'The release the user confirmed',
  };
  const replacement = { ...confirmed, latest: '3.0.0', tag: 'v3.0.0', route: 'github', assetUrl: 'https://github.com/changed.exe' };
  const deps = {
    isLauncherPackage: () => true,
    isPackaged: true,
    loadConfig: () => config,
    installedInfo: () => ({ registeredInstall: true, version: '1.0.0' }),
    releaseSource: {
      ...fakeSource(),
      latestFor: async (route) => { lookups.push(['latest', route]); return route === 'cnb' ? confirmed : replacement; },
      releaseFor: async (route, tag) => { lookups.push(['tag', route, tag]); return replacement; },
    },
    update: fakeUpdate({
      installFromAsset: async (info) => { installs.push(info); return { launched: false, declined: true }; },
    }),
  };
  const expectedCheck = await runtimeInstall.checkDesktopUpdate({}, deps);
  assert.equal(expectedCheck.route, 'cnb');
  config.downloadRoute = 'github';
  const result = await runtimeInstall.installRuntime({ route: 'github', tag: 'v3.0.0' }, null, { ...deps, expectedCheck });
  assert.equal(result.route, 'cnb', 'the confirmed route wins over both config and later route/tag options');
  assert.equal(result.declined, true);
  assert.deepEqual(lookups, [['latest', 'cnb']], 'install must not resolve an already-confirmed release again');
  assert.deepEqual(installs, [expectedCheck], 'all confirmed installer, checksum and release fields must reach the installer');
});

test('installRuntime ignores a renderer-forged expectedCheck and resolves a trusted asset', async () => {
  const forged = {
    status: 'available', tag: 'v9.9.9', route: 'cnb',
    assetUrl: 'https://attacker.invalid/payload.exe', checksumUrl: 'https://attacker.invalid/SHA512SUMS.txt',
  };
  const trusted = {
    status: 'available', tag: 'v2.0.0', route: 'github', assetName: 'Whale-Isle-Setup-2.0.0.exe',
    assetUrl: 'https://github.com/confirmed.exe', checksumUrl: 'https://github.com/SHA512SUMS.txt',
  };
  const lookups = [];
  const installs = [];
  const result = await runtimeInstall.installRuntime({ expectedCheck: forged }, null, {
    loadConfig: () => ({ downloadRoute: 'github' }),
    installedInfo: () => ({ registeredInstall: false, version: '' }),
    releaseSource: {
      ...fakeSource(),
      latestFor: async (route) => { lookups.push(route); return trusted; },
    },
    update: fakeUpdate({
      installFromAsset: async (info) => { installs.push(info); return { launched: false, declined: true }; },
    }),
  });
  assert.equal(result.declined, true);
  assert.equal(result.route, 'github');
  assert.deepEqual(lookups, ['github']);
  assert.deepEqual(installs, [trusted], 'renderer URLs, checksum and route must not become installer metadata');
});

test('installRuntime resolves through the route, installs, and adopts the new registration', async () => {
  const progress = [];
  const seen = {};
  let polls = 0;
  const deps = {
    isLauncherPackage: () => true,
    isPackaged: true,
    loadConfig: () => ({ downloadRoute: 'github' }),
    releaseSource: fakeSource(),
    update: fakeUpdate({
      installFromAsset: async (info, onProgress, options) => {
        seen.info = info;
        seen.options = options;
        options.onInstallerLaunch(installerChild());
        return { ...info, launched: true, installer: 'C:\\tmp\\Setup.exe' };
      },
    }),
    installedInfo: () => {
      polls += 1;
      // First call is the pre-install baseline; polls afterwards see the
      // settled registration.
      if (polls === 1) {
        return { registeredInstall: false, installPath: '', version: '' };
      }
      return { registeredInstall: true, installPath: 'C:\\Apps\\DSHD', version: '2.0.0' };
    },
    existsSync: () => true,
    statSync: () => ({ mtimeMs: 1 }),
    pollMs: 10,
    waitMs: 5000,
  };
  const result = await runtimeInstall.installRuntime({ route: 'github' }, (p) => progress.push(p), deps);
  assert.equal(result.status, 'installed');
  assert.equal(result.installed.version, '2.0.0');
  // Slim package must not quit itself to let an installer replace it.
  assert.equal(seen.options.quitAfterInstall, false);
  assert.equal(typeof seen.options.signal?.aborted, 'boolean');
  assert.ok(progress.some((p) => p.phase === 'resolve'));
});

test('installRuntime maps a mid-download abort to a cancelled result', async () => {
  const deps = {
    isLauncherPackage: () => true,
    isPackaged: true,
    releaseSource: fakeSource(),
    update: fakeUpdate({
      installFromAsset: async (_info, _onProgress, options) => {
        const error = update.cancelledError();
        options.signal.dispatchEvent(new Event('abort'));
        throw error;
      },
    }),
    installedInfo: () => ({ registeredInstall: false }),
  };
  const result = await runtimeInstall.installRuntime({}, null, deps);
  assert.equal(result.cancelled, true);
  assert.equal(result.status, 'cancelled');
});

test('installRuntime passes through a declined unverified install', async () => {
  const deps = {
    isLauncherPackage: () => true,
    isPackaged: true,
    releaseSource: fakeSource(),
    update: fakeUpdate({
      installFromAsset: async (info) => ({ ...info, launched: false, declined: true, unverified: true }),
    }),
    installedInfo: () => ({ registeredInstall: false }),
  };
  const result = await runtimeInstall.installRuntime({}, null, deps);
  assert.equal(result.ok, false);
  assert.equal(result.declined, true);
});

test('installRuntime refuses a second concurrent install', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const deps = {
    isLauncherPackage: () => true,
    isPackaged: true,
    releaseSource: fakeSource(),
    update: fakeUpdate({
      installFromAsset: async () => {
        await gate;
        return { launched: true, installer: 'x' };
      },
    }),
    installedInfo: () => ({ registeredInstall: false }),
    pollMs: 10,
    waitMs: 60,
  };
  const first = runtimeInstall.installRuntime({}, null, deps);
  const second = await runtimeInstall.installRuntime({}, null, deps);
  assert.equal(second.error, 'install-in-progress');
  release();
  const firstResult = await first;
  assert.equal(firstResult.status, 'waiting');
});

test('installRuntime reports waiting when the registration never settles', async () => {
  const deps = {
    isLauncherPackage: () => true,
    isPackaged: true,
    releaseSource: fakeSource(),
    update: fakeUpdate({
      installFromAsset: async (info, _onProgress, options) => {
        options.onInstallerLaunch(installerChild());
        return { ...info, launched: true, installer: 'x' };
      },
    }),
    installedInfo: () => ({ registeredInstall: false }),
    existsSync: () => false,
    pollMs: 10,
    waitMs: 60,
  };
  const result = await runtimeInstall.installRuntime({}, null, deps);
  assert.equal(result.status, 'waiting');
});

// --- checkDesktopUpdate --------------------------------------------------------

test('checkDesktopUpdate clamps available→none when no runtime is installed', async () => {
  const deps = {
    loadConfig: () => ({ downloadRoute: 'github' }),
    releaseSource: fakeSource(),
    installedInfo: () => ({ registeredInstall: false, version: '' }),
  };
  const missing = await runtimeInstall.checkDesktopUpdate({}, deps);
  assert.equal(missing.status, 'none');
  assert.equal(missing.latest, '2.0.0');

  const installedDeps = {
    ...deps,
    installedInfo: () => ({ registeredInstall: true, version: '1.0.0', installPath: 'C:\\Apps\\DSHD' }),
  };
  const present = await runtimeInstall.checkDesktopUpdate({}, installedDeps);
  assert.equal(present.status, 'available');
});

// --- downloadFile abort -------------------------------------------------------

test('downloadFile aborts an in-flight request on signal and removes the partial', async () => {
  const previousGet = https.get;
  let destroyed = false;
  const controller = new AbortController();
  https.get = (_target, _options, _onResponse) => {
    const request = new EventEmitter();
    request.destroy = () => { destroyed = true; };
    // Abort once the request is actually in flight (proxy resolution is async).
    queueMicrotask(() => controller.abort());
    return request;
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rt-dl-'));
  const dest = path.join(dir, 'setup.exe');
  try {
    const pending = update.downloadFile('https://example.test/setup.exe', dest, null, { signal: controller.signal });
    await assert.rejects(pending, (error) => error.name === 'AbortError');
    assert.equal(destroyed, true);
    assert.equal(fs.existsSync(dest), false);
  } finally {
    https.get = previousGet;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('same-version install with an advanced stamp but a FAILED installer does not report success', async () => {
  // Regression for R4: an already-registered same-version request whose exe
  // stamp advanced while the installer child reported a spawn error must
  // NOT settle as installed — a timestamp only proves a file changed, not
  // that the installation completed.
  let polls = 0;
  const deps = {
    isLauncherPackage: () => true,
    isPackaged: true,
    loadConfig: () => ({ downloadRoute: 'github' }),
    releaseSource: fakeSource({
      latest: { status: 'available', latest: '2.0.0', tag: 'v2.0.0', assetUrl: 'https://example.test/setup.exe', assetName: 'Setup.exe' },
    }),
    update: fakeUpdate({
      installFromAsset: async (info, onProgress, options) => {
        const child = installerChild();
        options.onInstallerLaunch(child);
        // Installer fails immediately (spawn error / nonzero exit).
        setImmediate(() => child.emit('error', new Error('spawn-fail')));
        return { ...info, launched: true };
      },
    }),
    installedInfo: () => {
      polls += 1;
      if (polls === 1) {
        // Baseline: version already installed and registered.
        return { registeredInstall: true, installPath: 'C:\\Apps\\DSHD', version: '2.0.0' };
      }
      // Same version, but the exe stamp advanced (file was touched).
      return { registeredInstall: true, installPath: 'C:\\Apps\\DSHD', version: '2.0.0' };
    },
    existsSync: () => true,
    statSync: () => ({ mtimeMs: polls === 1 ? 1 : 9999 }),
    pollMs: 5,
    waitMs: 60,
  };
  const result = await runtimeInstall.installRuntime({ route: 'github' }, null, deps);
  assert.notEqual(result.status, 'installed', 'a failed installer must not be promoted by a touched timestamp');
  assert.equal(result.ok, false);
  assert.equal(result.status, 'error');
  assert.match(result.message, /spawn-fail/);
});

test('same-version repair exits promptly as unconfirmed, never installed', async () => {
  const result = await runtimeInstall.waitForInstall(null,
    { registeredInstall: true, version: '2.0.0' }, null, null, {
      waitMs: 80, pollMs: 5,
      installedInfo: () => ({ registeredInstall: true, installPath: 'C:\\Apps\\DSHD', version: '2.0.0' }),
      existsSync: () => true,
    }, '2.0.0', { fired: true, code: 0, failed: false });
  assert.equal(result, 'unconfirmed');
});

test('installer failure wins over even a newly observed target registration', async () => {
  const result = await runtimeInstall.waitForInstall(null,
    { registeredInstall: false, version: '' }, null, null, {
      waitMs: 80, pollMs: 5,
      installedInfo: () => ({ registeredInstall: true, installPath: 'C:\\Apps\\DSHD', version: '2.0.0' }),
      existsSync: () => true,
    }, '2.0.0', { fired: true, code: 2, failed: true });
  assert.equal(result, 'installer-failed');
});

test('an empty/unbound target version is refused before installFromAsset runs', async () => {
  // Regression for R4: when the release info carries no usable version/tag,
  // the target cannot be bound — installation must never be attempted.
  let installCalls = 0;
  const deps = {
    isLauncherPackage: () => true,
    isPackaged: true,
    loadConfig: () => ({ downloadRoute: 'github' }),
    releaseSource: fakeSource({
      // Deliberately no tag and no version-bearing field that normalizes.
      latest: { status: 'available', latest: '', tag: '', assetUrl: 'https://example.test/setup.exe', assetName: 'Setup.exe' },
    }),
    update: fakeUpdate({
      installFromAsset: async () => {
        installCalls += 1;
        return { launched: true };
      },
    }),
    installedInfo: () => ({ registeredInstall: false, installPath: '', version: '' }),
    existsSync: () => true,
    statSync: () => ({ mtimeMs: 1 }),
    pollMs: 5,
    waitMs: 50,
  };
  const result = await runtimeInstall.installRuntime({ route: 'github' }, null, deps);
  assert.equal(installCalls, 0, 'an unbound target must never reach the installer');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'unbound-target-version');
});

test('downloadFile rejects upfront when the signal is already aborted', async () => {
  const controller = new AbortController();
  controller.abort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rt-dl0-'));
  const dest = path.join(dir, 'setup.exe');
  try {
    await assert.rejects(
      () => update.downloadFile('https://example.test/setup.exe', dest, null, { signal: controller.signal }),
      (error) => error.name === 'AbortError',
    );
    assert.equal(fs.existsSync(dest), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// --- startExternalDesktop alive grace ----------------------------------------

const DESKTOP = { appId: 'ai.deepseek.harness', productName: 'DSHD-Runtime' };

function startDeps({ probes, spawnImpl } = {}) {
  const calls = { probes: 0 };
  return {
    deps: {
      isLauncherPackage: () => true,
      target: DESKTOP,
      platform: 'win32',
      installedInfo: () => ({
        registeredInstall: true,
        installPath: 'C:\\Apps\\DSHD',
        version: '2.0.0',
      }),
      existsSync: () => true,
      spawn: spawnImpl || (() => installerChild()),
      execFileSync: () => {
        calls.probes += 1;
        const sequence = probes || [];
        const alive = sequence.length ? sequence[Math.min(calls.probes - 1, sequence.length - 1)] : true;
        return alive ? '"DSHD-Runtime.exe","100","Console","1","50 K"' : 'INFO: No tasks';
      },
      aliveMs: 400,
      pollMs: 10,
    },
    calls,
  };
}

test('startExternalDesktop reports ok only when the runtime is still alive after grace', async () => {
  const { deps } = startDeps({ probes: [true] });
  const result = await runtimeInstall.startExternalDesktop([], deps);
  assert.equal(result.ok, true);
  assert.equal(result.external, true);
});

test('startExternalDesktop fails fast when the runtime exits inside the grace window', async () => {
  const { deps } = startDeps({ probes: [true, false] });
  const result = await runtimeInstall.startExternalDesktop([], deps);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'runtime-exited');
});

test('startExternalDesktop fails when the runtime never enters the process table', async () => {
  const { deps } = startDeps({ probes: [false] });
  const result = await runtimeInstall.startExternalDesktop([], deps);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'runtime-never-started');
});

test('startExternalDesktop fails when nothing is installed, without spawning', async () => {
  let spawned = false;
  const { deps } = startDeps({});
  deps.installedInfo = () => ({ registeredInstall: false, installPath: '' });
  deps.spawn = () => { spawned = true; return installerChild(); };
  const result = await runtimeInstall.startExternalDesktop([], deps);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'runtime-not-installed');
  assert.equal(spawned, false);
});

test('startExternalDesktop reports a rejected spawn instead of throwing', async () => {
  const { deps } = startDeps({
    spawnImpl: () => {
      const child = installerChild();
      setImmediate(() => child.emit('error', new Error('ENOENT')));
      return child;
    },
  });
  const result = await runtimeInstall.startExternalDesktop([], deps);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'ENOENT');
});

// --- external boot forensics log --------------------------------------------

function streamedChild() {
  const child = installerChild();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  return child;
}

test('startExternalDesktop pipes child stdio into the bounded boot log', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rt-bootlog-'));
  try {
    const seen = {};
    const { deps } = startDeps({
      probes: [true],
      spawnImpl: (exe, args, options) => {
        seen.options = options;
        const child = streamedChild();
        setImmediate(() => child.stderr.emit(
          'data',
          Buffer.from('failed to apply loader entry app (@evil/plugin)\n'),
        ));
        return child;
      },
    });
    deps.stateDir = () => dir;
    const result = await runtimeInstall.startExternalDesktop([], deps);
    assert.equal(result.ok, true);
    assert.deepEqual(seen.options.stdio, ['ignore', 'pipe', 'pipe']);
    const text = fs.readFileSync(path.join(dir, 'logs', 'last-external-boot.log'), 'utf8');
    assert.match(text, /failed to apply loader entry app \(@evil\/plugin\)/);
    assert.match(text, /spawning external runtime:/);
    assert.match(text, /launcher verdict: launched/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('startExternalDesktop writes the crash evidence and exit verdict to the boot log', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rt-crashlog-'));
  try {
    const { deps } = startDeps({
      probes: [true, false],
      spawnImpl: () => {
        const child = streamedChild();
        setImmediate(() => {
          child.stderr.emit(
            'data',
            Buffer.from("Cannot find package '@evil/plugin' imported from C:\\profiles\\web\n"),
          );
          child.emit('exit', 1, null);
        });
        return child;
      },
    });
    deps.stateDir = () => dir;
    const result = await runtimeInstall.startExternalDesktop([], deps);
    assert.equal(result.ok, false);
    assert.equal(result.error, 'runtime-exited');
    const text = fs.readFileSync(path.join(dir, 'logs', 'last-external-boot.log'), 'utf8');
    assert.match(text, /Cannot find package '@evil\/plugin'/);
    assert.match(text, /external runtime exited code 1/);
    assert.match(text, /launcher verdict: runtime-exited/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('startExternalDesktop records a spawn-failed verdict in the boot log', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-rt-spawnlog-'));
  try {
    const { deps } = startDeps({
      spawnImpl: () => {
        const child = streamedChild();
        setImmediate(() => child.emit('error', new Error('ENOENT')));
        return child;
      },
    });
    deps.stateDir = () => dir;
    const result = await runtimeInstall.startExternalDesktop([], deps);
    assert.equal(result.ok, false);
    assert.equal(result.error, 'ENOENT');
    const text = fs.readFileSync(path.join(dir, 'logs', 'last-external-boot.log'), 'utf8');
    assert.match(text, /launcher verdict: spawn failed \(ENOENT\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('task-control-client uses process.kill(pid, 0) by default and bounds callPeer timeout to 25000ms', async () => {
  const { pidAlive, callPeer } = require('./task-control-client');
  assert.equal(pidAlive(process.pid), true);
  assert.equal(pidAlive(2 ** 29), false);

  const timeouts = [];
  const origSetTimeout = global.setTimeout;
  global.setTimeout = /** @type {any} */ ((fn, ms, ...args) => {
    timeouts.push(ms);
    return origSetTimeout(fn, ms, ...args);
  });
  try {
    const res = await callPeer({ url: 'http://127.0.0.1:1', token: 'tok' }, 'stop-desktop', {}, {
      fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true }) }),
    });
    assert.deepEqual(res, { ok: true });
    assert.equal(timeouts[0], 25_000);
  } finally {
    global.setTimeout = origSetTimeout;
  }
});

test('stopExternalDesktop works with async execFile probe and tuned wait budgets', async () => {
  let stage = 0;
  const result = await runtimeInstall.stopExternalDesktop({
    platform: 'win32',
    target: { productName: 'Wisle' },
    stateDir: () => '',
    stopGraceMs: 20,
    forceWaitMs: 50,
    execFile: (_cmd, _args, _opts, cb) => {
      cb(null, stage < 2 ? '"Wisle.exe","2222"\r\n' : '');
    },
    execFileSync: (_cmd, args) => {
      if (args.includes('/F')) stage = 2;
      else stage = 1;
      return '';
    },
  });
  assert.deepEqual(result, { ok: true, stopped: true });
  assert.equal(stage, 2);
});
