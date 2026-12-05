import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  sanitizeAgentId,
  deriveUniqueAgentId,
  safeHttpsIconUrl,
  copyTextToClipboard,
  parseModelDisplay,
  shortEffortLabel,
  shouldShowModelSubId,
} from '../client-src/utils.js';
import { handlePickerKeyDown, computeMenuPos, resolveOverlayTopMargin } from '../client-src/picker-data.js';
import { SETTINGS_CSS } from '../client-src/styles-settings.js';
import { PICKER_CSS, DELEGATION_CSS } from '../client-src/styles-picker.js';
import { zh as zhLocale, en as enLocale } from '../client-src/locale.js';
import { injectCss } from '../client-src/styles.js';
import {
  buildDraftForAgent,
  computeAgentDirty,
  findDirtyCredMethodId,
  mergeCleanDraftFromAgent,
  saveApiKeyCredentials,
  saveRuntimeAndEnv,
} from '../client-src/settings-actions.js';

const bundleSource = fs.readFileSync(new URL('../client/client.js', import.meta.url), 'utf8');

function mountClientBundle({ states = [], effects = [], extraPrimitives = {} } = {}) {
  let loaded;
  let stateCursor = 0;
  const h = (type, props, ...children) => ({ type, props: props || {}, children });
  const react = {
    createElement: h,
    Fragment: 'Fragment',
    useState(initial) {
      const idx = stateCursor++;
      const val = idx < states.length ? states[idx] : (typeof initial === 'function' ? initial() : initial);
      return [val, (next) => { states[idx] = typeof next === 'function' ? next(states[idx]) : next; }];
    },
    useEffect(fn) { effects.push(fn); },
    useLayoutEffect() {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useRef: (current) => ({ current }),
    useId: () => 'unit-id',
    useSyncExternalStore: (_sub, snap) => snap(),
  };
  const primitives = {
    Button: 'HostButton',
    Input: 'HostInput',
    MenuSurface: 'MenuSurface',
    Toast: 'Toast',
    Modal: 'Modal',
    StateDot: 'StateDot',
    Switch: 'HostSwitch',
    IconCloseFillRegular: 'IconClose',
    IconWarningOutlineRegular: 'IconWarn',
    IconCheckOutlineRegular: 'IconCheck',
    IconChevronDownOutlineRegular: 'IconDown',
    IconChevronRightOutlineRegular: 'IconRight',
    IconAgentPresetOutlineRegular: 'IconAgent',
    IconSettingsOutlineRegular: 'IconSettings',
    IconPlusOutlineRegular: 'IconPlus',
    IconRefreshOutlineRegular: 'IconRefresh',
    IconTrashOutlineRegular: 'IconTrash',
    ...extraPrimitives,
  };
  const styleNodes = [];
  const doc = {
    getElementById: (id) => styleNodes.find((n) => n.id === id) || null,
    createElement: (tag) => {
      const node = { tag, id: '', textContent: '', remove() { const i = styleNodes.indexOf(node); if (i >= 0) styleNodes.splice(i, 1); } };
      return node;
    },
    head: { appendChild: (n) => styleNodes.push(n) },
    body: {},
  };
  vm.runInNewContext(bundleSource, {
    window: {
      __ModuleLoader__: {
        load({ factory }) {
          loaded = factory((name) => {
            if (name === 'react') return react;
            if (name === 'react-dom') return { createPortal: (tree) => tree };
            if (name === '@deepseek-ai/dsh-client-ui-primitives') return primitives;
            throw new Error(`Unexpected require ${name}`);
          });
        },
      },
    },
    document: doc,
    setTimeout,
    clearTimeout,
    console,
  });

  const registered = new Map();
  const effectCleanups = [];
  const ctx = {
    effect: (fn) => { const c = fn(); if (typeof c === 'function') effectCleanups.push(c); },
    locale: { register: () => () => {}, bind: () => (key) => key },
    connection: { rpc: { call: async () => ({}) } },
    slots: {
      inject: (_name, fn) => fn(),
      entriesOfSlot: () => [],
      getVersion: () => 0,
      subscribe: () => () => {},
      register: (spec, component) => {
        registered.set(spec.name, { spec, component });
        return () => registered.delete(spec.name);
      },
    },
    modelDirectories: { directoryFor: () => ({ store: {}, load: async () => {}, select: async () => ({}) }) },
    sessions: { subagentAddress: () => undefined },
    uiConversation: { events: { register() {} } },
    uiWorkspace: { openSession() {} },
    inject: (_deps, fn) => fn({ ...ctx }),
  };
  loaded.apply(ctx);
  return {
    registered,
    styleNodes,
    effectCleanups,
    resetCursor() { stateCursor = 0; },
  };
}

function collectNodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap(collectNodes);
  return [tree, ...collectNodes(tree.children)];
}

function expandTree(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(expandTree);
  if (typeof node.type === 'function') return expandTree(node.type(node.props));
  return { ...node, children: expandTree(node.children) };
}

test('sanitizeAgentId and deriveUniqueAgentId handle pure Chinese names, duplicates, and 48-char cap', () => {
  assert.equal(sanitizeAgentId('我的智能体'), '');
  assert.equal(sanitizeAgentId('---Claude Code---'), 'claude-code');
  assert.equal(sanitizeAgentId('a'.repeat(80)).length, 48);

  const existing = new Set(['claude-code', 'claude-code-2']);
  assert.equal(deriveUniqueAgentId('Claude Code', existing), 'claude-code-3');
  const cnId = deriveUniqueAgentId('我的智能体', existing, 'custom');
  assert.match(cnId, /^custom-\d+$/);
  assert.ok(!existing.has(cnId));
});

test('safeHttpsIconUrl allows only https URLs and copyTextToClipboard throws when clipboard APIs are unavailable', async () => {
  assert.equal(safeHttpsIconUrl('https://cdn.example.com/icon.svg'), 'https://cdn.example.com/icon.svg');
  for (const bad of ['', 'http://example.com/a.svg', 'javascript:alert(1)', 'file:///etc/passwd', 'data:image/svg+xml,<svg/>']) {
    assert.equal(safeHttpsIconUrl(bad), null, `must reject ${bad}`);
  }
  await assert.rejects(copyTextToClipboard('https://example.com/auth'), /Clipboard|unavailable/i);
  await assert.rejects(copyTextToClipboard(''), /Nothing to copy/i);
});

test('parseModelDisplay and shortEffortLabel simplify route prefixes and long effort names cleanly', () => {
  assert.deepEqual(parseModelDisplay('https-gogo-aiqingxiang-xyz-v1/gpt-6.2-sol'), {
    title: 'gpt-6.2-sol',
    route: 'gogo-v1',
    full: 'https-gogo-aiqingxiang-xyz-v1/gpt-6.2-sol',
  });
  assert.deepEqual(parseModelDisplay('ai-apizn-com/gpt-6.2-sol'), {
    title: 'gpt-6.2-sol',
    route: 'apizn',
    full: 'ai-apizn-com/gpt-6.2-sol',
  });
  assert.deepEqual(parseModelDisplay('devin/swe-2-1'), {
    title: 'swe-2-1',
    route: 'devin',
    full: 'devin/swe-2-1',
  });
  assert.deepEqual(parseModelDisplay('claude-sonnet-4-6'), {
    title: 'claude-sonnet-4-6',
    route: null,
    full: 'claude-sonnet-4-6',
  });

  assert.equal(shortEffortLabel({ effort: undefined, label: '默认' }, '默', 6), '默');
  assert.equal(shortEffortLabel({ effort: 'low', label: 'Low' }, '默', 6), 'L');
  assert.equal(shortEffortLabel({ effort: 'medium', label: 'Medium' }, '默', 6), 'M');
  assert.equal(shortEffortLabel({ effort: 'high', label: 'High' }, '默', 6), 'H');
  assert.equal(shortEffortLabel({ effort: 'xhigh', label: 'Extra High' }, '默', 6), 'xH');
  assert.equal(shortEffortLabel({ effort: 'max', label: 'Max' }, '默', 6), 'Max');
  assert.equal(shortEffortLabel({ effort: 'on', label: 'On (default)' }, '默', 1), 'On (default)');
});

test('handlePickerKeyDown lets ArrowLeft/Home/End edit non-empty search text and routes empty/pos-0 ArrowLeft, Shift+Tab, and Escape detail back', () => {
  let tabFocused = 0;
  let searchFocused = 0;
  let highlighted = 2;
  let closed = 0;
  let exitedDetail = 0;
  const tabBtn = { focus: () => { tabFocused += 1; }, click() {}, closest: (sel) => (sel === '.dsh-acp-ms-tab' ? tabBtn : null) };
  const tabBtn2 = { focus: () => { tabFocused += 1; }, click() {}, closest: (sel) => (sel === '.dsh-acp-ms-tab' ? tabBtn2 : null) };
  const searchEl = {
    value: 'claude',
    selectionStart: 3,
    selectionEnd: 3,
    closest: () => null,
    focus() { searchFocused += 1; },
  };
  const menuEl = {
    querySelectorAll: (sel) => (sel === '.dsh-acp-ms-tab' ? [tabBtn, tabBtn2] : []),
    querySelector: (sel) => (sel.includes('.dsh-acp-ms-tab') ? tabBtn : null),
  };
  const makeEvent = (key, extra = {}) => {
    let prevented = false;
    return {
      key,
      target: searchEl,
      nativeEvent: { isComposing: false },
      preventDefault: () => { prevented = true; },
      get prevented() { return prevented; },
      ...extra,
    };
  };
  const deps = {
    open: true,
    close() { closed += 1; },
    detailPane: null,
    exitDetail() { exitedDetail += 1; },
    searchEl,
    menuEl,
    busy: false,
    visibleModels: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    activeModelIndex: 1,
    setHighlightedIndex: (v) => { highlighted = v; },
    chooseModel() {},
    filterTabs: [],
    effectiveActiveTab: 'builtin',
    setActiveTab() {},
  };

  // Caret in middle of search query: ArrowLeft/Home/End must NOT be intercepted
  for (const key of ['ArrowLeft', 'Home', 'End']) {
    const ev = makeEvent(key);
    handlePickerKeyDown(ev, deps);
    assert.equal(ev.prevented, false, `${key} inside non-empty search must not be hijacked`);
  }
  assert.equal(tabFocused, 0);
  assert.equal(highlighted, 2);

  // Caret at 0 with Shift+Tab or empty search with ArrowLeft jumps focus to horizontal Agent tab
  searchEl.value = '';
  searchEl.selectionStart = 0;
  searchEl.selectionEnd = 0;
  const leftEmpty = makeEvent('ArrowLeft');
  handlePickerKeyDown(leftEmpty, deps);
  assert.equal(leftEmpty.prevented, true);
  assert.equal(tabFocused, 1);

  searchEl.value = 'claude';
  searchEl.selectionStart = 3;
  searchEl.selectionEnd = 3;
  const shiftTab = makeEvent('Tab', { shiftKey: true });
  handlePickerKeyDown(shiftTab, deps);
  assert.equal(shiftTab.prevented, true);
  assert.equal(tabFocused, 2);

  // ArrowDown on tab returns focus to search box
  const downFromTab = makeEvent('ArrowDown', { target: tabBtn });
  handlePickerKeyDown(downFromTab, deps);
  assert.equal(downFromTab.prevented, true);
  assert.equal(searchFocused, 1);

  // Escape leaves detailPane before closing picker
  const escDetail = makeEvent('Escape');
  handlePickerKeyDown(escDetail, { ...deps, detailPane: { key: 'agent-team', title: 'Team' } });
  assert.equal(escDetail.prevented, true);
  assert.equal(exitedDetail, 1);
  assert.equal(closed, 0);
});

test('computeMenuPos anchors upward with dynamic maxHeight above trigger and falls back below when needed', () => {
  const prevWin = globalThis.window;
  globalThis.window = { innerWidth: 320, innerHeight: 400 };
  try {
    const pos = computeMenuPos(
      { getBoundingClientRect: () => ({ left: 20, right: 120, top: 30, bottom: 60 }) },
      { offsetWidth: 640, offsetHeight: 500 },
    );
    assert.ok(pos.left >= 0, `left must not be negative: ${pos.left}`);
    assert.equal(pos.top, 68, 'narrow viewport near top flips below trigger');
    assert.equal(pos.bottom, undefined);
    assert.equal(pos.maxHeight, 320);

    const posAboveSmall = computeMenuPos(
      { getBoundingClientRect: () => ({ left: 20, right: 120, top: 320, bottom: 350 }) },
      { offsetWidth: 280, offsetHeight: 200 },
    );
    assert.equal(posAboveSmall.bottom, 88);
    assert.equal(posAboveSmall.top, undefined);
    assert.equal(posAboveSmall.maxHeight, 300);
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
});

test('computeMenuPos and PICKER_CSS respect --dsh-frame-overlay-top and never extend down over mid-viewport triggers', () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  let cssVars = { '--dsh-frame-overlay-top': '68px', '--dsh-frame-top-clearance': '48px' };
  let fullscreen = false;
  globalThis.window = { innerWidth: 1441, innerHeight: 912 };
  globalThis.document = {
    documentElement: {
      hasAttribute: (attr) => attr === 'data-fullscreen' && fullscreen,
    },
  };
  globalThis.getComputedStyle = () => ({
    getPropertyValue: (name) => cssVars[name] ?? '',
  });
  try {
    // Mid-viewport trigger (e.g. New Session welcome screen): available above is 460 - 8 - 68 = 384px.
    // Anchoring via bottom + maxHeight prevents a tall tab switch (e.g. Antigravity) from extending
    // downward over the trigger button.
    const pos = computeMenuPos(
      { getBoundingClientRect: () => ({ left: 809, right: 980, top: 460, bottom: 488 }) },
      { offsetWidth: 448, offsetHeight: 480 },
    );
    assert.equal(pos.left, 809);
    assert.equal(pos.top, undefined);
    assert.equal(pos.bottom, 460); // innerHeight (912) - rect.top (460) + 8 = 460 -> menu bottom = 452
    assert.equal(pos.maxHeight, 384); // keeps top >= 68px and bottom === rect.top - 8

    // When trigger sits lower, full 480px height fits cleanly above trigger.
    const posLower = computeMenuPos(
      { getBoundingClientRect: () => ({ left: 809, right: 980, top: 820, bottom: 848 }) },
      { offsetWidth: 448, offsetHeight: 480 },
    );
    assert.equal(posLower.bottom, 100);
    assert.equal(posLower.maxHeight, 480);

    // Fallback when --dsh-frame-overlay-top is an unresolved calc() and --dsh-frame-top-clearance is 48px.
    cssVars = { '--dsh-frame-overlay-top': '', '--dsh-frame-top-clearance': '48px' };
    assert.equal(resolveOverlayTopMargin(12), 68);
    const posFallback = computeMenuPos(
      { getBoundingClientRect: () => ({ left: 640, right: 800, top: 500, bottom: 528 }) },
      { offsetWidth: 448, offsetHeight: 480 },
    );
    assert.equal(posFallback.bottom, 420);
    assert.equal(posFallback.maxHeight, 424);

    // Fullscreen collapses titlebar clearance to 20px inset.
    fullscreen = true;
    cssVars = { '--dsh-frame-overlay-top': '20px', '--dsh-frame-top-clearance': '48px' };
    assert.equal(resolveOverlayTopMargin(12), 20);
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevGetComputedStyle === undefined) delete globalThis.getComputedStyle;
    else globalThis.getComputedStyle = prevGetComputedStyle;
  }

  assert.match(
    PICKER_CSS,
    /max-height:\s*min\(480px,\s*calc\(100vh - 12px - max\(12px, var\(--dsh-frame-overlay-top, 12px\)\)\)\);/,
  );
  assert.match(
    PICKER_CSS,
    /max-height:\s*min\(480px,\s*calc\(100dvh - 12px - max\(12px, var\(--dsh-frame-overlay-top, 12px\)\)\)\);/,
  );
  assert.match(
    PICKER_CSS,
    /height:\s*min\(620px,\s*calc\(100vh - 12px - max\(12px, var\(--dsh-frame-overlay-top, 12px\)\)\)\);/,
  );
  assert.match(
    PICKER_CSS,
    /height:\s*min\(620px,\s*calc\(100dvh - 12px - max\(12px, var\(--dsh-frame-overlay-top, 12px\)\)\)\);/,
  );
  assert.doesNotMatch(PICKER_CSS, /calc\(100vh - 24px\)/);
});

test('injectCss reference-counts and removes injected <style> node on final dispose', () => {
  const prevDoc = globalThis.document;
  const nodes = [];
  globalThis.document = {
    getElementById: (id) => nodes.find((n) => n.id === id) || null,
    createElement: () => {
      const n = { id: '', textContent: '', remove() { const i = nodes.indexOf(n); if (i >= 0) nodes.splice(i, 1); } };
      return n;
    },
    head: { appendChild: (n) => nodes.push(n) },
  };
  try {
    const d1 = injectCss();
    const d2 = injectCss();
    assert.equal(nodes.length, 1);
    d1();
    assert.equal(nodes.length, 1, 'style stays mounted while second holder is active');
    d2();
    assert.equal(nodes.length, 0, 'style is removed once last holder disposes');
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('DelegationRow handles missing fields without throwing and AgentSessionOptions skips RPC when sessionId is empty', async () => {
  const effects = [];
  const mounted = mountClientBundle({ effects });
  assert.equal(mounted.styleNodes.length, 1);

  // DelegationRow null-safety for legacy/partial event payloads
  const DelegationRow = mounted.registered.get('conversation.chat.node').component;
  mounted.resetCursor();
  const row = DelegationRow({
    node: { data: { childId: 'c1', runId: 'r1', pendingInteraction: { kind: 'custom_unknown' } } },
    openChild() {},
    t: (k) => k,
  });
  assert.equal(row.props['data-status'], 'running');
  assert.doesNotMatch(JSON.stringify(row), /NaN/);

  // AgentSessionOptions skips session/options RPC when sessionId is empty (pre-first-message)
  const AgentSessionOptions = mounted.registered.get('conversation.input.model.options').component;
  const rpcCalls = [];
  const failures = [];
  effects.length = 0;
  mounted.resetCursor();
  AgentSessionOptions({
    sessionId: '',
    directory: { subscribe: () => () => {}, getSnapshot: () => ({ current: { provider: 'acp:codex', model: 'gpt-5' } }) },
    rpc: async (m, p) => { rpcCalls.push([m, p]); return {}; },
    t: (k) => k,
    locked: false,
    dismiss() {},
    openAgentSettings: () => true,
    reportFailure: (msg) => failures.push(msg),
  });
  for (const eff of effects.splice(0)) eff();
  assert.equal(rpcCalls.length, 0, 'empty sessionId must not call session/options');
  assert.equal(failures.length, 0);

  // Dispose removes injected styles cleanly
  for (const cleanup of mounted.effectCleanups.reverse()) cleanup();
  assert.equal(mounted.styleNodes.length, 0);
});

test('AgentModelSelect retry preserves reasoningEffort on same-model effort failure', async () => {
  const effects = [];
  const mounted = mountClientBundle({ effects });
  const selector = mounted.registered.get('conversation.input.model').component;
  const submitted = [];
  const current = { provider: 'acp:codex', model: 'gpt-5', reasoningEffort: 'low' };
  const dir = { subscribe: () => () => {}, getSnapshot: () => ({ status: 'ready', current, groups: [], failures: [], pending: null }) };
  const wrapped = selector({
    sessionId: 's1',
    directory: dir,
    load: async () => {},
    select: async (sel) => { submitted.push(sel); return { ok: true }; },
    rpc: async () => ({ agents: [] }),
    openAgentSettings: () => true,
    t: (k) => k,
    renderHostOptions: () => [],
  });
  // Verify the inner component preserves Toast retry action when failedAction has reasoningEffort
  const states = [
    false, // open
    'builtin', // activeTab
    [], // acpCatalog
    '', // query
    null, // highlightedIndex
    false, // selectionFocus
    { seq: 1, text: 'failed', catalog: false }, // toast
    { selection: { provider: 'acp:codex', model: 'gpt-5', reasoningEffort: 'high' }, category: { id: 'acp:codex', isExternal: true, enabled: true } }, // failedAction
  ];
  const mounted2 = mountClientBundle({ states });
  const wrapped2 = mounted2.registered.get('conversation.input.model').component({
    sessionId: 's1',
    available: true,
    directory: dir,
    load: async () => {},
    select: async (sel) => { submitted.push(sel); return { ok: true }; },
    rpc: async () => ({ agents: [] }),
    openAgentSettings: () => true,
    t: (k) => k,
    renderHostOptions: () => [],
  });
  mounted2.resetCursor();
  const tree = wrapped2.type(wrapped2.props);
  const toastNode = collectNodes(tree).find((n) => n.type === 'Toast');
  assert.ok(toastNode, 'Toast should render when toast state is set');
  const retryBtn = toastNode.props.actions.find((a) => a.label === 'action.retry');
  assert.ok(retryBtn, 'Toast should expose retry action');
  await retryBtn.onClick();
  assert.equal(submitted.length, 1, 'retrying same-model reasoning effort must not early-return');
  assert.deepEqual(submitted[0], { provider: 'acp:codex', model: 'gpt-5', reasoningEffort: 'high' });
  void wrapped;
});

test('AgentsSettingsSection gates allowAsSubagent toggle on enabled and persists via agent/save', async () => {
  const expandTree = (node) => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(expandTree);
    if (typeof node.type === 'function') return expandTree(node.type(node.props));
    return { ...node, children: expandTree(node.children) };
  };
  const rpcCalls = [];
  const catalog = {
    agents: [
      { id: 'codex', name: 'Codex', enabled: false, allowAsSubagent: false, binaryFound: true, models: [], account: {} },
      { id: 'claude-code', name: 'Claude Code', enabled: true, allowAsSubagent: true, binaryFound: true, models: [], account: {} },
    ],
  };
  const statesDisabled = [catalog, 'codex', false];
  const mountedDisabled = mountClientBundle({ states: statesDisabled });
  const settingsSlot = mountedDisabled.registered.get('settings.section');
  const treeDisabled = expandTree(settingsSlot.component({
    rpc: async (m, p) => { rpcCalls.push([m, p]); return catalog; },
    t: (k) => k,
  }));
  const nodesDisabled = collectNodes(treeDisabled);
  const subagentSwitchDisabled = nodesDisabled.find((n) => n.type === 'HostSwitch' && n.props['aria-label'] === 'subagent.label');
  assert.ok(subagentSwitchDisabled, 'overview card must render subagent switch');
  assert.equal(subagentSwitchDisabled.props.disabled, true);
  assert.equal(subagentSwitchDisabled.props.checked, false);

  const statesEnabled = [
    {
      agents: [
        { id: 'codex', name: 'Codex', enabled: true, allowAsSubagent: false, binaryFound: true, models: [], account: {} },
        { id: 'claude-code', name: 'Claude Code', enabled: true, allowAsSubagent: true, binaryFound: true, models: [], account: {} },
      ],
    },
    'codex',
    false,
  ];
  const mountedEnabled = mountClientBundle({ states: statesEnabled });
  const treeEnabled = expandTree(mountedEnabled.registered.get('settings.section').component({
    rpc: async (m, p) => { rpcCalls.push([m, p]); return statesEnabled[0]; },
    t: (k) => k,
  }));
  const nodesEnabled = collectNodes(treeEnabled);
  assert.ok(
    nodesEnabled.some((n) => n.props?.className === 'dsh-acp-rail-sub' && JSON.stringify(n.children).includes('subagent.badge')),
    'enabled subagent must display subagent badge in rail summary',
  );
  const subagentSwitchEnabled = nodesEnabled.find((n) => n.type === 'HostSwitch' && n.props['aria-label'] === 'subagent.label');
  assert.equal(subagentSwitchEnabled.props.disabled, false);
  assert.equal(subagentSwitchEnabled.props.checked, false);
  await subagentSwitchEnabled.props.onChange(true);
  assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls)), [['agent/save', { agent: { id: 'codex', allowAsSubagent: true } }]]);
});

test('AgentModelSelect closes immediately when choosing a model, re-selecting current model, picking inline effort, or pressing Enter/Ctrl+1', async () => {
  const dir = {
    subscribe: () => () => {},
    getSnapshot: () => ({
      status: 'ready',
      current: { provider: 'builtin', model: 'auto/gpt-6.2-sol', reasoningEffort: 'high' },
      groups: [
        {
          id: 'builtin',
          name: 'magpie',
          models: [
            {
              id: 'auto/gpt-6.2-sol',
              name: 'auto/gpt-6.2-sol',
              reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }, { id: 'max', name: 'Max' }] },
            },
            {
              id: 'devin/swe-2-1',
              name: 'devin/swe-2-1',
              reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }, { id: 'max', name: 'Max' }] },
            },
          ],
        },
      ],
      failures: [],
      pending: null,
    }),
  };

  function makeOpenHarness() {
    const submitted = [];
    const states = [
      true, // 0: open
      'builtin', // 1: activeTab
      [], // 2: acpCatalog
      '', // 3: query
      null, // 4: highlightedIndex
      false, // 5: selectionFocus
      null, // 6: toast
      null, // 7: failedAction
      null, // 8: optionState
      null, // 9: savingOption
      null, // 10: menuPos
      null, // 11: detailPane
    ];
    const mounted = mountClientBundle({ states });
    const selector = mounted.registered.get('conversation.input.model').component;
    const wrapped = selector({
      sessionId: 's1',
      available: true,
      directory: dir,
      load: async () => {},
      select: async (sel) => { submitted.push(sel); return { ok: true }; },
      rpc: async () => ({ agents: [] }),
      openAgentSettings: () => true,
      t: (k) => k,
      renderHostOptions: () => [],
    });
    mounted.resetCursor();
    const tree = wrapped.type(wrapped.props);
    return { tree, states, submitted };
  }

  // 1. Clicking another model submits & closes immediately
  {
    const { tree, states, submitted } = makeOpenHarness();
    const devinBtn = collectNodes(tree).find((n) => n.props?.role === 'menuitemradio' && n.props?.title === 'devin/swe-2-1');
    assert.ok(devinBtn);
    await devinBtn.props.onClick();
    assert.equal(submitted.length, 1);
    assert.deepEqual({ ...submitted[0] }, { provider: 'builtin', model: 'devin/swe-2-1' });
    assert.equal(states[0], false, 'selecting another model must auto-close');
  }

  // 2. Clicking current model still auto-closes without re-submitting
  {
    const { tree, states, submitted } = makeOpenHarness();
    const autoBtn = collectNodes(tree).find((n) => n.props?.role === 'menuitemradio' && n.props?.title === 'auto/gpt-6.2-sol');
    await autoBtn.props.onClick();
    assert.equal(submitted.length, 0);
    assert.equal(states[0], false, 'clicking already-selected model must auto-close');
  }

  // 3. Clicking an inline effort pill on another model sets both model + effort & closes
  {
    const { tree, states, submitted } = makeOpenHarness();
    const maxPill = collectNodes(tree).find((n) => n.props?.className === 'dsh-acp-ms-ef-pill' && n.props?.['aria-label'] === 'swe-2-1 Max');
    assert.ok(maxPill, 'inline effort pill must be rendered for model with reasoning');
    await maxPill.props.onClick({ stopPropagation() {} });
    assert.equal(submitted.length, 1);
    assert.deepEqual({ ...submitted[0] }, { provider: 'builtin', model: 'devin/swe-2-1', reasoningEffort: 'max' });
    assert.equal(states[0], false, 'clicking inline effort pill must auto-close');
  }

  // 4. Keyboard Ctrl+2 / Enter submits & closes
  {
    const { tree, states, submitted } = makeOpenHarness();
    let prevented = false;
    tree.props.onKeyDown({
      key: '2',
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
      metaKey: false,
      nativeEvent: { isComposing: false },
      target: { closest: () => null },
      preventDefault: () => { prevented = true; },
    });
    assert.equal(prevented, true);
    assert.equal(submitted.length, 1);
    assert.equal(states[0], false, 'Ctrl+digit shortcut must auto-close');
  }
});

test('shouldShowModelSubId suppresses slugified duplicate IDs in picker rows while keeping distinct aliases/ids', () => {
  assert.equal(shouldShowModelSubId('Gemini 4 Argon (High)', 'gemini-4-argon-high'), false);
  assert.equal(shouldShowModelSubId('Gemini 3.8 Flash (High)', 'gemini-3.8-flash-high'), false);
  assert.equal(shouldShowModelSubId('Claude Sonnet 4.6', 'claude-sonnet-4-6'), false);
  assert.equal(shouldShowModelSubId('SWE-1.6', 'swe-1-6'), false);
  assert.equal(shouldShowModelSubId('o3', 'o3'), false);

  assert.equal(shouldShowModelSubId('GPT-5.4', 'gpt-5-4-none'), true);
  assert.equal(shouldShowModelSubId('DeepSeek V4 Pro', 'deepseek-v4-pro-high'), true);
  assert.equal(shouldShowModelSubId('主力编码模型', 'claude-opus-4-6'), true);

  const states = [
    true, // open
    'acp:antigravity', // activeTab
    [
      {
        id: 'antigravity',
        name: 'Antigravity',
        badge: 'Google DeepMind',
        enabled: true,
        models: [
          { id: 'gemini-4-argon-high', name: 'Gemini 4 Argon (High)' },
          { id: 'gpt-5-4-none', name: 'GPT-5.4' },
        ],
      },
    ],
    '',
    null,
    false,
    null,
    null,
    null,
    null,
    null,
    null,
  ];
  const mounted = mountClientBundle({ states });
  const selector = mounted.registered.get('conversation.input.model').component;
  const wrapped = selector({
    sessionId: 's1',
    available: true,
    directory: { subscribe: () => () => {}, getSnapshot: () => ({ status: 'ready', groups: [], failures: [], pending: null }) },
    load: async () => {},
    select: async () => ({ ok: true }),
    rpc: async () => ({ agents: [] }),
    openAgentSettings: () => true,
    t: (k) => k,
    renderHostOptions: () => [],
  });
  mounted.resetCursor();
  const tree = wrapped.type(wrapped.props);
  const subBadges = collectNodes(tree)
    .filter((n) => n.props?.className === 'dsh-acp-ms-option-sub')
    .flatMap((n) => n.children);
  assert.deepEqual(subBadges, ['gpt-5-4-none']);
});

test('Wave 2 UI overhaul: SettingsDirtyBar, flattened cards, full-width profileDir, empty command hide, pill buttons, Input, StarIcon SVG, and Toast tone/holdMs', async () => {
  // 1. CSS invariants: single-layer cards (hairline border-l1 dividers), no raw-input, --ds-font-family-code, full-width profileDir
  assert.match(SETTINGS_CSS, /\.dsh-acp-subagent-row\s*\{[^}]*border-top:\s*0\.5px solid var\(--dsw-alias-border-l1\);[^}]*background:\s*transparent;/s);
  assert.doesNotMatch(SETTINGS_CSS, /\.dsh-acp-subagent-row\s*\{[^}]*border:\s*0\.5px solid/s);
  assert.match(SETTINGS_CSS, /\.dsh-acp-account-box\s*\{[^}]*border-top:\s*0\.5px solid var\(--dsw-alias-border-l1\);[^}]*background:\s*transparent;/s);
  assert.doesNotMatch(SETTINGS_CSS, /\.dsh-acp-account-box\s*\{[^}]*border:\s*0\.5px solid/s);
  assert.match(SETTINGS_CSS, /\.dsh-acp-models-list\s*\{[^}]*border-top:\s*0\.5px solid var\(--dsw-alias-border-l1\);/s);
  assert.doesNotMatch(SETTINGS_CSS, /\.dsh-acp-models-list\s*\{[^}]*border:\s*0\.5px solid/s);
  assert.match(SETTINGS_CSS, /\.dsh-acp-field-full\s*\{\s*grid-column:\s*1\s*\/\s*-1;\s*\}/);
  assert.doesNotMatch(SETTINGS_CSS, /dsh-acp-raw-input/);
  assert.doesNotMatch(SETTINGS_CSS, /--dsw-font-family-mono/);
  assert.match(SETTINGS_CSS, /--ds-font-family-code/);
  assert.doesNotMatch(DELEGATION_CSS, /border-radius:\s*6px/);

  // 2. Dirty state + clean merge + save helpers
  const baseAgent = {
    id: 'claude-code',
    name: 'Claude Code',
    badge: 'Anthropic',
    command: '',
    binaryFound: true,
    enabled: true,
    permissionPolicy: 'ask',
    env: { ANTHROPIC_API_KEY: 'sk-***123' },
    models: [{ id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', favorite: true }],
    account: {
      authenticated: false,
      authMethod: 'api-key',
      availableMethods: [
        { id: 'oauth', label: 'OAuth', description: 'Browser' },
        { id: 'api-key', label: 'API Key', description: 'Key', fields: [{ key: 'ANTHROPIC_API_KEY', label: 'API Key', secret: true }] },
      ],
    },
    authFlow: {
      phase: 'waiting',
      authorizationUrl: 'https://example.com/auth',
      interaction: {
        type: 'browser',
        url: 'https://example.com/auth',
        acceptsCallback: true,
      },
    },
  };
  const init = buildDraftForAgent(baseAgent);
  assert.equal(computeAgentDirty({ selectedAgent: baseAgent, credDraft: init.credDraft, runtimeDraft: init.runtimeDraft }).isDirty, false);
  assert.equal(
    computeAgentDirty({
      selectedAgent: baseAgent,
      credDraft: { ...init.credDraft, ANTHROPIC_API_KEY: 'sk-new' },
      runtimeDraft: init.runtimeDraft,
    }).credsDirty,
    true,
  );
  assert.equal(
    computeAgentDirty({
      selectedAgent: baseAgent,
      credDraft: init.credDraft,
      runtimeDraft: { ...init.runtimeDraft, profileDir: '/tmp/work' },
    }).runtimeDirty,
    true,
  );
  assert.equal(
    findDirtyCredMethodId(baseAgent.account.availableMethods, 'oauth', { ANTHROPIC_API_KEY: 'sk-new' }, baseAgent),
    'api-key',
  );

  // Clean draft syncs on logout without turning dirty
  let mergedCreds = init.credDraft;
  let mergedRuntime = init.runtimeDraft;
  const envBaselineRef = { current: init.envBaseline };
  mergeCleanDraftFromAgent({
    prevAgent: baseAgent,
    nextAgent: { ...baseAgent, env: {} },
    credDraft: init.credDraft,
    runtimeDraft: init.runtimeDraft,
    envBaselineRef,
    setCredDraft: (v) => { mergedCreds = v; },
    setRuntimeDraft: (v) => { mergedRuntime = typeof v === 'function' ? v(mergedRuntime) : v; },
  });
  assert.equal(mergedCreds.ANTHROPIC_API_KEY, '');
  assert.equal(mergedRuntime.envRows.length, 0);

  // saveRuntimeAndEnv + saveApiKeyCredentials resync drafts from saved catalog
  let currentRuntime = { ...init.runtimeDraft, name: 'Claude Work', profileDir: '  /tmp/p  ' };
  let currentCreds = { ANTHROPIC_API_KEY: 'sk-fresh' };
  const rpcLog = [];
  const savedRuntimeOk = await saveRuntimeAndEnv({
    selectedAgent: baseAgent,
    runtimeDraft: currentRuntime,
    envBaselineRef,
    setRuntimeDraft: (v) => { currentRuntime = typeof v === 'function' ? v(currentRuntime) : v; },
    setCredDraft: undefined,
    rpc: async (ep, payload) => {
      rpcLog.push([ep, payload]);
      return { agents: [{ ...baseAgent, name: 'Claude Work', profileDir: '/tmp/p' }] };
    },
    t: (k) => k,
  });
  assert.equal(savedRuntimeOk, true);
  assert.equal(currentRuntime.profileDir, '/tmp/p');
  const savedCredsOk = await saveApiKeyCredentials({
    selectedAgent: { ...baseAgent, name: 'Claude Work', profileDir: '/tmp/p' },
    activeAuthMethod: 'api-key',
    credDraft: currentCreds,
    setCredDraft: (v) => { currentCreds = v; },
    setRuntimeDraft: (v) => { currentRuntime = typeof v === 'function' ? v(currentRuntime) : v; },
    envBaselineRef,
    rpc: async (ep, payload) => {
      rpcLog.push([ep, payload]);
      return {
        catalog: {
          agents: [{ ...baseAgent, name: 'Claude Work', profileDir: '/tmp/p', env: { ANTHROPIC_API_KEY: 'sk-f***esh' } }],
        },
      };
    },
    t: (k) => k,
  });
  assert.equal(savedCredsOk, true);
  assert.equal(currentCreds.ANTHROPIC_API_KEY, 'sk-f***esh');
  assert.equal(rpcLog[0][0], 'agent/save');
  assert.equal(rpcLog[1][0], 'agent/login');
  assert.equal(rpcLog[1][1].onlySaveCredentials, true);

  // 3. Render AgentsSettingsSection (clean state: no dirty bar, no inline save buttons, no empty $ cmd bar, SVG star, pill buttons, Input variant=form)
  const catalog = { agents: [baseAgent] };
  const cleanStates = [catalog, 'claude-code', false];
  const mountedClean = mountClientBundle({ states: cleanStates });
  const settingsComp = mountedClean.registered.get('settings.section').component;
  const cleanTree = expandTree(settingsComp({ rpc: async () => catalog, t: (k) => k }));
  const cleanNodes = collectNodes(cleanTree);

  assert.equal(cleanNodes.some((n) => n.props?.className === 'dsh-acp-cmd-bar'), false, 'empty command must hide $ preview box');
  assert.equal(cleanNodes.some((n) => n.props?.className === 'dsh-acp-dirty-bar'), false, 'clean state hides dirty bar');
  assert.equal(cleanNodes.some((n) => JSON.stringify(n.children || []).includes('action.saveRuntime')), false);
  assert.equal(cleanNodes.some((n) => JSON.stringify(n.children || []).includes('action.saveCredentials')), false);
  assert.equal(cleanNodes.some((n) => n.type === 'input'), false, 'auth form must not render raw <input>');
  assert.ok(cleanNodes.some((n) => n.type === 'HostInput' && n.props?.variant === 'form'), 'auth form must use HostInput variant=form');
  assert.ok(cleanNodes.some((n) => n.props?.className === 'dsh-acp-field dsh-acp-field-full'), 'profileDir field must span full grid width');

  const hostButtons = cleanNodes.filter((n) => n.type === 'HostButton');
  assert.ok(hostButtons.length > 0);
  for (const btn of hostButtons) {
    assert.equal(btn.props?.shape, 'pill', 'every button must use capsule pill shape');
  }

  const starBtn = cleanNodes.find((n) => n.props?.className === 'dsh-acp-star-btn');
  assert.ok(starBtn);
  assert.ok(collectNodes(starBtn).some((n) => n.type === 'svg' && n.props?.stroke === 'currentColor'), 'favorite star must be currentColor SVG');
  assert.doesNotMatch(JSON.stringify(cleanTree), /[★☆]/, 'Unicode stars must not appear in rendered settings UI');

  // 4. Dirty state renders SettingsDirtyBar (host primitive when provided, native fallback otherwise), plus cmd-bar when populated and terminal/credentials HostInput
  const cmdAgent = {
    ...baseAgent,
    command: 'claude',
    authFlow: {
      phase: 'waiting',
      interaction: { type: 'terminal', output: 'Enter code:' },
    },
  };
  const dirtyStates = [
    { agents: [cmdAgent] }, // 0: catalog
    'claude-code', // 1: selectedId
    false, // 2: loading
    '', // 3: busyAction
    { error: true, text: 'save failed', seq: 1 }, // 4: banner
    null, // 5: probeAuthAction
    null, // 6: savedFlash
    false, // 7: revealEmail
    false, // 8: copiedUrl
    'api-key', // 9: activeAuthMethod
    { ANTHROPIC_API_KEY: 'sk-edited' }, // 10: credDraft
    { key: '', values: {} }, // 11: flowCredState
    { key: '', value: '' }, // 12: callbackState
    '', // 13: modelQuery
    '', // 14: newModelInput
    { ...init.runtimeDraft, profileDir: '/tmp/edited' }, // 15: runtimeDraft
    '', // 16: terminalDraft
    false, // 17: confirmDelete
    { baseAgentId: 'claude-code', name: '', command: '', showMore: false, registryQuery: '', error: null }, // 18: addModal
    null, // 19: registryAgents
  ];

  const mountedHostDirty = mountClientBundle({
    states: [...dirtyStates],
    extraPrimitives: { SettingsDirtyBar: 'HostSettingsDirtyBar' },
  });
  const dirtyTree = expandTree(mountedHostDirty.registered.get('settings.section').component({ rpc: async () => catalog, t: (k) => k }));
  const dirtyNodes = collectNodes(dirtyTree);
  const cmdBar = dirtyNodes.find((n) => n.props?.className === 'dsh-acp-cmd-bar');
  assert.ok(cmdBar, 'populated command must render $ preview box');
  assert.equal(cmdBar.children.join(''), '$ claude');
  assert.equal(dirtyNodes.some((n) => n.type === 'input'), false, 'terminal auth form must not render raw <input>');
  assert.ok(
    dirtyNodes.some((n) => n.type === 'HostInput' && n.props?.variant === 'form' && n.props?.placeholder === 'login.terminalPh'),
    'terminal auth form must use HostInput variant=form',
  );
  const dirtyBar = dirtyNodes.find((n) => n.type === 'HostSettingsDirtyBar');
  assert.ok(dirtyBar, 'Host SettingsDirtyBar must be wired via primitives');
  assert.equal(dirtyBar.props.dirty, true);
  assert.equal(dirtyBar.props.discardLabel, 'dirty.discard');
  assert.equal(dirtyBar.props.saveLabel, 'dirty.save');

  const showMoreBtn = dirtyNodes.find((n) => typeof n.props?.className === 'string' && n.props.className.includes('dsh-acp-showmore'));
  assert.ok(showMoreBtn);
  assert.equal(showMoreBtn.type, 'HostButton', 'showmore must be HostButton primitive');
  assert.equal(showMoreBtn.props.shape, 'pill');

  const settingsToast = dirtyNodes.find((n) => n.type === 'Toast');
  assert.ok(settingsToast);
  assert.equal(settingsToast.props.tone, 'error');
  assert.equal(settingsToast.props.holdMs, null);

  // Credentials auth flow form also uses HostInput variant=form
  const credsFlowAgent = {
    ...baseAgent,
    authFlow: {
      phase: 'waiting',
      interaction: { type: 'credentials', fields: [{ name: 'token', label: 'Token', secret: true }] },
    },
  };
  const credsFlowStates = [...dirtyStates];
  credsFlowStates[0] = { agents: [credsFlowAgent] };
  const mountedCredsFlow = mountClientBundle({ states: credsFlowStates });
  const credsFlowTree = expandTree(mountedCredsFlow.registered.get('settings.section').component({ rpc: async () => catalog, t: (k) => k }));
  const credsFlowNodes = collectNodes(credsFlowTree);
  assert.equal(credsFlowNodes.some((n) => n.type === 'input'), false, 'credentials auth flow must not render raw <input>');
  assert.ok(credsFlowNodes.some((n) => n.props?.className === 'dsh-acp-dirty-bar'), 'fallback dirty bar must render on standard host');

  // 5. Picker Toast tone/holdMs & star SVG
  const pickerStates = [
    true, 'acp:claude-code', [baseAgent], '', null, false,
    { seq: 1, text: 'switch failed', catalog: false },
    { selection: { provider: 'acp:claude-code', model: 'claude-sonnet-4-6' }, category: { id: 'acp:claude-code', isExternal: true, enabled: true } },
    null, null, null, null,
  ];
  const mountedPicker = mountClientBundle({ states: pickerStates });
  const selector = mountedPicker.registered.get('conversation.input.model').component;
  const wrappedPicker = selector({
    sessionId: 's1',
    available: true,
    directory: { subscribe: () => () => {}, getSnapshot: () => ({ status: 'ready', groups: [], failures: [], pending: null }) },
    load: async () => {},
    select: async () => ({ ok: true }),
    rpc: async () => ({ agents: [] }),
    openAgentSettings: () => true,
    t: (k) => k,
    renderHostOptions: () => [],
  });
  mountedPicker.resetCursor();
  const pickerTree = expandTree(wrappedPicker.type(wrappedPicker.props));
  const pickerNodes = collectNodes(pickerTree);
  const pickerToast = pickerNodes.find((n) => n.type === 'Toast');
  assert.ok(pickerToast);
  assert.equal(pickerToast.props.tone, 'error');
  assert.equal(pickerToast.props.holdMs, null);
  const favSpan = pickerNodes.find((n) => n.props?.className === 'dsh-acp-ms-fav-star');
  assert.ok(favSpan);
  assert.ok(collectNodes(favSpan).some((n) => n.type === 'svg' && n.props?.stroke === 'currentColor'));
  assert.doesNotMatch(JSON.stringify(pickerTree), /[★☆]/);
});

test('dsh-acp locale parity, built-in preset English localization, nav consistency, dirty padding, and compact model toolbar', () => {
  assert.deepEqual(Object.keys(zhLocale).sort(), Object.keys(enLocale).sort(), 'zh and en locale keys must match');
  for (const [key, value] of Object.entries(enLocale)) {
    assert.doesNotMatch(value, /[\u4e00-\u9fff]/, `en locale key "${key}" must not leak Chinese characters`);
  }
  assert.equal(zhLocale.nav, zhLocale['page.title']);
  assert.equal(enLocale.nav, enLocale['page.title']);
  assert.match(enLocale['preset.desc.claude-code'], /OAuth & API Key \/ custom Base URL/);
  assert.ok(zhLocale['models.addPh'].length <= 24, 'zh add-model placeholder stays compact across 1024px and 1440px');
  assert.ok(enLocale['models.addPh'].length <= 28, 'en add-model placeholder stays compact across 1024px and 1440px');

  const baseAgent = {
    id: 'claude-code-2',
    baseAgentId: 'claude-code',
    name: 'Claude Code #2',
    badge: 'Anthropic',
    description: 'Anthropic Claude Code (ACP registry: claude-acp)，支持 Claude OAuth 登录与 API Key / 自定义 Base URL',
    enabled: true,
    allowAsSubagent: false,
    binaryFound: true,
    command: 'claude',
    args: [],
    env: {},
    models: [],
    account: { authenticated: true, availableMethods: [{ id: 'oauth', label: 'OAuth', description: 'Browser' }] },
  };
  const catalog = { agents: [baseAgent] };
  const tEn = (k, vars) => {
    let text = enLocale[k] ?? k;
    for (const [name, val] of Object.entries(vars || {})) text = text.replaceAll(`{${name}}`, val);
    return text;
  };
  const mountedClean = mountClientBundle({ states: [catalog, 'claude-code-2', false] });
  const cleanTree = expandTree(mountedClean.registered.get('settings.section').component({ rpc: async () => catalog, t: tEn }));
  const cleanNodes = collectNodes(cleanTree);
  const cleanDetail = cleanNodes.find((n) => n.props?.className === 'dsh-acp-detail');
  assert.equal(cleanDetail?.props?.['data-dirty'], 'false');
  const cardDesc = cleanNodes.find((n) => n.props?.className === 'dsh-acp-card-desc');
  assert.equal(cardDesc.children.join(''), enLocale['preset.desc.claude-code']);
  assert.doesNotMatch(cardDesc.children.join(''), /[\u4e00-\u9fff]/);

  const init = buildDraftForAgent(baseAgent);
  const dirtyStates = [
    catalog, 'claude-code-2', false, '', null, null, null, false, false, 'oauth',
    init.credDraft, { key: '', values: {} }, { key: '', value: '' }, '', '',
    { ...init.runtimeDraft, envRows: [{ _rowId: 'r1', key: 'API_BASE', value: 'https://example.com' }] },
    '', false, { baseAgentId: 'claude-code', name: '', command: '', showMore: false, registryQuery: '', error: null }, null,
  ];
  const mountedDirty = mountClientBundle({
    states: dirtyStates,
    extraPrimitives: { SettingsDirtyBar: 'HostSettingsDirtyBar' },
  });
  const dirtyTree = expandTree(mountedDirty.registered.get('settings.section').component({ rpc: async () => catalog, t: tEn }));
  const dirtyNodes = collectNodes(dirtyTree);
  const dirtyDetail = dirtyNodes.find((n) => n.props?.className === 'dsh-acp-detail');
  assert.equal(dirtyDetail?.props?.['data-dirty'], 'true');
  assert.ok(dirtyNodes.some((n) => n.type === 'HostSettingsDirtyBar' && n.props?.dirty === true));

  assert.match(SETTINGS_CSS, /\.dsh-acp-detail\[data-dirty="true"\]\s*\{[^}]*padding-bottom:\s*64px/);
  assert.match(SETTINGS_CSS, /\.dsh-acp-env-row\s*\{[^}]*scroll-margin-bottom:\s*88px/);
  assert.match(SETTINGS_CSS, /\.dsh-acp-models-toolbar\s*\{[^}]*display:\s*grid/);
});
