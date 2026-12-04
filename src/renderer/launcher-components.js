'use strict';

// Components panel module (lane C, refactor plan §5.0/§5.2). Lane A's
// launcher.html owns the <section id="panel-components"> container and the
// <script src="launcher-components.js"> tag; this file owns everything inside
// the container and mounts via window.__launcherComponents.mount(el, shell).
// Mounting twice is harmless — the second call just re-renders the list.
(function () {
  const { h, mount: mountNodes } = (typeof module !== 'undefined' && module.exports)
    ? require('../shared/dom')
    : window.whaleDom;
  const state = {
    el: /** @type {HTMLElement | null} */ (null),
    shell: /** @type {any} */ (null),
    unsubscribe: /** @type {(() => void) | null} */ (null),
    pending: new Map(),
    rows: new Map(),
    list: /** @type {HTMLElement | null} */ (null),
    homeEl: /** @type {HTMLElement | null} */ (null),
    homeList: /** @type {HTMLElement | null} */ (null),
    refreshing: /** @type {Promise<void> | null} */ (null),
    queuedRefresh: /** @type {any} */ (null),
    // A failed action stays on its component row until the next action or explicit refresh.
    failures: new Map(),
    dismissBound: false,
    hasLoadedList: false,
  };

  const badge = (text, variant) => h('span', { class: `badge${variant ? ` ${variant}` : ''}` }, text);
  const STATE_LABELS = { available: '可安装', installed: '已安装', stopped: '已停止', running: '运行中', error: '异常', unsupported: '暂不支持' };
  const STATE_VARIANTS = /** @type {Record<string, string>} */ ({ running: 'green', error: 'red', unsupported: 'warn', stopped: 'neutral', available: 'neutral', installed: 'neutral' });
  const OWNERSHIP_LABELS = /** @type {Record<string, string>} */ ({ external: '复用本机', 'external-ui-companion': '伴生界面', 'managed-shared-config': '托管 · 共享配置', managed: '托管' });
  const KIND_LABELS = { service: ['服务', 'amber'], tool: ['工具', ''] };
  /** @type {Record<string, string>} */
  const PHASE_LABELS = {
    check: '正在检查更新', download: '正在下载组件', copy: '正在拷贝组件文件', verify: '正在校验组件',
    switch: '正在切换版本', spawn: '正在启动进程', wait: '正在等待组件就绪', stop: '正在停止进程',
    remove: '正在移除组件', retry: '进程退出，准备重启', done: '完成', error: '失败',
  };
  const isExternalOwnership = (/** @type {any} */ row) => row?.ownership === 'external' || row?.ownership === 'external-ui-companion';
  const stateLabel = (/** @type {any} */ row) => (row?.state === 'stopped' && (isExternalOwnership(row) || row?.enabled === false) ? '已停用' : (STATE_LABELS[row?.state] || row?.state || '未知'));
  const ownershipBadge = (/** @type {any} */ row) => (OWNERSHIP_LABELS[row?.ownership] ? h('span', { class: 'comp-ownership' }, OWNERSHIP_LABELS[row.ownership]) : null);
  function stateBadge(row) {
    const label = stateLabel(row);
    const variant = STATE_VARIANTS[row.state] || '';
    if (!row.message) return badge(label, variant);
    return h('button', {
      type: 'button',
      class: `badge comp-state-details${variant ? ` ${variant}` : ''}`,
      dataset: { compInfo: row.id },
      'aria-label': `${row.name || row.id}${label}，查看状态详情`,
      title: '查看状态详情',
    }, label);
  }
  const kindBadge = (row) => {
    const kind = KIND_LABELS[row.kind] || (row.kind ? [row.kind, ''] : null);
    return kind ? badge(kind[0], kind[1]) : null;
  };
  const iconGlyph = (row) => (String(row.name || row.id || '?').trim()[0] || '?').toUpperCase();

  function rowMeta(row) {
    const bits = [];
    if (row.description) {
      bits.push(row.description);
    }
    if (row.state !== 'unsupported') bits.push(`v${row.version || '?'}`);
    if (row.installedVersion && row.installedVersion !== row.version) {
      bits.push(`已装 v${row.installedVersion}`);
    }
    return bits.join(' · ');
  }

  function rowDetail(row) {
    const bits = [];
    if (row.updateAvailable) {
      bits.push(`有更新 v${row.latest || row.version}`);
    }
    return bits.length ? bits.join(' · ') : '';
  }

  function failureLine(row) {
    const failure = state.failures.get(row.id)
      || (row.state === 'error' && row.message ? row.message : '');
    return failure
      ? h('p', { class: 'comp-failure', dataset: { compFailure: '' }, role: 'status' }, `操作未完成：${failure}`)
      : null;
  }

  /** @param {any} row */
  function rowCapabilities(row) {
    const caps = row?.capabilities;
    if (caps && typeof caps === 'object') return caps;
    const isRunning = row.state === 'running';
    const isInstalled = Boolean(row.installedVersion || (row.state && row.state !== 'available' && row.state !== 'unsupported'));
    return {
      canInstall: row.state === 'available',
      canStart: isInstalled && !isRunning,
      canStop: isInstalled && isRunning,
      canOpen: Boolean(row.configurable && isRunning),
      canUpdate: Boolean(row.updateAvailable),
      canRollback: Boolean(row.previousVersion),
      canUninstall: isInstalled,
      canDeleteData: false,
    };
  }

  /** @param {any} row @param {'list' | 'home'} surface */
  function startButtonLabel(row, surface) {
    if (row?.actionLabels?.start) return row.actionLabels.start;
    if (row?.state === 'error') return '重试启动';
    return surface === 'home' ? '开启' : '启动';
  }

  /** @param {any} row @param {'list' | 'home'} surface */
  function stopButtonLabel(row, surface) {
    if (row?.actionLabels?.stop) return row.actionLabels.stop;
    return surface === 'home' ? '关闭' : '停止';
  }

  /** @param {any} row @param {any[]} items */
  function buildManagePopover(row, items) {
    const menuId = `comp-manage-menu-${String(row.id).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const btnId = `${menuId}-btn`;
    return h('div', { class: 'comp-manage-wrap', dataset: { compManage: row.id } },
      h('button', {
        type: 'button',
        id: btnId,
        class: 'ghost small comp-manage-trigger',
        dataset: { compManageBtn: row.id },
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        'aria-controls': menuId,
        'aria-label': `管理${row.name || row.id}`,
      },
      '管理',
      h('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' },
        h('path', { d: 'm4 6 4 4 4-4', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3' }))),
      h('div', { id: menuId, class: 'comp-manage-menu', role: 'menu', 'aria-labelledby': btnId, hidden: true },
        h('span', { class: 'row-meta' }, `当前 v${row.installedVersion || row.version}`),
        ...items));
  }

  function rowActions(row) {
    const buttons = [];
    const btn = (action, label, cls, extra = {}) => h('button', {
      type: 'button',
      class: cls ? `${cls} small` : 'small',
      dataset: { compAction: action, compId: row.id },
      ...extra,
    }, label);
    const menuItem = (/** @type {string} */ action, /** @type {string} */ label, cls = '') => h('button', {
      type: 'button',
      class: cls ? `${cls} comp-manage-item` : 'comp-manage-item',
      role: 'menuitem',
      tabIndex: -1,
      dataset: { compAction: action, compId: row.id },
    }, label);
    if (row.state === 'unsupported') return buttons;
    const caps = rowCapabilities(row);
    if (caps.canInstall) {
      buttons.push(btn('install', '安装', 'primary'));
      return buttons;
    }
    const running = row.state === 'running';
    if (running && caps.canOpen) {
      buttons.push(btn('open', '打开设置', 'primary'));
    }
    if (running && caps.canStop) {
      buttons.push(btn('stop', stopButtonLabel(row, 'list'), 'ghost'));
    } else if (!running && caps.canStart) {
      buttons.push(btn('start', startButtonLabel(row, 'list'), 'primary'));
    }
    if (caps.canUpdate) {
      buttons.push(btn('update', isExternalOwnership(row) ? '在线更新' : `更新至 v${row.latest || row.version}`, 'ghost'));
    }
    const management = [];
    if (caps.canRollback && row.previousVersion) {
      management.push(menuItem('rollback', `回滚至 v${row.previousVersion}`));
    }
    if (caps.canUninstall) {
      management.push(menuItem('uninstall', '卸载', 'danger'));
    }
    if (management.length) {
      buttons.push(buildManagePopover(row, management));
    }
    return buttons;
  }

  /** @param {any[]} rows */
  function pruneResolvedFailures(rows) {
    const byId = new Set(rows.map((r) => r.id));
    for (const id of [...state.failures.keys()]) {
      if (!byId.has(id)) state.failures.delete(id);
    }
  }

  function renderRows(payload) {
    const validPayload = Boolean(payload && Array.isArray(payload.components));
    const rows = validPayload ? payload.components : [];
    if (validPayload) {
      state.hasLoadedList = true;
      pruneResolvedFailures(rows);
    }
    const changed = rows.filter(row => state.rows.has(row.id)
      && state.rows.get(row.id).state !== row.state
      && !state.failures.has(row.id));
    if (changed.length) {
      const status = document.getElementById('component-status');
      if (status) status.textContent = changed.map(row => `${row.name || row.id}：${stateLabel(row)}`).join('；');
    }
    state.rows = new Map(rows.map((row) => [row.id, row]));
    renderHomeRows(rows);
    const badgeNode = document.getElementById('tab-badge-components');
    if (badgeNode && state.hasLoadedList) {
      const count = rows.filter(row => row.updateAvailable || row.state === 'error').length;
      badgeNode.hidden = count === 0;
      badgeNode.textContent = count ? String(count) : '';
    }
    const host = state.list;
    if (!host) {
      return;
    }
    if (!rows.length) {
      mountNodes(host, h('li', {}, h('span', { class: 'row-meta' }, '暂无可安装的组件。')));
      return;
    }
    mountNodes(host, ...rows.map((row) => {
      const marks = [
        kindBadge(row),
        row.source === 'official' ? badge('官方组件', 'blue') : (row.source === 'bundled' ? badge('内置', 'blue') : null),
        ownershipBadge(row),
        row.updateAvailable ? badge('可更新') : null,
        row.orphan ? badge('目录外组件', 'warn') : null,
      ];
      const detail = rowDetail(row);
      return h('li', { class: 'comp-row', dataset: { compRow: row.id } },
        h('div', { class: 'row-main' },
          componentIcon(row),
          h('div', { class: 'comp-copy' },
            h('div', { class: 'row-title' }, `${row.name || row.id} `, ...marks),
            h('div', { class: 'row-meta' }, rowMeta(row)),
            detail ? h('div', { class: 'row-meta' }, detail) : null,
            failureLine(row))),
        h('div', { class: 'comp-status' },
          stateBadge(row),
          h('div', { class: 'row-actions' }, ...rowActions(row))));
    }));
    bindActions(host);
    syncPendingButtons();
  }

  function componentIcon(row) {
    return row.source === 'official'
      ? h('img', { class: 'comp-icon comp-brand', src: '../../assets/whale-head.png', alt: row.name || 'Magpie', width: '36', height: '36' })
      : h('span', { class: 'comp-icon', 'aria-hidden': 'true' }, iconGlyph(row));
  }

  function closestManageWrap(/** @type {any} */ target) {
    const el = target && typeof target.closest === 'function' ? target : target?.parentElement;
    return el && typeof el.closest === 'function' ? el.closest('.comp-manage-wrap') : null;
  }
  const manageTrigger = (/** @type {any} */ wrap) => wrap?.querySelector?.('[data-comp-manage-btn]') || null;
  const manageMenu = (/** @type {any} */ wrap) => wrap?.querySelector?.('.comp-manage-menu') || null;
  function isManageMenuOpen(/** @type {any} */ wrap) {
    const trigger = manageTrigger(wrap);
    const menu = manageMenu(wrap);
    return Boolean(trigger && menu && !menu.hidden && trigger.getAttribute('aria-expanded') === 'true');
  }
  function shouldFlipMenuUp(/** @type {any} */ wrap, /** @type {any} */ menu) {
    const menuRect = menu.getBoundingClientRect?.();
    const wrapRect = wrap.getBoundingClientRect?.();
    const vh = window.innerHeight || document.documentElement?.clientHeight || 0;
    return Boolean(menuRect && wrapRect && vh > 0 && menuRect.height > 0 && menuRect.bottom > vh - 12 && wrapRect.top > menuRect.height + 12);
  }
  function setManageMenuOpen(/** @type {any} */ wrap, /** @type {boolean} */ open) {
    const trigger = manageTrigger(wrap);
    const menu = manageMenu(wrap);
    if (!trigger || !menu) return;
    if (!open) {
      menu.hidden = true;
      menu.classList?.remove?.('is-up');
      trigger.setAttribute('aria-expanded', 'false');
      return;
    }
    closeManageMenus(wrap);
    menu.classList?.remove?.('is-up');
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    if (shouldFlipMenuUp(wrap, menu)) menu.classList?.add?.('is-up');
  }
  function closeManageMenus(/** @type {any} */ except = null) {
    const list = /** @type {any} */ (state.list);
    if (!list) return;
    list.querySelectorAll('.comp-manage-wrap').forEach((/** @type {any} */ wrap) => {
      if (wrap !== except && isManageMenuOpen(wrap)) setManageMenuOpen(wrap, false);
    });
  }
  function focusMenuItem(/** @type {any} */ wrap, /** @type {number} */ step) {
    const menu = manageMenu(wrap);
    if (!menu) return;
    const items = [...menu.querySelectorAll('[role="menuitem"]')].filter((/** @type {any} */ item) => !item.disabled);
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement);
    const nextIdx = idx < 0 ? (step < 0 ? items.length - 1 : 0) : (idx + step + items.length) % items.length;
    items[nextIdx]?.focus?.();
  }
  function handleManageKeydown(/** @type {any} */ event) {
    const activeWrap = closestManageWrap(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!activeWrap || !isManageMenuOpen(activeWrap)) return;
      event.preventDefault();
      focusMenuItem(activeWrap, event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key !== 'Escape') return;
    const confirm = document.getElementById('app-confirm');
    if (confirm && !confirm.hidden) return;
    const list = /** @type {any} */ (state.list);
    const openWraps = list ? [...list.querySelectorAll('.comp-manage-wrap')].filter(isManageMenuOpen) : [];
    if (!openWraps.length) return;
    const visible = !(/** @type {any} */ (state.el))?.hidden;
    closeManageMenus();
    if (visible) {
      event.preventDefault();
      if (activeWrap && openWraps.includes(activeWrap)) manageTrigger(activeWrap)?.focus?.();
    }
  }
  function bindManageMenuDismiss() {
    if (state.dismissBound) return;
    state.dismissBound = true;
    const onOutside = (/** @type {Event} */ event) => closeManageMenus(closestManageWrap(event.target));
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('click', onOutside);
    document.addEventListener('keydown', handleManageKeydown);
  }
  function bindActions(host) {
    host.querySelectorAll('[data-comp-action]').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.closest?.('.comp-manage-menu')) closeManageMenus();
        void runAction(button.dataset.compAction, button.dataset.compId, button);
      });
    });
    host.querySelectorAll('[data-comp-info]').forEach((button) => {
      button.addEventListener('click', () => {
        const row = state.rows.get(button.dataset.compInfo);
        if (row?.message) void window.appNotice({ title: `${row.name || row.id}状态`, body: errorText(row.message, '无法读取组件状态'), holdMs: 0 });
      });
    });
    host.querySelectorAll('.comp-manage-wrap').forEach((/** @type {any} */ wrap) => {
      const trigger = manageTrigger(wrap);
      trigger?.addEventListener('click', () => setManageMenuOpen(wrap, !isManageMenuOpen(wrap)));
      trigger?.addEventListener('keydown', (/** @type {KeyboardEvent} */ event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        event.stopPropagation();
        if (!isManageMenuOpen(wrap)) setManageMenuOpen(wrap, true);
        focusMenuItem(wrap, event.key === 'ArrowDown' ? 1 : -1);
      });
    });
  }

  function renderHomeRows(rows) {
    if (!state.homeEl || !state.homeList) return;
    const installed = rows.filter((row) => row.installedVersion || isExternalOwnership(row));
    state.homeEl.hidden = installed.length === 0;
    mountNodes(state.homeList, ...installed.map(row => {
      const caps = rowCapabilities(row);
      const running = row.state === 'running';
      const name = row.name || row.id;
      const control = (running && caps.canStop) || (!running && caps.canStart)
        ? h('button', {
          type: 'button',
          class: `${running ? 'ghost' : 'primary'} small`,
          dataset: { compAction: running ? 'stop' : 'start', compId: row.id },
          'aria-label': `${running ? stopButtonLabel(row, 'home') : startButtonLabel(row, 'home')} ${name}`,
        }, row.actionLabels ? (running ? stopButtonLabel(row, 'home') : startButtonLabel(row, 'home')) : `${running ? '关闭' : '开启'}${name}`)
        : null;
      const settings = caps.canOpen && running
        ? h('button', { type: 'button', class: `${control ? 'ghost' : 'primary'} small`, dataset: { compAction: 'open', compId: row.id } }, '打开设置')
        : null;
      return h('article', { class: 'home-component', dataset: { compRow: row.id } },
        h('div', { class: 'home-component-head' },
          row.source === 'official' ? null : componentIcon(row),
          h('div', { class: 'comp-copy' },
            h('h4', {}, name),
            h('span', { class: 'row-meta' }, row.installedVersion ? `v${row.installedVersion}` : '外部运行中')),
          ownershipBadge(row),
          stateBadge(row)),
        h('p', { class: 'home-component-description' }, row.description || 'Wisle 扩展组件'),
        failureLine(row),
        h('div', { class: 'home-component-controls' }, control, settings));
    }));
    bindActions(state.homeList);
    syncPendingButtons();
  }

  function errorText(error, fallback) {
    return window.dshdErrText(error, fallback);
  }

  /** @param {any} control @param {boolean} isActive @param {any} pending */
  function applyPendingControl(control, isActive, pending) {
    const restore = pending.restoreButtons.get(control);
    if (isActive) {
      if (restore) restore.update(pending.label, buttonLabel(pending.label));
      else pending.restoreButtons.set(control, window.launcherButtonBusy(control, pending.label, buttonLabel(pending.label)));
      return;
    }
    if (!restore) {
      const disabled = control.disabled;
      control.disabled = true;
      pending.restoreButtons.set(control, () => { control.disabled = disabled; });
    }
  }

  function syncPendingButtons() {
    for (const [id, pending] of state.pending) {
      for (const [button, restore] of pending.restoreButtons) {
        if (!button.isConnected) {
          restore();
          pending.restoreButtons.delete(button);
        }
      }
      const escId = CSS.escape(id);
      const isMenuAction = pending.action === 'uninstall' || pending.action === 'rollback';
      for (const host of [state.el, state.homeEl]) {
        if (!host) continue;
        host.querySelectorAll(`[data-comp-id="${escId}"]`).forEach((/** @type {any} */ button) => {
          applyPendingControl(button, button.dataset.compAction === pending.action, pending);
        });
        host.querySelectorAll(`[data-comp-manage-btn="${escId}"]`).forEach((/** @type {any} */ trigger) => {
          applyPendingControl(trigger, isMenuAction, pending);
        });
      }
    }
  }

  // The button keeps a short form of the phase ("正在下载组件 42%：…" →
  // "下载中 42%"); the full sentence stays in the status line and aria-label.
  function buttonLabel(text) {
    const head = String(text).split('：')[0];
    if (head === PHASE_LABELS.done || head === PHASE_LABELS.error) return head;
    const percent = head.match(/\d+%/)?.[0];
    const base = head.startsWith('正在') ? `${head.slice(2, 4)}中` : head.replace(/\s*\d+%$/, '').split('，').at(-1);
    return percent ? `${base.replace(/中$/, '')} ${percent}` : `${base.replace(/…$/, '')}…`;
  }

  function progressText(payload) {
    const label = PHASE_LABELS[payload?.phase] || payload?.phase || '处理中';
    const detail = payload?.message || '';
    const percent = payload?.percent === undefined || payload.phase === 'done' || payload.phase === 'error'
      ? ''
      : ` ${payload.percent}%`;
    return `${label}${percent}${detail ? `：${detail}` : ''}`;
  }

  // A list that cannot be read is reported where the list would be, not in a
  // floating notice.
  function showListFailure(message) {
    const text = `组件列表读取失败：${message}`;
    const status = document.getElementById('component-status');
    if (status) status.textContent = text;
    if (state.list && !state.rows.size) {
      mountNodes(state.list, h('li', {},
        h('span', { class: 'comp-failure', dataset: { compFailure: '' }, role: 'status' }, text)));
    } else if (state.rows.size > 0 && typeof window.appNotice === 'function') {
      void window.appNotice({ title: '刷新组件失败', body: text, tone: 'error', holdMs: undefined });
    }
  }

  /**
   * @param {boolean} [checkUpdates]
   * @param {boolean} [notifyError]
   * @param {(() => void) | undefined} [onBeforeRender]
   * @param {(() => void) | undefined} [onAfterRender]
   */
  function enqueueRefresh(checkUpdates, notifyError, onBeforeRender, onAfterRender) {
    if (!state.queuedRefresh) {
      state.queuedRefresh = {
        checkUpdates: Boolean(checkUpdates),
        notifyError: Boolean(notifyError),
        beforeRender: [],
        afterRender: [],
        waiters: [],
        restoreButton: null,
      };
    } else {
      state.queuedRefresh.checkUpdates = state.queuedRefresh.checkUpdates || Boolean(checkUpdates);
      state.queuedRefresh.notifyError = state.queuedRefresh.notifyError || Boolean(notifyError);
    }
    if (checkUpdates && !state.queuedRefresh.restoreButton) {
      const button = /** @type {HTMLButtonElement | null | undefined} */ (state.el?.querySelector('[data-comp-refresh]'));
      if (button && !button.disabled) {
        state.queuedRefresh.restoreButton = window.launcherButtonBusy(button, '正在刷新组件…');
      }
    }
    if (typeof onBeforeRender === 'function') state.queuedRefresh.beforeRender.push(onBeforeRender);
    if (typeof onAfterRender === 'function') state.queuedRefresh.afterRender.push(onAfterRender);
    return new Promise((resolve) => {
      state.queuedRefresh.waiters.push(resolve);
    });
  }

  /** @param {Function[]} list */
  function runRefreshCallbacks(list) {
    for (const fn of list) {
      try {
        fn();
      } catch {
        // Callback errors must not abort remaining refresh cleanup.
      }
    }
  }

  /**
   * @param {boolean} [checkUpdates]
   * @param {boolean} [notifyError]
   * @param {() => void} [onBeforeRender]
   * @param {() => void} [onAfterRender]
   */
  function refresh(checkUpdates = false, notifyError = true, onBeforeRender = undefined, onAfterRender = undefined) {
    if (!state.shell || typeof state.shell.componentsList !== 'function') {
      try {
        onBeforeRender?.();
      } finally {
        onAfterRender?.();
      }
      return Promise.resolve();
    }
    if (state.refreshing) {
      return enqueueRefresh(checkUpdates, notifyError, onBeforeRender, onAfterRender);
    }
    const runCycle = async (/** @type {any} */ initialOpts) => {
      let current = initialOpts;
      while (current) {
        const button = /** @type {HTMLButtonElement | null | undefined} */ (state.el?.querySelector('[data-comp-refresh]'));
        const restore = current.restoreButton
          || (button && !button.disabled ? window.launcherButtonBusy(button, '正在刷新组件…') : () => {});
        try {
          const payload = await state.shell.componentsList(current.checkUpdates ? { refresh: true } : undefined);
          runRefreshCallbacks(current.beforeRender);
          if (current.checkUpdates) state.failures.clear();
          renderRows(payload);
          runRefreshCallbacks(current.afterRender);
        } catch (error) {
          runRefreshCallbacks(current.beforeRender);
          if (current.notifyError) showListFailure(errorText(error, '无法读取组件列表'));
          runRefreshCallbacks(current.afterRender);
        } finally {
          restore();
          runRefreshCallbacks(current.waiters);
        }
        const next = state.queuedRefresh;
        state.queuedRefresh = null;
        current = next;
      }
    };
    state.refreshing = runCycle({
      checkUpdates: Boolean(checkUpdates),
      notifyError: Boolean(notifyError),
      beforeRender: typeof onBeforeRender === 'function' ? [onBeforeRender] : [],
      afterRender: typeof onAfterRender === 'function' ? [onAfterRender] : [],
      waiters: [],
      restoreButton: null,
    }).finally(() => {
      state.refreshing = null;
    });
    return state.refreshing;
  }

  const ACTION_METHODS = {
    open: 'componentsOpen', install: 'componentsInstall', start: 'componentsStart', stop: 'componentsStop',
    update: 'componentsUpdate', rollback: 'componentsRollback', uninstall: 'componentsUninstall',
  };
  const ACTION_ERRORS = {
    'invalid-id': '组件 id 无效。', 'unknown-component': '组件目录中没有这个组件。', 'unknown-version': '没有该版本可供安装。',
    'already-installed': '组件已安装，请使用更新。', 'not-installed': '组件未安装。', 'spawn-failed': '组件进程启动失败。',
    'early-exit': '组件启动后立即退出，详见组件日志。', 'payload-missing': '组件负载缺失，请重新安装。',
    'no-newer-version': '已是最新版本。', 'nothing-to-rollback': '没有可回滚的版本。',
    'rollback-payload-missing': '回滚版本已被清理，无法回滚。', busy: '该组件有操作进行中。',
  };
  const ACTION_LOADING = {
    open: '正在打开组件设置…', install: '正在安装组件…', start: '正在启动组件…', stop: '正在停止组件…',
    update: '正在更新组件…', rollback: '正在回滚组件…', uninstall: '正在卸载组件…',
  };

  function canRestoreActionFocus(button, host) {
    if (!host?.checkVisibility() || !document.getElementById('app-confirm').hidden) return false;
    const active = document.activeElement;
    return active === button || active === document.body || active === document.documentElement
      || Boolean(active?.closest('#app-confirm'));
  }

  function restoreActionFocus(button, host, action, id) {
    if (!canRestoreActionFocus(button, host)) return;
    const isVisibleControl = (/** @type {any} */ control) => Boolean(
      control && !control.disabled && control.checkVisibility()
      && (!control.closest('.comp-manage-menu') || !control.closest('.comp-manage-menu').hidden),
    );
    const buttons = /** @type {any[]} */ ([...host.querySelectorAll(`[data-comp-id="${CSS.escape(id)}"]`)]
      .filter(isVisibleControl));
    const exact = buttons.find(control => control.dataset.compAction === action);
    if (exact) {
      exact.focus();
      return;
    }
    if (action === 'rollback' || action === 'uninstall') {
      const trigger = host.querySelector(`[data-comp-row="${CSS.escape(id)}"] [data-comp-manage-btn]`);
      if (trigger && trigger.checkVisibility()) {
        trigger.focus();
        return;
      }
    }
    const target = buttons[0] || host.querySelector('[data-comp-refresh]');
    if (target && isVisibleControl(target)) target.focus();
  }

  /**
   * @param {string} id
   * @param {string} name
   * @param {any} row
   * @param {any} caps
   * @param {any} pending
   */
  async function promptUninstall(id, name, row, caps, pending) {
    const shell = /** @type {any} */ (state.shell);
    const info = typeof shell?.componentsUninstallInfo === 'function'
      ? (await shell.componentsUninstallInfo(id) || {})
      : {};
    pending.label = '等待确认卸载…';
    syncPendingButtons();
    const sharedNote = info.sharedConfig ? '本机共享配置 ~/.config/magpie 将完整保留。' : '';
    const channelNote = row?.source === 'official' ? `桌面端的 ${name} 渠道会移除，聊天记录和其他渠道会保留。` : '';
    const defaultNote = info.defaultModel ? `当前默认模型使用 ${name}，卸载后需要重新选择默认模型。` : '';
    const ok = await window.appConfirm({
      title: `卸载组件「${name}」`,
      body: `将停止并删除组件「${name}」及其程序文件，其配置数据会保留。${channelNote}${sharedNote}${defaultNote}`,
      confirmText: '卸载',
      danger: true,
    });
    if (!ok) return { cancelled: true, argument: id };
    if (!caps.canDeleteData) return { cancelled: false, argument: id };
    const removeData = await window.appConfirm({
      title: `是否同时删除 ${name} 配置？`,
      body: `删除会清除 ${name} 的供应商密钥、账户和用量数据。保留后重新安装可继续使用。`,
      confirmText: '删除配置', cancelText: '保留配置', danger: true,
    });
    return { cancelled: false, argument: { id, removeData } };
  }

  /**
   * @param {any} action
   * @param {string} id
   * @param {string} name
   * @param {any} row
   * @param {any} pending
   */
  async function confirmComponentAction(action, id, name, row, pending) {
    if (typeof window.appConfirm !== 'function') return { cancelled: false, argument: id };
    if (action === 'uninstall') {
      return promptUninstall(id, name, row, row ? rowCapabilities(row) : {}, pending);
    }
    if (action === 'rollback') {
      const ok = await window.appConfirm({
        title: `回滚组件「${name}」`,
        body: `将把组件「${name}」回滚到上一个版本${row?.previousVersion ? `（v${row.previousVersion}）` : ''}，当前进程会先停止。`,
        confirmText: '回滚',
      });
      return { cancelled: !ok, argument: id };
    }
    return { cancelled: false, argument: id };
  }

  const setComponentStatusText = (/** @type {string} */ text) => {
    const status = document.getElementById('component-status');
    if (status) status.textContent = text;
  };
  async function invokeComponentAction(/** @type {any} */ shell, /** @type {string} */ method, /** @type {any} */ argument, /** @type {string} */ action) {
    try {
      const result = await shell[method](argument);
      if (result && result.ok === false) {
        const detail = typeof result.message === 'string' ? result.message.trim() : '';
        const generic = ACTION_ERRORS[result.error] || '';
        return { failure: detail && detail !== result.error ? detail : (generic || errorText(result, '操作失败')), completionMessage: '' };
      }
      return { failure: '', completionMessage: result?.message || '' };
    } catch (error) {
      return { failure: errorText(error, action === 'uninstall' ? '无法卸载组件' : '操作失败'), completionMessage: '' };
    }
  }

  /** @param {any} action @param {string} id @param {any} button */
  async function runAction(action, id, button) {
    const shell = /** @type {any} */ (state.shell);
    const method = ACTION_METHODS[action];
    if (!method || typeof shell?.[method] !== 'function' || state.pending.has(id)) return;
    const row = state.rows.get(id);
    const name = row?.name || id;
    const focusHost = state.homeEl?.contains(button) ? state.homeEl : state.el;
    const pending = {
      action,
      label: action === 'uninstall' && typeof shell.componentsUninstallInfo === 'function'
        ? `正在读取${name}状态…` : ACTION_LOADING[action],
      restoreButtons: new Map(),
    };
    state.pending.set(id, pending);
    syncPendingButtons();
    let res = { failure: '', completionMessage: '' };
    let cancelled = false;
    try {
      const conf = await confirmComponentAction(action, id, name, row, pending);
      if (conf.cancelled) {
        cancelled = true;
        return;
      }
      state.failures.delete(id);
      pending.label = ACTION_LOADING[action];
      setComponentStatusText(`${name}：${pending.label}`);
      syncPendingButtons();
      res = await invokeComponentAction(shell, method, conf.argument, action);
    } catch (error) {
      res = { failure: errorText(error, action === 'uninstall' ? '无法卸载组件' : '操作失败'), completionMessage: '' };
    } finally {
      if (res.failure) state.failures.set(id, res.failure);
      const restoreFocus = canRestoreActionFocus(button, focusHost);
      let released = false;
      const releasePending = () => {
        if (released) return;
        released = true;
        pending.restoreButtons.forEach(restore => restore());
        state.pending.delete(id);
      };
      let focusRestored = false;
      const finishFocus = () => {
        if (focusRestored) return;
        focusRestored = true;
        if (restoreFocus) restoreActionFocus(button, focusHost, action, id);
      };
      if (cancelled) {
        releasePending();
        finishFocus();
      } else {
        try {
          await refresh(false, !res.failure, releasePending, finishFocus);
        } finally {
          releasePending();
          finishFocus();
        }
      }
    }
    if (res.failure) setComponentStatusText(`${name}操作未完成：${res.failure}`);
    else if (res.completionMessage) void window.appNotice({ title: `${name}操作结果`, body: res.completionMessage });
  }

  function onProgress(payload) {
    if (!payload?.id) return;
    const pending = state.pending.get(payload.id);
    if (pending) {
      const text = progressText(payload);
      setComponentStatusText(`${state.rows.get(payload.id)?.name || payload.id}：${text}`);
      pending.label = text;
      syncPendingButtons();
    } else if (payload.phase === 'done' || payload.phase === 'error') {
      void refresh();
    }
  }
  function mount(el, shell) {
    if (!el) return;
    if (state.el === el && state.shell === shell) { void refresh(); return; }
    state.el = el;
    connect(shell);
    mountNodes(el,
      h('header', { class: 'page-head' },
        h('h2', {}, '组件'),
        h('span', { class: 'head-line row-meta', dataset: { compRoute: '' }, hidden: true }, '当前线路 ', h('b', { class: 'cur-line' }))),
      h('p', { class: 'lede lede-block' }, '按需安装独立工具与服务。Magpie 可复用本机实例或由启动器托管更新，并自动接入桌面端的模型渠道。'),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'ghost', dataset: { compRefresh: '' } }, '刷新')),
      h('ul', { class: 'list', dataset: { compList: '' } }));
    state.list = el.querySelector('[data-comp-list]');
    bindManageMenuDismiss();
    el.querySelector('[data-comp-refresh]').addEventListener('click', () => void refresh(true));
    void refresh();
  }
  function connect(shell) {
    if (state.shell === shell) return;
    state.unsubscribe?.();
    state.shell = shell || null;
    state.unsubscribe = state.shell?.onComponentsProgress?.(onProgress) || null;
  }
  function mountHome(el, shell) {
    state.homeEl = el;
    state.homeList = el?.querySelector('#home-components-list') || null;
    connect(shell);
  }
  function badgeCount() {
    if (!state.hasLoadedList) return null;
    return [...state.rows.values()].filter((row) => row && (row.updateAvailable || row.state === 'error')).length;
  }
  window.__launcherComponents = { mount, mountHome, refresh, badgeCount };
})();
