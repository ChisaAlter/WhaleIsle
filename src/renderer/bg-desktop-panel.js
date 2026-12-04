(function () {
  'use strict';

  /**
   * @typedef {{
   *   platform: string,
   *   binaryAvailable: boolean,
   *   enabled: boolean,
   *   supported: boolean,
   *   unsupportedReason: string,
   *   phase: string,
   *   authMode: string,
   *   windowMode: string,
   *   childSessionId: number | null,
   *   hostLocked: boolean,
   *   lastError: string,
   *   precheck: {
   *     osVersion: string,
   *     productTypeName: string,
   *     skuSupported: boolean,
   *     childSessionsEnabled: boolean,
   *     termServiceState: string,
   *     authPackage: string,
   *     samName: string,
   *     passwordLikelyRequired: boolean,
   *     reasons: string[],
   *   } | null,
   *   events: { at: string, level: string, code: string, message: string }[],
   * }} BgDesktopSnapshot
   * @typedef {{
   *   getState: () => Promise<BgDesktopSnapshot>,
   *   sendCommand: (payload: Record<string, unknown>) => Promise<{ ok?: boolean, error?: string, snapshot?: BgDesktopSnapshot }>,
   *   close: () => void,
   *   onState: (listener: (snapshot: BgDesktopSnapshot) => void) => () => void,
   *   onTheme: (listener: (theme: { scheme?: string }) => void) => () => void,
   * }} PanelBridge
   */

  const bridge = /** @type {PanelBridge | undefined} */ (
    /** @type {any} */ (window).dshBgDesktopPanel
  );
  if (!bridge) return;

  const PHASE_LABELS = {
    unsupported: '不可用',
    idle: '待命',
    enabling: '正在启用',
    starting: '连接中',
    ready: '运行中',
    stopping: '正在停止',
    error: '异常',
  };

  /** @param {string} id @returns {HTMLElement | null} */
  const el = (id) => document.getElementById(id);

  /** @type {BgDesktopSnapshot | null} */
  let latest = null;
  let busy = false;

  /** @param {{ scheme?: string } | null | undefined} theme */
  function applyTheme(theme) {
    const dark = !(theme && theme.scheme === 'light');
    document.documentElement.toggleAttribute('data-ds-dark-theme', dark);
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    document.body?.toggleAttribute('data-ds-dark-theme', dark);
  }

  /** @param {HTMLElement} list @param {string} term @param {string} value */
  function appendFact(list, term, value) {
    const dt = document.createElement('dt');
    dt.textContent = term;
    const dd = document.createElement('dd');
    dd.textContent = value;
    list.append(dt, dd);
  }

  /** @param {BgDesktopSnapshot} snap */
  function renderPrecheck(snap) {
    const facts = el('precheck-facts');
    if (facts) {
      facts.replaceChildren();
      const pre = snap.precheck;
      if (!pre) {
        appendFact(facts, '环境状态', snap.supported ? '尚未执行检测' : snap.unsupportedReason);
      } else {
        appendFact(facts, '系统版本', `${pre.osVersion} (${pre.productTypeName || 'Unknown'})`);
        appendFact(facts, 'Child Session', pre.childSessionsEnabled ? '已启用' : '未启用');
        appendFact(facts, 'TermService', pre.termServiceState || '未知');
        appendFact(facts, '当前登录包', `${pre.samName || '-'} / ${pre.authPackage || '-'}`);
        appendFact(facts, '密码要求判断', pre.passwordLikelyRequired ? '需要输入电脑登录密码' : '可尝试免密 SSO');
      }
    }

    const reasons = el('reason-list');
    if (reasons) {
      reasons.replaceChildren();
      const list = snap.precheck ? snap.precheck.reasons : [];
      reasons.hidden = list.length === 0;
      for (const item of list) {
        const li = document.createElement('li');
        li.textContent = item;
        reasons.append(li);
      }
    }
  }

  /** @param {BgDesktopSnapshot} snap */
  function renderEvents(snap) {
    const eventList = el('event-list');
    if (!eventList) return;
    eventList.replaceChildren();
    const entries = snap.events.slice().reverse();
    if (entries.length === 0) {
      const li = document.createElement('li');
      li.className = 'event-item';
      li.textContent = '暂无运行事件。';
      eventList.append(li);
      return;
    }
    for (const entry of entries) {
      const li = document.createElement('li');
      li.className = 'event-item';
      li.dataset.level = entry.level;
      const timeText = entry.at.length >= 19 ? entry.at.slice(11, 19) : entry.at;
      li.textContent = `[${timeText}] ${entry.message}`;
      eventList.append(li);
    }
  }

  /** @param {BgDesktopSnapshot} snap */
  function renderControls(snap) {
    const running = snap.phase === 'starting' || snap.phase === 'ready' || snap.phase === 'stopping';
    const childEnabled = snap.precheck ? snap.precheck.childSessionsEnabled : true;
    const setDisabled = (/** @type {string} */ id, /** @type {boolean} */ disabled) => {
      const btn = el(id);
      if (btn instanceof HTMLButtonElement) btn.disabled = disabled;
    };

    setDisabled('btn-precheck', busy || !snap.supported);
    setDisabled('btn-enable', busy || !snap.supported || snap.phase === 'enabling');
    setDisabled('btn-restore', busy || !snap.supported);
    setDisabled('btn-start', busy || !snap.supported || running || !childEnabled);
    setDisabled('btn-stop', busy || !running);
    setDisabled('btn-vis-pip', busy || snap.phase !== 'ready');
    setDisabled('btn-vis-normal', busy || snap.phase !== 'ready');
    setDisabled('btn-vis-hidden', busy || snap.phase !== 'ready');
    setDisabled('btn-focus', busy || snap.phase !== 'ready');
  }

  /** @param {BgDesktopSnapshot} snap */
  function render(snap) {
    latest = snap;
    const badge = el('phase-badge');
    if (badge) {
      badge.dataset.phase = snap.phase;
      badge.textContent = PHASE_LABELS[/** @type {keyof typeof PHASE_LABELS} */ (snap.phase)] || snap.phase;
    }

    const errorBanner = el('error-banner');
    if (errorBanner) {
      const msg = snap.supported ? snap.lastError : snap.unsupportedReason;
      errorBanner.hidden = !msg;
      errorBanner.textContent = msg;
    }

    const meta = el('session-meta');
    if (meta) {
      const parts = [];
      if (snap.childSessionId !== null) parts.push(`Session ${snap.childSessionId}`);
      parts.push(`窗口模式: ${snap.windowMode}`);
      if (snap.hostLocked) parts.push('宿主已锁屏');
      meta.textContent = parts.join(' | ');
    }

    const authSelect = el('auth-select');
    if (authSelect instanceof HTMLSelectElement && snap.authMode) {
      authSelect.value = snap.authMode;
    }

    renderPrecheck(snap);
    renderEvents(snap);
    renderControls(snap);
  }

  /** @param {Record<string, unknown>} payload */
  async function send(payload) {
    if (!bridge || busy) return;
    busy = true;
    if (latest) render(latest);
    try {
      const res = await bridge.sendCommand(payload);
      if (res && res.snapshot) render(res.snapshot);
    } finally {
      busy = false;
      if (latest) render(latest);
    }
  }

  el('btn-precheck')?.addEventListener('click', () => { void send({ action: 'precheck' }); });
  el('btn-enable')?.addEventListener('click', () => {
    const chkMin = el('chk-suppress-min');
    const chkTs = el('chk-allow-ts');
    void send({
      action: 'enable',
      suppressMinimized: chkMin instanceof HTMLInputElement ? chkMin.checked : true,
      allowTsConnections: chkTs instanceof HTMLInputElement ? chkTs.checked : false,
    });
  });
  el('btn-restore')?.addEventListener('click', () => { void send({ action: 'restore' }); });
  el('btn-start')?.addEventListener('click', () => {
    const sel = el('auth-select');
    const authMode = sel instanceof HTMLSelectElement ? sel.value : 'credui';
    void send({ action: 'start', authMode, windowMode: 'pip' });
  });
  el('btn-stop')?.addEventListener('click', () => { void send({ action: 'stop' }); });
  el('btn-vis-pip')?.addEventListener('click', () => { void send({ action: 'set_visibility', windowMode: 'pip' }); });
  el('btn-vis-normal')?.addEventListener('click', () => { void send({ action: 'set_visibility', windowMode: 'normal' }); });
  el('btn-vis-hidden')?.addEventListener('click', () => { void send({ action: 'set_visibility', windowMode: 'hidden' }); });
  el('btn-focus')?.addEventListener('click', () => { void send({ action: 'focus' }); });

  bridge.onTheme(applyTheme);
  bridge.onState(render);
  void bridge.getState().then(render);
})();
