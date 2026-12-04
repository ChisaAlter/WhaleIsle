'use strict';

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { gateTests, harnessDependencies } = require('../../scripts/lib/test-prerequisites.cjs');

// Every case renders through jsdom, a Harness devDependency.
const HARNESS_DEPS = harnessDependencies();
const test = gateTests(nodeTest, HARNESS_DEPS);

const clientPath = path.join(__dirname, '../../vendor/dsh-im/lib/client.js');
const clientRequire = createRequire(path.join(__dirname, '../../vendor/dsh-im/package.json'));
const vendorRequire = createRequire(path.join(__dirname, '../../vendor/deepseek-harness/package.json'));
const React = clientRequire('react');
const { JSDOM } = HARNESS_DEPS.ok ? vendorRequire('jsdom') : {};
const { act, createElement: h } = React;

const snapshot = (bots = []) => ({ schemaVersion: 2, revision: 1, state: 'disconnected', bots });

// Exercise the shipped module, settings registration and real React events.
// Only RPC and primitive appearance are substituted; pixel layout and scrolling
// belong to the production Button's browser checks.
async function settingsBench(t, { bots = {}, language = 'zh', officeStatus = null } = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><main></main></body></html>', {
    url: 'http://localhost', pretendToBeVisual: true,
  });
  const globalValues = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true };
  const savedGlobals = Object.fromEntries(Object.keys(globalValues).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globalValues)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const { createRoot } = clientRequire('react-dom/client');
  const cleanups = [], entries = [], requests = [], pending = new Map();
  let registration, dictionaries;
  dom.window.__ModuleLoader__ = { load: value => { registration = value; } };
  vm.runInNewContext(fs.readFileSync(clientPath, 'utf8'), {
    window: dom.window, document: dom.window.document, URL, AbortController,
    setTimeout, clearTimeout, setInterval, clearInterval,
  }, { filename: clientPath });
  const Button = React.forwardRef(function Button({ children, loading, feedback, ...props }, ref) {
    return h('button', { type: 'button', ...props, ref, 'data-shared-button': true, 'data-shared-loading': loading || undefined, 'data-shared-ref': ref != null || undefined }, children);
  });
  const Input = React.forwardRef(function Input({ variant: _variant, icon: _icon, ...props }, ref) {
    return h('input', { ...props, ref, 'data-shared-input': true });
  });
  const SettingsSelect = React.forwardRef(function SettingsSelect(
    { id, value = '', options = [], disabled = false, loading = false, onChange, className, 'aria-label': ariaLabel, variant: _variant, size: _size, ...props },
    ref,
  ) {
    return h(
      'select',
      {
        ...props,
        ref,
        id,
        className,
        value: String(value),
        disabled: Boolean(disabled || loading),
        'aria-label': ariaLabel,
        'aria-busy': loading || undefined,
        'data-shared-select': true,
        onChange: (event) => {
          if (typeof onChange === 'function') onChange(event.target.value);
        },
      },
      options.map((option) => h('option', { key: option.id, value: option.id }, option.label)),
    );
  });
  const primitives = {
    Button,
    Input,
    SettingsSelect,
    Toast: ({ text }) => h('div', { role: 'status' }, text),
    IconWarningOutlineRegular: () => null,
    useModalLayer() {},
  };
  const currentBots = { ...bots };
  const plugin = registration.factory(name => {
    if (name === 'react') return React;
    if (name === 'react-dom') return clientRequire('react-dom');
    if (name === '@deepseek-ai/dsh-client-ui-primitives') return primitives;
    throw new Error(`Unexpected client dependency ${name}`);
  });
  const root = createRoot(dom.window.document.querySelector('main'));
  t.after(async () => {
    await act(async () => root.unmount());
    for (const dispose of cleanups.reverse()) dispose();
    dom.window.close();
    for (const [key, descriptor] of Object.entries(savedGlobals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  plugin.apply({
    effect: setup => { const dispose = setup(); if (typeof dispose === 'function') cleanups.push(dispose); },
    locale: {
      register: (_namespace, value) => { dictionaries = value; return () => {}; },
      bind: () => key => dictionaries?.[language]?.[key] ?? key,
      getLocale: () => ({ active: language }),
    },
    slots: {
      inject: (_name, install) => install(),
      register: (options, component) => { entries.push({ options, component }); return () => {}; },
    },
    workspaces: { listDirectory() { throw new Error('Directory picker was not requested'); }, pickDirectory() {} },
    connection: { rpc: { call: async (channel, endpoint, payload) => {
      requests.push({ channel, endpoint, payload });
      if (endpoint === 'connection.status') return { ok: true, value: channel === '/office' && officeStatus ? officeStatus : snapshot(currentBots[channel]) };
      const deferred = pending.get(`${channel}:${endpoint}`);
      assert.ok(deferred, `No external RPC is allowed: ${channel}:${endpoint}`);
      const response = await deferred.promise;
      if (response?.ok && Array.isArray(response.value?.bots)) currentBots[channel] = response.value.bots;
      return response;
    } } },
  });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].options.name, 'settings.remote.tab');
  await act(async () => root.render(h(entries[0].component, entries[0].options.inject())));
  const flush = async () => { await act(async () => { await new Promise(resolve => setImmediate(resolve)); }); };
  const click = async element => {
    assert.ok(element, 'The requested control is reachable');
    await act(async () => { element.focus(); element.click(); });
    await flush();
  };
  return {
    document: dom.window.document, window: dom.window, requests, flush, click,
    selectChannel: id => click(dom.window.document.querySelector(`#dim-tab-${id}`)),
    defer: (channel, endpoint) => {
      let resolve;
      const promise = new Promise(done => { resolve = done; });
      pending.set(`${channel}:${endpoint}`, { promise });
      return async value => { await act(async () => { resolve(value); }); await flush(); };
    },
    fill: async (input, value) => {
      assert.ok(input, 'The credential input is reachable');
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
      await act(async () => {
        setter.call(input, value);
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });
    },
    selectOption: async (selectEl, value) => {
      assert.ok(selectEl, 'The select control is reachable');
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value').set;
      await act(async () => {
        setter.call(selectEl, value);
        selectEl.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });
      await flush();
    },
  };
}

function assertSharedBusy(button, label) {
  assert.ok(button, 'The action remains in the DOM');
  assert.equal(button.dataset.sharedButton, 'true', 'The action renders through the shared primitive');
  assert.equal(button.dataset.sharedLoading, 'true', 'The shared primitive receives the loading state');
  assert.equal(button.dataset.loading, 'true', 'The IM loading attribute remains available');
  assert.equal(button.getAttribute('aria-busy'), 'true');
  assert.equal(button.disabled, true);
  assert.equal(button.textContent, label, 'The complete caption reaches the shared primitive');
  assert.equal(button.querySelector('.dim-buttonSpinner'), null, 'The action owns no second spinner');
}

for (const [channel, prefix, ariaLabel, emptyCtaLabel, connectedBot] of [
  ['feishu', 'bxf', '扫码接入飞书机器人', '生成飞书二维码', {
    botId: 'feishu-bot-1', state: 'connected', connected: true,
    bot: { name: 'Fixture Feishu bot', appIdMasked: 'cli_***' },
    health: { lastCheckedAt: null, summary: null },
  }],
  ['dingtalk', 'ddt', '扫码接入钉钉机器人', '生成钉钉二维码', {
    botId: 'dingtalk-bot-1', state: 'connected', connected: true,
    bot: { name: 'Fixture DingTalk bot', clientIdMasked: 'ding***' },
    health: { lastCheckedAt: null, summary: null },
  }],
]) {
  test(`${channel} QR action keeps complex caption and native attributes while pending`, async t => {
    const bench = await settingsBench(t);
    await bench.selectChannel(channel);
    const settle = bench.defer(`/${channel}`, 'provision.begin');
    const emptyCta = bench.document.querySelector('.dim-emptyView button[data-kind="primary"]');
    assert.ok(emptyCta, 'The empty state exposes the single primary CTA');
    assert.equal(emptyCta.dataset.kind, 'primary');
    assert.match(emptyCta.textContent, new RegExp(emptyCtaLabel));
    const button = bench.document.querySelector('.dim-scanButton');
    assert.equal(button.classList.contains(`${prefix}-button`), true);
    assert.equal(button.dataset.kind, 'secondary', 'Top scan action stays secondary when empty CTA owns primary emphasis');
    assert.equal(button.type, 'button');
    assert.equal(button.dataset.sharedRef, 'true', 'The action ref reaches the shared primitive');
    assert.ok(button.querySelector('svg'), 'The existing leading icon is preserved');
    await bench.click(button);
    assertSharedBusy(button, '扫码接入机器人');
    assert.equal(button.getAttribute('aria-label'), ariaLabel);
    assert.equal(bench.requests.filter(call => call.endpoint === 'provision.begin').length, 1);
    await bench.click(button);
    assert.equal(bench.requests.filter(call => call.endpoint === 'provision.begin').length, 1, 'A disabled action does not submit twice');
    await settle({ ok: false, error: { code: 'fixture/rejected', message: 'Fixture request failed' } });
    assertSharedBusy(button, '扫码接入机器人');
    assert.match(bench.document.querySelector('[role="alert"]').textContent, /Fixture request failed/);
    await bench.click([...bench.document.querySelectorAll('button')].find(element => element.textContent === '关闭'));
    assert.equal(button.disabled, false);
    assert.equal(button.hasAttribute('data-loading'), false);
    assert.equal(button.hasAttribute('data-shared-loading'), false);
    assert.equal(button.textContent, '扫码接入机器人');
  });

  test(`${channel} top scan action becomes primary when bots are already connected`, async t => {
    const bench = await settingsBench(t, { bots: { [`/${channel}`]: [connectedBot] } });
    await bench.selectChannel(channel);
    assert.equal(bench.document.querySelector('.dim-emptyView') === null, true);
    const scanButton = bench.document.querySelector('.dim-scanButton');
    assert.equal(scanButton.dataset.kind, 'primary');
    await bench.click(bench.document.querySelector('.dim-credentialButton'));
    assert.equal(scanButton.dataset.kind, 'secondary', 'Top scan action yields primary emphasis while manual form is open');
    assert.equal(bench.document.querySelector('.dim-credentialForm button[type="submit"]').dataset.kind, 'primary');
  });
}

test('manual credentials use the shared busy button without changing form submission or error recovery', async t => {
  const bench = await settingsBench(t);
  await bench.selectChannel('dingtalk');
  await bench.click(bench.document.querySelector('.dim-credentialButton'));
  const form = bench.document.querySelector('.dim-credentialForm');
  const inputs = form.querySelectorAll('input');
  await bench.fill(inputs[0], 'fixture-client-id');
  await bench.fill(inputs[1], 'fixture-client-secret');
  const button = form.querySelector('button[type="submit"]');
  assert.equal(button.disabled, false);
  const settle = bench.defer('/dingtalk', 'bot.bind-credentials');
  await bench.click(button);
  assertSharedBusy(button, '绑定并连接');
  assert.equal(button.type, 'submit');
  assert.equal(button.classList.contains('ddt-button'), true);
  assert.equal(button.dataset.kind, 'primary');
  assert.equal(inputs[0].disabled, true);
  assert.equal(inputs[1].disabled, true);
  const request = bench.requests.find(call => call.endpoint === 'bot.bind-credentials');
  assert.equal(request.payload.clientId, 'fixture-client-id');
  assert.equal(request.payload.clientSecret, 'fixture-client-secret');
  await settle({ ok: false, error: { code: 'fixture/rejected', message: 'Fixture binding failed' } });
  assert.equal(button.disabled, false);
  assert.equal(button.hasAttribute('data-loading'), false);
  assert.match(form.textContent, /Fixture binding failed/);
  assert.equal(inputs[1].value, 'fixture-client-secret');
});

test('Telegram access save keeps its full caption and restores the action after success', async t => {
  const account = { botId: 'fixture-bot', state: 'connected', connected: true, bot: { name: 'Fixture bot' }, accessPolicy: { accessMode: 'compatible', allowedUsers: [] } };
  const bench = await settingsBench(t, { bots: { '/telegram': [account] } });
  await bench.selectChannel('telegram');
  assert.equal(bench.document.querySelector('.dtg-accessActions') === null, true, 'Save bar stays hidden until access settings become dirty');
  const modeSelect = bench.document.querySelector('select[aria-label="Telegram 访问模式"]');
  assert.ok(modeSelect, 'SettingsSelect renders accessible mode select');
  assert.equal(modeSelect.value, 'compatible');
  assert.equal(modeSelect.disabled, false);
  await bench.selectOption(modeSelect, 'private-allowlist');
  const settle = bench.defer('/telegram', 'bot.access-policy.set');
  const button = bench.document.querySelector('.dtg-accessActions button[type="submit"]');
  assert.ok(button, 'Dirty save bar appears after changing access mode');
  await bench.click(button);
  assertSharedBusy(button, '保存访问设置');
  assert.equal(button.type, 'submit');
  assert.equal(button.dataset.kind, 'primary');
  assert.equal(modeSelect.disabled, true);
  const saveCall = bench.requests.find(call => call.endpoint === 'bot.access-policy.set');
  assert.equal(saveCall.payload.botId, 'fixture-bot');
  assert.equal(saveCall.payload.accessMode, 'private-allowlist');
  assert.deepEqual([...saveCall.payload.allowedUsers], []);
  await settle({
    ok: true,
    value: snapshot([{ ...account, accessPolicy: { accessMode: 'private-allowlist', allowedUsers: [] } }]),
  });
  await bench.flush();
  assert.equal(modeSelect.disabled, false);
  assert.equal(modeSelect.value, 'private-allowlist');
  assert.equal(bench.document.querySelector('.dtg-accessActions') === null, true, 'Save bar resets cleanly after saving');
});

test('English IM captions reach the shared busy button without being shortened', async t => {
  const bench = await settingsBench(t, { language: 'en' });
  await bench.selectChannel('feishu');
  const settle = bench.defer('/feishu', 'provision.begin');
  const button = bench.document.querySelector('.dim-scanButton');
  await bench.click(button);
  assertSharedBusy(button, 'Scan QR code');
  assert.equal(button.getAttribute('aria-label'), 'Connect Feishu bot by QR code');
  await settle({ ok: false, error: { message: 'Fixture request failed' } });
});

test('AI Office connector disables Save & Connect for invalid Base URL or empty credentials and removes clipped hero arc', async t => {
  const bench = await settingsBench(t);
  await bench.selectChannel('office');
  const officeStyle = bench.document.querySelector('style[data-plugin-css="xmanrui-dsh-im-office-settings"]');
  assert.ok(officeStyle, 'Office stylesheet is installed');
  assert.doesNotMatch(officeStyle.textContent, /radial-gradient\(/, 'clipped decorative corner arc must be removed');
  assert.doesNotMatch(bench.document.querySelector('.dim-panel').textContent, /Harness|local-harness/);

  const inputs = bench.document.querySelectorAll('.dof-grid input');
  const [baseUrlInput, deviceIdInput, tokenInput] = inputs;
  const saveButton = [...bench.document.querySelectorAll('.dof-actions button')].find(btn => btn.textContent === '保存并连接');
  assert.ok(saveButton);
  assert.equal(deviceIdInput.value, 'local-wisle');
  assert.equal(deviceIdInput.getAttribute('placeholder'), 'local-wisle');
  assert.equal(saveButton.disabled, true, 'disabled when unconfigured and empty');

  await bench.fill(baseUrlInput, 'https://office.example.com');
  assert.equal(saveButton.disabled, true, 'disabled when deviceToken is empty');

  await bench.fill(tokenInput, 'one-time-device-token-secret-0123456789');
  assert.equal(saveButton.disabled, false, 'enabled once Base URL, Device ID, and Device Token are valid');

  await bench.fill(baseUrlInput, 'http://office.example.com');
  assert.equal(saveButton.disabled, true, 'disabled when non-loopback HTTP Base URL is invalid');

  await bench.fill(baseUrlInput, 'https://office.example.com');
  await bench.fill(deviceIdInput, '');
  assert.equal(saveButton.disabled, true, 'disabled when Device ID is empty');
});

test('AI Office connector requires a token when changing configured target URL or Device ID', async t => {
  const configuredBench = await settingsBench(t, {
    officeStatus: {
      configured: true,
      connected: false,
      state: 'idle',
      tokenConfigured: true,
      config: {
        baseUrl: 'https://office.example.com',
        deviceId: 'local-wisle',
        maxConcurrency: 1,
        heartbeatSeconds: 30,
        workspaces: {},
        instructionPresets: {},
      },
      health: null,
    },
  });
  await configuredBench.selectChannel('office');
  const cfgInputs = configuredBench.document.querySelectorAll('.dof-grid input');
  const cfgSave = [...configuredBench.document.querySelectorAll('.dof-actions button')].find(btn => btn.textContent === '保存并连接');
  assert.equal(cfgSave.disabled, true, 'disabled when configured form has no edits');
  await configuredBench.fill(cfgInputs[0], 'https://other-office.example.com');
  assert.equal(cfgSave.disabled, true, 'disabled when changing target URL without providing a token for that target');
});

for (const language of ['zh', 'en']) {
  test(`IM empty views expose Wisle terminology without internal strings (${language})`, async t => {
    const emptyBench = await settingsBench(t, { language });
    for (const channel of ['weixin', 'feishu', 'dingtalk', 'wecom', 'qq', 'slack', 'telegram', 'discord', 'whatsapp', 'office']) {
      await emptyBench.selectChannel(channel);
      const panelText = emptyBench.document.querySelector('.dim-panel').textContent.replaceAll('office-harness.v1', '');
      assert.doesNotMatch(panelText, /DeepSeek Harness|Harness Host|bot_token|\bHarness\b/i, `${language} empty ${channel} leaks internal terms`);
    }
  });

  test(`IM bot cards and removal dialogs use Wisle terminology (${language})`, async t => {
    const sampleBots = {
      '/weixin': [{ botId: 'wx-1', state: 'connected', connected: true, bot: { name: 'WX Bot', idMasked: 'wx***' }, health: { lastCheckedAt: null, summary: null } }],
      '/feishu': [{ botId: 'fs-1', state: 'connected', connected: true, bot: { name: 'FS Bot', appIdMasked: 'cli_***' }, health: { lastCheckedAt: null, summary: null } }],
      '/dingtalk': [{ botId: 'dt-1', state: 'connected', connected: true, bot: { name: 'DT Bot', clientIdMasked: 'dt***' }, health: { lastCheckedAt: null, summary: null } }],
      '/wecom': [{ botId: 'wc-1', state: 'connected', connected: true, bot: { name: 'WC Bot', botIdMasked: 'wc***' }, health: { lastCheckedAt: null, summary: null } }],
      '/qq': [{ botId: 'qq-1', state: 'connected', connected: true, bot: { name: 'QQ Bot', appIdMasked: 'qq***' }, health: { lastCheckedAt: null, summary: null } }],
      '/telegram': [{ botId: 'tg-1', state: 'connected', connected: true, bot: { name: 'TG Bot', idMasked: 'tg***' }, health: { lastCheckedAt: null, summary: null } }],
      '/whatsapp': [{ botId: 'wa-1', state: 'connected', connected: true, bot: { name: 'WA Bot', phoneMasked: '+1***' }, health: { lastCheckedAt: null, summary: null } }],
    };
    const activeBench = await settingsBench(t, { language, bots: sampleBots });
    for (const channel of ['weixin', 'feishu', 'dingtalk', 'wecom', 'qq', 'telegram', 'whatsapp']) {
      await activeBench.selectChannel(channel);
      const panelText = activeBench.document.querySelector('.dim-panel').textContent;
      assert.doesNotMatch(panelText, /DeepSeek Harness|Harness Host|bot_token|\bHarness\b/i, `${language} card ${channel} leaks internal terms`);
      const removeBtn = [...activeBench.document.querySelectorAll('.dim-panel button')]
        .find(btn => /移除|Remove/i.test(btn.textContent));
      assert.ok(removeBtn, `${language} ${channel} exposes remove trigger`);
      await activeBench.click(removeBtn);
      const dialogText = activeBench.document.querySelector('.dim-confirmDialog')?.textContent ?? '';
      assert.ok(dialogText.length > 0, `${language} ${channel} opens confirm dialog`);
      assert.doesNotMatch(dialogText, /DeepSeek Harness|Harness Host|bot_token|\bHarness\b/i, `${language} confirm ${channel} leaks internal terms`);
      assert.match(dialogText, /Wisle/, `${language} confirm ${channel} uses Wisle terminology`);
      const cancelBtn = [...activeBench.document.querySelectorAll('.dim-confirmDialog button')]
        .find(btn => /保留|Keep/i.test(btn.textContent));
      if (cancelBtn) await activeBench.click(cancelBtn);
    }
  });
}
