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
import { PICKER_CSS } from '../client-src/styles-picker.js';
import { injectCss } from '../client-src/styles.js';

const bundleSource = fs.readFileSync(new URL('../client/client.js', import.meta.url), 'utf8');

function mountClientBundle({ states = [], effects = [] } = {}) {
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
