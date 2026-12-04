(() => {
  /**
   * @typedef {'hidden' | 'visible' | 'starring' | 'success' | 'error'} StarPromptPhase
   * @typedef {'direct' | 'browser'} StarPromptMode
   * @typedef {'zh' | 'en'} StarPromptLocale
   * @typedef {'' | 'auth-failed' | 'request-failed'} StarPromptErrorCode
   * @typedef {'star' | 'open-browser' | 'snooze'} StarPromptActionType
   * @typedef {{
   *   visible: boolean,
   *   phase: StarPromptPhase,
   *   mode: StarPromptMode,
   *   locale: StarPromptLocale,
   *   errorCode: StarPromptErrorCode,
   * }} StarPromptView
   * @typedef {{
   *   reportStarPromptActivity?: () => void,
   *   getStarPromptState?: () => Promise<StarPromptView>,
   *   starPromptAction?: (payload: { type: StarPromptActionType }) => Promise<StarPromptView>,
   *   onStarPromptChanged?: (cb: (view: StarPromptView) => void) => (() => void) | void,
   * }} StarPromptShellApi
   * @typedef {Window & typeof globalThis & {
   *   whaleDom?: import('../shared/dom.js'),
   *   shell?: StarPromptShellApi,
   *   __dshStarPromptBound?: boolean,
   *   __dshStarPromptEnsure?: () => void,
   * }} StarPromptWindow
   */

  const win = /** @type {StarPromptWindow} */ (/** @type {unknown} */ (window));
  const whaleDom = win.whaleDom;
  if (!whaleDom || typeof whaleDom.h !== 'function' || typeof whaleDom.mount !== 'function') {
    return { ready: false };
  }
  const { h, mount } = whaleDom;

  if (win.__dshStarPromptBound) {
    if (typeof win.__dshStarPromptEnsure === 'function') {
      win.__dshStarPromptEnsure();
    }
    return { ready: true, reinjected: true };
  }
  win.__dshStarPromptBound = true;

  const STYLE_ID = 'dshd-star-prompt-style';
  const CARD_ID = 'dshd-star-prompt-card';
  const AVATAR_SRC = '/whale-isle-head.png';
  const ACTIVITY_THROTTLE_MS = 500;
  const EXIT_DURATION_MS = 160;
  const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];

  const COPY = {
    zh: {
      title: '给 Wisle 点颗 Star',
      invite: '你的支持会帮助更多开发者发现这个项目。',
      starBtn: '一键点 Star',
      starringBtn: '点亮中…',
      browserBtn: '前往 GitHub 点 Star',
      laterBtn: '稍后再说',
      closeLabel: '关闭',
      successText: '已感谢支持，Star 成功！',
      errors: {
        'auth-failed': '授权不足，请前往 GitHub 页面点 Star',
        'request-failed': '请求失败，请前往 GitHub 页面点 Star',
      },
    },
    en: {
      title: 'Star Wisle',
      invite: 'Your star helps more developers discover the project.',
      starBtn: 'Star on GitHub',
      starringBtn: 'Starring…',
      browserBtn: 'Open GitHub to Star',
      laterBtn: 'Later',
      closeLabel: 'Close',
      successText: 'Thank you for starring!',
      errors: {
        'auth-failed': 'Authorization failed. Open GitHub to star.',
        'request-failed': 'Request failed. Open GitHub to star.',
      },
    },
  };

  /** @type {StarPromptView} */
  let currentView = {
    visible: false,
    phase: 'hidden',
    mode: 'direct',
    locale: 'zh',
    errorCode: '',
  };
  let lastActivityAt = -1;
  let hideTimer = 0;
  let pendingAction = false;
  let hasAuthoritativeUpdate = false;

  const iconClose = () => h('svg', {
    viewBox: '0 0 12 12',
    width: '12',
    height: '12',
    'aria-hidden': 'true',
  }, h('path', {
    d: 'M3 3l6 6M9 3L3 9',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.35',
    'stroke-linecap': 'round',
  }));

  const iconStar = () => h('svg', {
    viewBox: '0 0 16 16',
    width: '14',
    height: '14',
    'aria-hidden': 'true',
  }, h('path', {
    d: 'M8 1.6l1.95 3.95 4.36.63-3.15 3.07.74 4.34L8 11.54l-3.9 2.05.74-4.34L1.69 6.18l4.36-.63L8 1.6z',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.35',
    'stroke-linejoin': 'round',
  }));

  const iconStarFilled = () => h('svg', {
    viewBox: '0 0 16 16',
    width: '11',
    height: '11',
    'aria-hidden': 'true',
  }, h('path', {
    d: 'M8 1.6l1.95 3.95 4.36.63-3.15 3.07.74 4.34L8 11.54l-3.9 2.05.74-4.34L1.69 6.18l4.36-.63L8 1.6z',
    fill: 'currentColor',
  }));

  const iconCheck = () => h('svg', {
    viewBox: '0 0 16 16',
    width: '16',
    height: '16',
    'aria-hidden': 'true',
  }, h('path', {
    d: 'M3.5 8.3l3 3 6-6.3',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.7',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  }));

  /**
   * @param {Partial<StarPromptView> | null | undefined} raw
   * @returns {StarPromptView}
   */
  function normalizeView(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const phase = src.phase === 'visible'
      || src.phase === 'starring'
      || src.phase === 'success'
      || src.phase === 'error'
      ? src.phase
      : 'hidden';
    return {
      visible: Boolean(src.visible) && phase !== 'hidden',
      phase,
      mode: src.mode === 'browser' ? 'browser' : 'direct',
      locale: src.locale === 'en' ? 'en' : 'zh',
      errorCode: src.errorCode === 'auth-failed' || src.errorCode === 'request-failed'
        ? src.errorCode
        : '',
    };
  }

  /**
   * @param {StarPromptView} a
   * @param {StarPromptView} b
   * @returns {boolean}
   */
  function sameView(a, b) {
    return a.visible === b.visible
      && a.phase === b.phase
      && a.mode === b.mode
      && a.locale === b.locale
      && a.errorCode === b.errorCode;
  }

  /** @returns {boolean} */
  function isReducedMotion() {
    if (document.documentElement.hasAttribute('data-dsh-minimal')) {
      return true;
    }
    if (typeof win.matchMedia === 'function') {
      return Boolean(win.matchMedia('(prefers-reduced-motion: reduce)')?.matches);
    }
    return false;
  }

  function ensureStyle() {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement('style');
      style.id = STYLE_ID;
      document.documentElement.appendChild(style);
    }
    const css = `
      @keyframes dshd-star-prompt-in {
        from {
          opacity: 0;
          transform: translateY(var(--ds-motion-distance-popover, 4px));
        }
      }
      @keyframes dshd-star-prompt-spin {
        to {
          transform: rotate(360deg);
        }
      }
      #${CARD_ID} {
        position: fixed;
        right: 20px;
        bottom: 20px;
        z-index: 2147483645;
        box-sizing: border-box;
        width: 308px;
        max-width: calc(100vw - 40px);
        padding: 20px 18px 14px;
        border-radius: var(--dsw-radius-xl, 20px);
        background: var(--dsw-alias-bg-layer-2, rgb(255, 255, 255));
        backdrop-filter: var(--dsw-menu-backdrop-filter, none);
        border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
        box-shadow: var(--dsw-shadow-lv3, 0 0 1px 0 rgba(0, 0, 0, 0.2), 0 0 4px 0 rgba(0, 0, 0, 0.02), 0 12px 32px 0 rgba(0, 0, 0, 0.08));
        overflow: hidden;
        text-align: center;
        color: var(--dsw-alias-label-primary, rgb(15, 17, 21));
        font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif);
        pointer-events: auto;
        -webkit-app-region: no-drag;
        opacity: 1;
        transform: none;
        animation: dshd-star-prompt-in var(--ds-motion-duration-popover, 160ms) var(--ds-ease-in-out, cubic-bezier(0.4, 0, 0.2, 1));
        transition:
          opacity var(--ds-motion-duration-popover, 160ms) var(--ds-ease-in-out, cubic-bezier(0.4, 0, 0.2, 1)),
          transform var(--ds-motion-duration-popover, 160ms) var(--ds-ease-in-out, cubic-bezier(0.4, 0, 0.2, 1));
      }
      #${CARD_ID}[data-state='closed'] {
        opacity: 0;
        transform: translateY(var(--ds-motion-distance-popover, 4px));
        pointer-events: none;
      }
      html[data-dsh-minimal] #${CARD_ID} {
        backdrop-filter: none;
        animation: none;
        transition: none;
      }
      html[data-dsh-minimal] #${CARD_ID} .dshd-sp-glow {
        display: none;
      }
      html[data-dsh-minimal] #${CARD_ID} .dshd-sp-spinner {
        animation: none;
      }
      @media (prefers-reduced-motion: reduce) {
        #${CARD_ID},
        #${CARD_ID} .dshd-sp-spinner {
          animation: none;
          transition: none;
        }
      }
      #${CARD_ID} .dshd-sp-glow {
        position: absolute;
        left: 50%;
        top: -36px;
        width: 220px;
        height: 92px;
        transform: translateX(-50%);
        background: radial-gradient(closest-side, color-mix(in srgb, var(--dsw-alias-state-business-primary, rgb(65, 118, 230)) 16%, transparent), transparent);
        pointer-events: none;
      }
      #${CARD_ID} .dshd-sp-avatar-wrap {
        position: relative;
        display: inline-flex;
        margin-top: 2px;
        z-index: 1;
      }
      #${CARD_ID} .dshd-sp-avatar {
        display: block;
        width: 44px;
        height: 44px;
        object-fit: contain;
      }
      #${CARD_ID} .dshd-sp-star-chip {
        position: absolute;
        right: -4px;
        bottom: -2px;
        width: 18px;
        height: 18px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: var(--dsw-alias-bg-layer-2, rgb(255, 255, 255));
        border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
        color: var(--dsw-static-amber-400, rgb(247, 173, 49));
        box-shadow: var(--dsw-shadow-lv2, 0 2px 8px 0 rgba(0, 0, 0, 0.04));
      }
      #${CARD_ID} .dshd-sp-title {
        position: relative;
        z-index: 1;
        margin: 8px 0 0;
        font-size: 16px;
        line-height: 24px;
        font-weight: 600;
        color: var(--dsw-alias-label-primary, rgb(15, 17, 21));
      }
      #${CARD_ID} .dshd-sp-body {
        position: relative;
        z-index: 1;
        margin: 4px 0 0;
        font-size: 12px;
        line-height: 18px;
        color: var(--dsw-alias-label-secondary, rgb(97, 102, 107));
      }
      #${CARD_ID} .dshd-sp-error {
        position: relative;
        z-index: 1;
        margin: 8px 0 0;
        font-size: 12px;
        line-height: 18px;
        color: var(--dsw-alias-state-error-primary, rgb(236, 19, 19));
      }
      #${CARD_ID} .dshd-sp-success {
        position: relative;
        z-index: 1;
        min-height: 164px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 10px;
        font-size: 15px;
        line-height: 22px;
        font-weight: 600;
        color: var(--dsw-alias-label-primary, rgb(15, 17, 21));
      }
      #${CARD_ID} .dshd-sp-success-icon {
        width: 32px;
        height: 32px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: color-mix(in srgb, var(--dsw-alias-state-success-primary, rgb(34, 197, 94)) 14%, transparent);
        color: var(--dsw-alias-state-success-primary, rgb(34, 197, 94));
        flex-shrink: 0;
      }
      #${CARD_ID} button {
        box-sizing: border-box;
        font-family: inherit;
        cursor: pointer;
        -webkit-app-region: no-drag;
      }
      #${CARD_ID} button:focus-visible {
        outline: 2px solid var(--dsw-alias-border-focus, var(--dsw-static-deepseek-500, rgb(65, 118, 230)));
        outline-offset: 2px;
      }
      #${CARD_ID} .dshd-sp-close {
        position: absolute;
        top: 10px;
        right: 10px;
        z-index: 2;
        width: 24px;
        height: 24px;
        padding: 0;
        border: 0;
        border-radius: var(--dsw-radius-sm, 8px);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: transparent;
        color: var(--dsw-alias-label-tertiary, rgb(129, 133, 140));
        flex-shrink: 0;
        transition:
          background var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, cubic-bezier(0.4, 0, 0.2, 1)),
          color var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, cubic-bezier(0.4, 0, 0.2, 1));
      }
      #${CARD_ID} .dshd-sp-close:hover {
        background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
        color: var(--dsw-alias-label-primary, rgb(15, 17, 21));
      }
      #${CARD_ID} .dshd-sp-primary {
        position: relative;
        z-index: 1;
        margin-top: 14px;
        width: 100%;
        height: 36px;
        padding: 0 16px;
        border: 0;
        border-radius: var(--dsw-radius-button, 18px);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        background: var(--dsw-alias-button-primary-fill, rgb(15, 17, 21));
        color: var(--dsw-alias-label-primary-foreground, rgb(255, 255, 255));
        font-size: 14px;
        line-height: 22px;
        font-weight: 500;
        white-space: nowrap;
        transition:
          background var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, cubic-bezier(0.4, 0, 0.2, 1)),
          opacity var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, cubic-bezier(0.4, 0, 0.2, 1));
      }
      #${CARD_ID} .dshd-sp-primary:hover:not(:disabled) {
        background: var(--dsw-alias-button-primary-hover, rgb(67, 69, 74));
      }
      #${CARD_ID} .dshd-sp-primary:hover:not(:disabled) .dshd-sp-primary-icon {
        color: var(--dsw-static-amber-400, rgb(247, 173, 49));
      }
      #${CARD_ID} .dshd-sp-primary:disabled {
        opacity: 0.75;
        cursor: default;
      }
      #${CARD_ID} .dshd-sp-primary-icon {
        display: inline-flex;
        flex-shrink: 0;
        transition: color var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, cubic-bezier(0.4, 0, 0.2, 1));
      }
      #${CARD_ID} .dshd-sp-spinner {
        width: 14px;
        height: 14px;
        border-radius: 999px;
        border: 1.6px solid currentColor;
        border-right-color: transparent;
        display: inline-block;
        flex-shrink: 0;
        animation: dshd-star-prompt-spin 0.7s linear infinite;
      }
      #${CARD_ID} .dshd-sp-sublinks {
        position: relative;
        z-index: 1;
        margin-top: 8px;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      #${CARD_ID} .dshd-sp-ghost {
        height: 26px;
        padding: 0 10px;
        border: 0;
        border-radius: var(--dsw-radius-sm, 8px);
        background: transparent;
        color: var(--dsw-alias-label-tertiary, rgb(129, 133, 140));
        font-size: 12px;
        line-height: 18px;
        font-weight: 400;
        white-space: nowrap;
        transition:
          background var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, cubic-bezier(0.4, 0, 0.2, 1)),
          color var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, cubic-bezier(0.4, 0, 0.2, 1));
      }
      #${CARD_ID} .dshd-sp-ghost:hover {
        background: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
        color: var(--dsw-alias-label-primary, rgb(15, 17, 21));
      }
    `;
    if (style.textContent !== css) {
      style.textContent = css;
    }
  }

  /** @param {StarPromptActionType} type */
  function dispatchAction(type) {
    const api = win.shell;
    if (!api || typeof api.starPromptAction !== 'function') {
      return;
    }
    pendingAction = true;
    Promise.resolve(api.starPromptAction({ type }))
      .then((nextView) => {
        pendingAction = false;
        if (nextView && typeof nextView === 'object') {
          hasAuthoritativeUpdate = true;
          applyView(nextView);
        }
      })
      .catch((error) => {
        pendingAction = false;
        console.warn('[src/main/star-prompt-inject.js] starPromptAction failed', error);
      });
  }

  /** @param {Event} event */
  function handleCardClick(event) {
    const target = /** @type {Element | null} */ (event.target);
    const button = target && typeof target.closest === 'function'
      ? target.closest('[data-star-action]')
      : null;
    if (!button || button.hasAttribute('disabled')) {
      return;
    }
    if (pendingAction || currentView.phase === 'starring') {
      return;
    }
    const action = /** @type {StarPromptActionType | null} */ (button.getAttribute('data-star-action'));
    if (action === 'star' || action === 'open-browser' || action === 'snooze') {
      dispatchAction(action);
    }
  }

  /** @returns {Element} */
  function ensureCardHost() {
    const container = document.body || document.documentElement;
    let card = document.getElementById(CARD_ID);
    if (!card) {
      card = document.createElement('section');
      card.id = CARD_ID;
      card.setAttribute('role', 'region');
      card.setAttribute('aria-live', 'polite');
      card.addEventListener('click', handleCardClick);
      container.appendChild(card);
    } else if (card.parentNode !== container) {
      container.appendChild(card);
    }
    return card;
  }

  /**
   * @param {StarPromptView} view
   * @returns {import('../shared/dom.js').WhaleDomChild[]}
   */
  function buildCardChildren(view) {
    const copy = COPY[view.locale];
    if (view.phase === 'success') {
      return [
        h('div', { class: 'dshd-sp-glow', 'aria-hidden': 'true' }),
        h('div', { class: 'dshd-sp-success' },
          h('span', { class: 'dshd-sp-success-icon' }, iconCheck()),
          h('span', null, copy.successText)),
      ];
    }

    const isStarring = view.phase === 'starring';
    const isBrowserFallback = view.mode === 'browser' || view.phase === 'error';
    const primaryAction = isBrowserFallback ? 'open-browser' : 'star';
    const primaryLabel = isStarring
      ? copy.starringBtn
      : (isBrowserFallback ? copy.browserBtn : copy.starBtn);
    const showSecondary = view.phase === 'visible' || view.phase === 'error';
    const errorMessage = view.phase === 'error'
      ? (copy.errors[view.errorCode || 'request-failed'] || copy.errors['request-failed'])
      : '';

    return [
      h('div', { class: 'dshd-sp-glow', 'aria-hidden': 'true' }),
      showSecondary
        ? h('button', {
          type: 'button',
          class: 'dshd-sp-close',
          'data-star-action': 'snooze',
          'aria-label': copy.closeLabel,
          title: copy.closeLabel,
        }, iconClose())
        : null,
      h('div', { class: 'dshd-sp-avatar-wrap' },
        h('img', {
          class: 'dshd-sp-avatar',
          src: AVATAR_SRC,
          width: '44',
          height: '44',
          alt: '',
          'aria-hidden': 'true',
        }),
        h('span', { class: 'dshd-sp-star-chip', 'aria-hidden': 'true' }, iconStarFilled())),
      h('h2', { class: 'dshd-sp-title' }, copy.title),
      h('p', { class: 'dshd-sp-body' }, copy.invite),
      errorMessage ? h('p', { class: 'dshd-sp-error', role: 'alert' }, errorMessage) : null,
      h('button', {
        type: 'button',
        class: 'dshd-sp-primary',
        'data-star-action': primaryAction,
        disabled: isStarring,
        'aria-busy': isStarring ? 'true' : null,
      },
      isStarring
        ? h('span', { class: 'dshd-sp-spinner', 'aria-hidden': 'true' })
        : h('span', { class: 'dshd-sp-primary-icon', 'aria-hidden': 'true' }, iconStar()),
      h('span', null, primaryLabel)),
      showSecondary
        ? h('div', { class: 'dshd-sp-sublinks' },
          h('button', {
            type: 'button',
            class: 'dshd-sp-ghost',
            'data-star-action': 'snooze',
          }, copy.laterBtn))
        : null,
    ];
  }

  /** @param {StarPromptView} view */
  function renderView(view) {
    ensureStyle();
    if (!view.visible) {
      const existing = document.getElementById(CARD_ID);
      if (!existing) {
        return;
      }
      if (isReducedMotion()) {
        win.clearTimeout(hideTimer);
        hideTimer = 0;
        existing.remove();
        return;
      }
      existing.setAttribute('data-state', 'closed');
      existing.setAttribute('aria-hidden', 'true');
      if (!hideTimer) {
        hideTimer = win.setTimeout(() => {
          hideTimer = 0;
          if (!currentView.visible) {
            document.getElementById(CARD_ID)?.remove();
          }
        }, EXIT_DURATION_MS);
      }
      return;
    }

    if (hideTimer) {
      win.clearTimeout(hideTimer);
      hideTimer = 0;
    }
    const card = ensureCardHost();
    const copy = COPY[view.locale];
    card.setAttribute('aria-label', copy.title);
    card.setAttribute('data-state', 'open');
    card.setAttribute('data-phase', view.phase);
    card.setAttribute('data-mode', view.mode);
    card.removeAttribute('aria-hidden');
    mount(card, ...buildCardChildren(view));
  }

  /** @param {Partial<StarPromptView> | null | undefined} nextRaw */
  function applyView(nextRaw) {
    const next = normalizeView(nextRaw);
    if (next.phase !== 'starring') {
      pendingAction = false;
    }
    const cardPresent = Boolean(document.getElementById(CARD_ID));
    const stylePresent = Boolean(document.getElementById(STYLE_ID));
    if (sameView(currentView, next) && stylePresent && (!next.visible || cardPresent)) {
      return;
    }
    currentView = next;
    renderView(currentView);
  }

  function ensureActive() {
    ensureStyle();
    if (currentView.visible) {
      const existing = document.getElementById(CARD_ID);
      const container = document.body || document.documentElement;
      if (!existing || existing.parentNode !== container) {
        renderView(currentView);
      }
    }
  }

  win.__dshStarPromptEnsure = ensureActive;

  function reportActivity() {
    const api = win.shell;
    if (!api || typeof api.reportStarPromptActivity !== 'function') {
      return;
    }
    const now = Date.now();
    if (lastActivityAt >= 0 && now - lastActivityAt < ACTIVITY_THROTTLE_MS) {
      return;
    }
    lastActivityAt = now;
    api.reportStarPromptActivity();
  }

  const listenerOpts = { passive: true, capture: true };
  for (const eventName of ACTIVITY_EVENTS) {
    win.addEventListener(eventName, reportActivity, listenerOpts);
  }

  if (typeof MutationObserver === 'function') {
    /** @type {Element | null} */
    let observedHead = null;
    /** @type {Element | null} */
    let observedBody = null;
    const healer = new MutationObserver(() => {
      if ((document.head || null) !== observedHead || (document.body || null) !== observedBody) {
        rebindHealer();
      }
      const existingCard = currentView.visible ? document.getElementById(CARD_ID) : null;
      const cardContainer = document.body || document.documentElement;
      if (
        !document.getElementById(STYLE_ID)
        || (currentView.visible && (!existingCard || existingCard.parentNode !== cardContainer))
      ) {
        ensureActive();
      }
    });
    const rebindHealer = () => {
      healer.disconnect();
      observedHead = document.head || null;
      observedBody = document.body || null;
      for (const target of new Set([document.documentElement, observedHead, observedBody])) {
        if (target) {
          healer.observe(target, { childList: true });
        }
      }
    };
    rebindHealer();
  }

  if (win.shell && typeof win.shell.onStarPromptChanged === 'function') {
    win.shell.onStarPromptChanged((nextView) => {
      hasAuthoritativeUpdate = true;
      applyView(nextView);
    });
  }

  if (win.shell && typeof win.shell.getStarPromptState === 'function') {
    Promise.resolve(win.shell.getStarPromptState())
      .then((initialView) => {
        if (!hasAuthoritativeUpdate) {
          applyView(initialView);
        }
      })
      .catch((error) => {
        console.warn('[src/main/star-prompt-inject.js] getStarPromptState failed', error);
      });
  } else {
    ensureStyle();
  }

  return { ready: true, reinjected: false };
})();
