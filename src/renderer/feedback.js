'use strict';

// Shell surfaces use the same floating feedback contract as ui-primitives Toast.
(function () {
  const { h, mount } = (typeof module !== 'undefined' && module.exports)
    ? require('../shared/dom')
    : window.whaleDom;

  let stack;
  let placementFrame = 0;
  /** @type {MutationObserver | undefined} */
  let cardObserver;
  const observedNodes = new WeakSet();

  /**
   * @param {Element | null | undefined} el
   * @param {MutationObserverInit} options
   */
  function observeMutation(el, options) {
    if (!el || typeof MutationObserver !== 'function' || observedNodes.has(el)) return;
    if (!cardObserver) {
      cardObserver = new MutationObserver(schedulePlacement);
    }
    observedNodes.add(el);
    cardObserver.observe(el, options);
  }

  function schedulePlacement() {
    if (placementFrame) return;
    placementFrame = requestAnimationFrame(() => {
      placementFrame = 0;
      placeStack();
    });
  }

  // Keep the bottom-right feedback stack bounded inside the viewport without
  // overriding CSS bottom/right docking.
  function placeStack() {
    if (!stack) return;
    stack.style.removeProperty('left');
    stack.style.removeProperty('top');
    stack.style.removeProperty('width');
    const hasPane = Boolean(stack.querySelector('.shell-feedback-pane:not([hidden])'));
    const maxHeight = hasPane
      ? Math.max(0, innerHeight - 64)
      : Math.max(0, Math.min(Math.round(innerHeight * 0.42), innerHeight - 96));
    stack.style.maxHeight = maxHeight + 'px';
  }

  function host() {
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'shell-feedback-stack';
      stack.className = 'shell-feedback-stack';
      document.body.append(stack);
      new ResizeObserver(schedulePlacement).observe(stack);
      // Observe only the stack, modal mask, and top-level panel switches — never
      // the full document.body subtree (avoids re-layout work on long lists).
      observeMutation(stack, { childList: true });
      const confirmEl = document.getElementById('app-confirm');
      if (confirmEl) observeMutation(confirmEl, { attributes: true, attributeFilter: ['hidden'] });
      document.querySelectorAll('.panel').forEach((panel) => {
        observeMutation(panel, { attributes: true, attributeFilter: ['hidden', 'class'] });
      });
      window.addEventListener('resize', schedulePlacement);
      document.addEventListener('toggle', schedulePlacement, true);
    }
    return stack;
  }

  function closeButton(label, close) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'shell-feedback-close';
    button.setAttribute('aria-label', label);
    mount(button, h('svg', { viewBox: '0 0 16 16', width: '16', height: '16', 'aria-hidden': 'true' },
      h('path', { d: 'm4 4 8 8M12 4l-8 8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round' })));
    button.addEventListener('click', close);
    return button;
  }

  /**
   * @param {string} tone
   * @returns {HTMLSpanElement | null}
   */
  function createNoticeIcon(tone) {
    if (tone === 'success') {
      const icon = document.createElement('span');
      icon.className = 'shell-feedback-icon shell-feedback-success';
      mount(icon, h('svg', { viewBox: '0 0 16 16', width: '14', height: '14', 'aria-hidden': 'true' },
        h('circle', { cx: '8', cy: '8', r: '6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5' }),
        h('path', { d: 'm5 8 2 2 4-4', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })));
      return icon;
    }
    if (tone === 'error' || tone === 'warning') {
      const icon = document.createElement('span');
      icon.className = `shell-feedback-icon ${tone === 'error' ? 'shell-feedback-error' : 'shell-feedback-warning'}`;
      mount(icon, h('svg', { viewBox: '0 0 16 16', width: '14', height: '14', 'aria-hidden': 'true' },
        h('circle', { cx: '8', cy: '8', r: '6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5' }),
        h('path', { d: 'M8 5v3.5M8 10.9h.01', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round' })));
      return icon;
    }
    const icon = document.createElement('span');
    icon.className = 'shell-feedback-icon shell-feedback-info';
    mount(icon, h('svg', { viewBox: '0 0 16 16', width: '14', height: '14', 'aria-hidden': 'true' },
      h('circle', { cx: '8', cy: '8', r: '6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5' }),
      h('path', { d: 'M8 7.5v3.5M8 5.1h.01', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round' })));
    return icon;
  }

  /**
   * @param {number | null | undefined} holdMs
   * @param {string} tone
   * @param {Array<unknown>} actions
   * @returns {number}
   */
  function resolveNoticeHold(holdMs, tone, actions) {
    if (holdMs === null || holdMs === 0) return 0;
    if (typeof holdMs === 'number' && Number.isFinite(holdMs) && holdMs > 0) return holdMs;
    return tone === 'error' || actions.length ? 6000 : 3000;
  }

  // Every notice fades on its own unless the caller explicitly requests a
  // persistent notice (`holdMs: null` or `holdMs: 0`); failures and notices
  // with actions hold longer.
  /**
   * @param {{ title?: string, body: string, tone?: string, holdMs?: number | null, actions?: Array<{ label: string, onClick: () => void }> }} options
   */
  function notice({ title = '', body, tone = 'info', holdMs, actions = [] }) {
    if (!body) return { close() {} };
    const hold = resolveNoticeHold(holdMs, tone, actions);
    const persistent = hold === 0;
    const node = document.createElement('div');
    node.className = 'shell-feedback-toast';
    node.dataset.tone = tone;
    node.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    const icon = createNoticeIcon(tone);
    if (icon) node.append(icon);
    const text = document.createElement('span');
    text.className = 'shell-feedback-text';
    text.textContent = title && title !== '提示' ? title + '：' + body : body;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const close = () => { clearTimeout(timer); node.remove(); };
    node.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); close(); }
    });
    node.append(text);
    if (actions.length) {
      const actionGroup = document.createElement('span');
      actionGroup.className = 'shell-feedback-actions';
      for (const action of actions) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'shell-feedback-action';
        button.textContent = action.label;
        button.addEventListener('click', action.onClick);
        actionGroup.append(button);
      }
      node.append(actionGroup);
    }
    if (persistent) node.append(closeButton('关闭提示', close));
    host().append(node);
    if (!persistent) {
      node.style.setProperty('--dsh-toast-hold', hold + 'ms');
      node.classList.add('shell-feedback-transient');
      timer = setTimeout(close, hold + 1000);
    }
    schedulePlacement();
    return { close };
  }

  // Closing a live progress panel keeps a floating entry to its state and cancel action.
  /**
   * @param {HTMLElement} node
   * @param {{ title?: string, panel?: string | HTMLElement | null }} [options]
   */
  function mountProgress(node, { title = '操作进度', panel = undefined } = {}) {
    const resolvedPanel = panel === undefined
      ? (node.id === 'home-update'
        ? node.closest('.panel')
        : (node.dataset?.feedbackPanel ? document.getElementById(node.dataset.feedbackPanel) : null))
      : (typeof panel === 'string' ? document.getElementById(panel) : panel);
    const ownerPanel = /** @type {HTMLElement | null} */ (resolvedPanel);
    const wrapper = document.createElement('section');
    wrapper.className = 'shell-feedback-task';
    wrapper.hidden = true;
    node.classList.add('shell-feedback-pane');
    node.setAttribute('role', 'status');
    const summary = document.createElement('button');
    summary.type = 'button';
    summary.className = 'shell-feedback-task-summary';
    summary.hidden = true;
    let shown = false;
    let pending = false;
    let dismissed = false;
    let dismissedAfterCompletion = false;
    const isPanelVisible = () => !ownerPanel || (!ownerPanel.hidden && ownerPanel.classList.contains('is-active'));
    const syncVisibility = () => {
      const visible = shown && !dismissedAfterCompletion && isPanelVisible();
      wrapper.hidden = !visible;
      node.hidden = !visible || dismissed;
      summary.hidden = !visible || !dismissed;
    };
    const dismiss = () => {
      dismissed = true;
      dismissedAfterCompletion = !pending;
      syncVisibility();
      schedulePlacement();
    };
    const close = closeButton('关闭进度提示', dismiss);
    wrapper.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); dismiss(); }
    });
    close.classList.add('shell-feedback-pane-close');
    node.append(close);
    summary.addEventListener('click', () => {
      dismissed = false;
      dismissedAfterCompletion = false;
      syncVisibility();
      schedulePlacement();
    });
    wrapper.append(node, summary);
    host().append(wrapper);
    observeMutation(wrapper, { attributes: true, attributeFilter: ['hidden'] });
    observeMutation(node, { attributes: true, attributeFilter: ['hidden'] });
    observeMutation(summary, { attributes: true, attributeFilter: ['hidden'] });
    let panelObserver = null;
    if (ownerPanel && typeof MutationObserver === 'function') {
      observeMutation(ownerPanel, { attributes: true, attributeFilter: ['hidden', 'class'] });
      panelObserver = new MutationObserver(() => {
        syncVisibility();
        schedulePlacement();
      });
      panelObserver.observe(ownerPanel, { attributes: true, attributeFilter: ['hidden', 'class'] });
    }
    return {
      show({ reset = false, active = true, label = title } = {}) {
        shown = true;
        pending = active;
        node.setAttribute('aria-busy', active ? 'true' : 'false');
        if (reset) {
          dismissed = false;
          dismissedAfterCompletion = false;
        }
        summary.textContent = '查看' + label;
        summary.setAttribute('aria-busy', active ? 'true' : 'false');
        syncVisibility();
        schedulePlacement();
      },
      hide() {
        shown = false;
        syncVisibility();
        schedulePlacement();
      },
      sync: syncVisibility,
      dispose() {
        panelObserver?.disconnect();
        wrapper.remove();
        schedulePlacement();
      },
    };
  }

  // A pending action reports on the button that started it: the caption keeps
  // its place but turns transparent, and a spinner and short label are drawn
  // over the whole button, so neither the button nor its neighbours move.
  function setButtonLabel(button, label, busy) {
    button.querySelector(':scope > .shell-button-overlay')?.remove();
    const overlay = document.createElement('span');
    overlay.className = 'shell-button-overlay';
    const text = document.createElement('span');
    text.className = 'shell-button-label';
    const track = document.createElement('span');
    track.className = 'shell-button-label-text';
    text.append(track);
    if (busy) {
      const spinner = document.createElement('span');
      spinner.className = 'shell-button-spinner';
      spinner.setAttribute('aria-hidden', 'true');
      overlay.append(spinner);
    }
    overlay.append(text);
    button.append(overlay);
    const measure = () => {
      const distance = Math.max(0, track.scrollWidth - text.clientWidth);
      text.style.setProperty('--shell-button-scroll-distance', `${-distance}px`);
      text.style.setProperty('--shell-button-scroll-duration', `${Math.max(3600, distance / 24 * 2000 + 1600)}ms`);
      text.classList.toggle('is-scrolling', text.clientWidth > 0 && distance > 1);
    };
    const update = value => {
      if (track.textContent !== value) track.textContent = value;
      measure();
    };
    update(label);
    // Hidden component controls are measured again when their tab is shown.
    const observer = new ResizeObserver(measure);
    observer.observe(text);
    button.dataset.buttonLabel = busy ? 'busy' : 'done';
    const restore = () => {
      observer.disconnect();
      overlay.remove();
      if (!button.querySelector(':scope > .shell-button-overlay')) delete button.dataset.buttonLabel;
    };
    // Keep the text node and its animation alive across progress updates.
    restore.update = update;
    return restore;
  }

  function buttonBusy(button, label) {
    return setButtonLabel(button, label, true);
  }

  // A finished action that needs no follow-up says so on its own button.
  function buttonDone(button, label, holdMs = 1800) {
    const restore = setButtonLabel(button, label, false);
    const timer = setTimeout(restore, holdMs);
    return () => { clearTimeout(timer); restore(); };
  }

  window.shellFeedback = { notice, mountProgress, buttonBusy, buttonDone };
})();
