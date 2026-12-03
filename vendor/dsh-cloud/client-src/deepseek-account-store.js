/**
 * Dual-account bridge reading live DeepSeek account state from `ctx.accountUi`
 * and `ctx.remote.account` without modifying upstream plugin internals.
 */

const ACTIVE_ATTEMPT_PHASES = new Set(['initializing', 'waiting-browser', 'exchanging', 'committing']);

function createEmptyDeepSeekState() {
  return {
    available: false,
    signedIn: false,
    signingIn: false,
    failed: false,
    phase: null,
    attemptId: null,
    authorizeUrl: null,
    links: { usageUrl: '', topUpUrl: '' },
    profile: null,
    balance: null,
    avatar: null,
    busy: false,
    error: '',
  };
}

function defaultDesktopFlag() {
  const g = typeof globalThis !== 'undefined' ? /** @type {any} */ (globalThis) : {};
  const shell = g.shell;
  return 'dshDesktop' in g || (typeof shell?.getConfig === 'function' && typeof shell?.saveConfig === 'function');
}

function defaultCallbackOrigin(desktop) {
  const g = typeof globalThis !== 'undefined' ? /** @type {any} */ (globalThis) : {};
  const streamBase = g.__DSH_TRANSPORT__?.streamBaseUrl;
  if (desktop && typeof streamBase === 'string' && streamBase) {
    try {
      return new URL(streamBase).origin;
    } catch {
      /* Fallback to location.origin below. */
    }
  }
  return g.location?.origin || 'http://127.0.0.1';
}

function defaultClientMeta(accountUi, locale) {
  if (typeof accountUi?.clientMetadata === 'function') {
    return accountUi.clientMetadata(locale);
  }
  return {
    version: '0.0.0',
    locale,
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  };
}

function normalizeDeepSeekBalance(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.status === 'ready') {
    return {
      wallets: Array.isArray(raw.value) ? raw.value : [],
      bonusWallets: Array.isArray(raw.bonusWallets) ? raw.bonusWallets : [],
    };
  }
  if (Array.isArray(raw.wallets) || Array.isArray(raw.bonusWallets)) {
    return {
      wallets: Array.isArray(raw.wallets) ? raw.wallets : [],
      bonusWallets: Array.isArray(raw.bonusWallets) ? raw.bonusWallets : [],
    };
  }
  return null;
}

/**
 * Create a lightweight store observing the host's DeepSeek account plugin.
 * Safe no-op when `accountUi` or `remote.account` is absent (e.g. unit harnesses).
 * @param {{ ctx?: any }} [options]
 */
function safeRead(getter) {
  try {
    return getter();
  } catch {
    return null;
  }
}

export function createDeepSeekAccountStore(options = {}) {
  const ctx = options.ctx || null;
  const listeners = new Set();
  let state = createEmptyDeepSeekState();
  let disposed = false;
  let detailsGen = 0;
  let lastLoadedUrl = '';
  /** @type {any} */
  let activeImage = null;
  let pollTimer = null;
  /** @type {any} */
  let injectedAccountUi = null;
  /** @type {any} */
  let injectedRemoteAccount = null;
  /** @type {any} */
  let injectedTheme = null;

  const getAccountUi = () => injectedAccountUi || safeRead(() => (typeof ctx?.get === 'function' ? ctx.get('accountUi') : null));
  const getRemoteAccount = () => injectedRemoteAccount
    || safeRead(() => (typeof ctx?.get === 'function' ? ctx.get('remote.account') : null))
    || safeRead(() => (typeof ctx?.get === 'function' ? ctx.get('remote')?.account : null));
  const getLocale = () => safeRead(() => (typeof ctx?.locale?.getSnapshot === 'function'
    ? ctx.locale.getSnapshot().active
    : (typeof ctx?.locale?.current === 'string' ? ctx.locale.current : 'zh-CN'))) || 'zh-CN';
  const getColorScheme = () => safeRead(() => (injectedTheme || ctx?.get?.('theme'))?.getTheme?.()?.active?.colorScheme) || 'light';

  const emit = () => {
    for (const fn of [...listeners]) fn();
  };

  const setState = (updater) => {
    const next = typeof updater === 'function' ? updater(state) : updater;
    if (next === state) return;
    state = next;
    emit();
  };

  const detachImage = () => {
    if (activeImage) {
      activeImage.onload = null;
      activeImage.onerror = null;
      activeImage = null;
    }
  };

  const loadAvatarUrl = (url) => {
    const clean = typeof url === 'string' && url.trim() ? url.trim() : '';
    if (!clean) {
      lastLoadedUrl = '';
      detachImage();
      setState((prev) => ({ ...prev, avatar: null }));
      return;
    }
    if (lastLoadedUrl === clean && state.avatar?.url === clean) return;
    lastLoadedUrl = clean;
    detachImage();
    const ImageCtor = typeof globalThis !== 'undefined' ? /** @type {any} */ (globalThis).Image : undefined;
    if (typeof ImageCtor !== 'function') {
      setState((prev) => ({ ...prev, avatar: { url: clean, status: 'ready' } }));
      return;
    }
    const img = new ImageCtor();
    activeImage = img;
    img.referrerPolicy = 'no-referrer';
    setState((prev) => ({ ...prev, avatar: { url: clean, status: 'loading' } }));
    img.onload = () => {
      if (activeImage !== img || disposed) return;
      setState((prev) => ({ ...prev, avatar: { url: clean, status: 'ready' } }));
    };
    img.onerror = () => {
      if (activeImage !== img || disposed) return;
      setState((prev) => ({ ...prev, avatar: { url: clean, status: 'failed' } }));
    };
    img.src = clean;
  };

  const syncFromAccountUi = (incomingSnap) => {
    const remoteAccount = getRemoteAccount();
    const accountUi = getAccountUi();
    const snap = incomingSnap || accountUi?.getSnapshot?.() || null;
    const available = Boolean(remoteAccount || accountUi);
    if (!snap) {
      setState((prev) => ({ ...prev, available }));
      return null;
    }
    const view = snap.view;
    const attempt = view?.attempt || null;
    const phase = typeof attempt?.phase === 'string' ? attempt.phase : null;
    const signedIn = view?.status === 'credential-stored';
    const signingIn = Boolean(phase && ACTIVE_ATTEMPT_PHASES.has(phase));
    const profileReady = snap.details?.profile?.status === 'ready' ? snap.details.profile.value : null;
    const balanceReady = normalizeDeepSeekBalance(snap.details?.balance);
    const snapAvatar = snap.avatar && snap.avatar.url ? snap.avatar : null;

    if (!signedIn) {
      lastLoadedUrl = '';
      detachImage();
    } else if (snapAvatar) {
      lastLoadedUrl = snapAvatar.url;
    } else if (profileReady?.avatarUrl && !lastLoadedUrl) {
      loadAvatarUrl(profileReady.avatarUrl);
    }

    setState((prev) => ({
      ...prev,
      available,
      signedIn,
      signingIn,
      failed: Boolean(snap.failed),
      phase,
      attemptId: attempt?.id || null,
      authorizeUrl: typeof attempt?.authorizeUrl === 'string' ? attempt.authorizeUrl : null,
      links: {
        usageUrl: typeof view?.links?.usageUrl === 'string' ? view.links.usageUrl : '',
        topUpUrl: typeof view?.links?.topUpUrl === 'string' ? view.links.topUpUrl : '',
      },
      profile: signedIn ? (profileReady || prev.profile) : null,
      balance: signedIn ? (balanceReady || prev.balance) : null,
      avatar: signedIn ? (snapAvatar || prev.avatar) : null,
    }));
    return { view, signedIn, profileReady, balanceReady };
  };

  const fetchDetails = async () => {
    const remoteAccount = getRemoteAccount();
    const accountUi = getAccountUi();
    const synced = syncFromAccountUi();
    if (!synced?.signedIn || !remoteAccount) return;
    if (synced.profileReady && synced.balanceReady) return;
    const gen = ++detailsGen;
    const meta = defaultClientMeta(accountUi, getLocale());
    try {
      const [profRes, balRes] = await Promise.all([
        typeof remoteAccount.getProfile === 'function' ? remoteAccount.getProfile(meta).catch(() => null) : null,
        typeof remoteAccount.getBalance === 'function' ? remoteAccount.getBalance(meta).catch(() => null) : null,
      ]);
      if (disposed || gen !== detailsGen) return;
      const profile = profRes?.ok && profRes.value?.status === 'ready' ? profRes.value.value : null;
      const balance = balRes?.ok ? normalizeDeepSeekBalance(balRes.value) : null;
      setState((prev) => ({
        ...prev,
        profile: profile || prev.profile,
        balance: balance || prev.balance,
      }));
      if (profile?.avatarUrl) {
        loadAvatarUrl(profile.avatarUrl);
      }
    } catch {
      /* Details stay unavailable silently until next refresh. */
    }
  };

  const refresh = async () => {
    syncFromAccountUi();
    await fetchDetails();
  };

  const signIn = async () => {
    const remoteAccount = getRemoteAccount();
    const accountUi = getAccountUi();
    if (!remoteAccount || typeof remoteAccount.startSignIn !== 'function') {
      setState((prev) => ({ ...prev, error: '当前环境未启用 DeepSeek 账号服务' }));
      return { ok: false };
    }
    setState((prev) => ({ ...prev, busy: true, error: '' }));
    try {
      const desktop = defaultDesktopFlag();
      const origin = defaultCallbackOrigin(desktop);
      const meta = defaultClientMeta(accountUi, getLocale());
      const res = await remoteAccount.startSignIn(meta, origin, desktop ? 'desktop' : 'web');
      if (!res?.ok) {
        const msg = res?.error?.message || '发起 DeepSeek 登录失败';
        setState((prev) => ({ ...prev, busy: false, error: msg }));
        return { ok: false, error: msg };
      }
      const attempt = res.value;
      if (!desktop && attempt?.authorizeUrl && typeof globalThis?.open === 'function') {
        try {
          const authUrl = new URL(attempt.authorizeUrl);
          authUrl.searchParams.set('theme', getColorScheme() === 'dark' ? 'dark' : 'light');
          globalThis.open(authUrl.toString(), '_blank', 'noopener,noreferrer');
        } catch {
          globalThis.open(attempt.authorizeUrl, '_blank', 'noopener,noreferrer');
        }
      }
      syncFromAccountUi();
      setState((prev) => ({ ...prev, busy: false }));
      return { ok: true, attempt };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setState((prev) => ({ ...prev, busy: false, error: msg }));
      return { ok: false, error: msg };
    }
  };

  const cancelSignIn = async () => {
    const remoteAccount = getRemoteAccount();
    const id = state.attemptId;
    if (!remoteAccount || !id || typeof remoteAccount.cancelSignIn !== 'function') return { ok: true };
    setState((prev) => ({ ...prev, busy: true, error: '' }));
    try {
      await remoteAccount.cancelSignIn(id);
      syncFromAccountUi();
      setState((prev) => ({ ...prev, busy: false, signingIn: false }));
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setState((prev) => ({ ...prev, busy: false, error: msg }));
      return { ok: false, error: msg };
    }
  };

  const signOut = async () => {
    const remoteAccount = getRemoteAccount();
    const accountUi = getAccountUi();
    if (!remoteAccount || typeof remoteAccount.signOut !== 'function') return { ok: false };
    setState((prev) => ({ ...prev, busy: true, error: '' }));
    try {
      const meta = defaultClientMeta(accountUi, getLocale());
      const res = await remoteAccount.signOut(meta);
      if (!res?.ok) {
        const msg = res?.error?.message || '退出 DeepSeek 账号失败';
        setState((prev) => ({ ...prev, busy: false, error: msg }));
        return { ok: false, error: msg };
      }
      lastLoadedUrl = '';
      detachImage();
      setState((prev) => ({
        ...prev,
        signedIn: false,
        profile: null,
        balance: null,
        avatar: null,
        busy: false,
      }));
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setState((prev) => ({ ...prev, busy: false, error: msg }));
      return { ok: false, error: msg };
    }
  };

  const ensurePollTimer = () => {
    if (pollTimer || disposed || typeof setInterval !== 'function') return;
    if (!getAccountUi() && !getRemoteAccount()) return;
    let ticks = 0;
    pollTimer = setInterval(() => {
      if (disposed || ++ticks > 120) {
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = null;
        return;
      }
      const curSnap = getAccountUi()?.getSnapshot?.();
      if (curSnap?.view?.status === 'credential-stored' && !state.signedIn) {
        syncFromAccountUi(curSnap);
        void fetchDetails();
      } else if (curSnap?.details?.profile?.status === 'ready' && !state.profile) {
        syncFromAccountUi(curSnap);
      }
    }, 1500);
    if (pollTimer?.unref) pollTimer.unref();
  };

  const start = () => {
    const cleanups = [];
    syncFromAccountUi();
    void fetchDetails();
    if (typeof ctx?.on === 'function') {
      const off = ctx.on('account-ui/change', (snap) => {
        syncFromAccountUi(snap);
        void fetchDetails();
      });
      if (typeof off === 'function') cleanups.push(off);
    }
    if (typeof ctx?.on === 'function') {
      const offRefresh = ctx.on('account-ui/refresh', async () => {
        await refresh();
      });
      if (typeof offRefresh === 'function') cleanups.push(offRefresh);
    }
    // Lightweight guard when profile/avatar arrives asynchronously after account/watch frame.
    ensurePollTimer();
    return () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      for (const fn of cleanups) fn?.();
    };
  };

  const bindAccountUi = (svc) => {
    injectedAccountUi = svc || null;
    syncFromAccountUi();
    void fetchDetails();
    ensurePollTimer();
    return () => {
      if (injectedAccountUi === svc) injectedAccountUi = null;
      syncFromAccountUi();
    };
  };

  const bindRemoteAccount = (svc) => {
    injectedRemoteAccount = svc || null;
    syncFromAccountUi();
    void fetchDetails();
    ensurePollTimer();
    return () => {
      if (injectedRemoteAccount === svc) injectedRemoteAccount = null;
      syncFromAccountUi();
    };
  };

  const bindTheme = (svc) => {
    injectedTheme = svc || null;
    return () => {
      if (injectedTheme === svc) injectedTheme = null;
    };
  };

  const dispose = () => {
    disposed = true;
    detailsGen += 1;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    detachImage();
    listeners.clear();
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start,
    bindAccountUi,
    bindRemoteAccount,
    bindTheme,
    dispose,
    refresh,
    signIn,
    cancelSignIn,
    signOut,
    clearError: () => setState((prev) => (prev.error ? { ...prev, error: '' } : prev)),
    avatarFailed: () => {
      detachImage();
      setState((prev) => (prev.avatar ? { ...prev, avatar: { ...prev.avatar, status: 'failed' } } : prev));
    },
    openAuthorizeUrl: () => {
      const rawUrl = state.authorizeUrl;
      if (!rawUrl || typeof globalThis?.open !== 'function') return;
      try {
        const u = new URL(rawUrl);
        u.searchParams.set('theme', getColorScheme() === 'dark' ? 'dark' : 'light');
        globalThis.open(u.toString(), '_blank', 'noopener,noreferrer');
      } catch {
        globalThis.open(rawUrl, '_blank', 'noopener,noreferrer');
      }
    },
    openPlatformUrl: (kind) => {
      const url = kind === 'top-up' ? state.links.topUpUrl : state.links.usageUrl;
      if (url && typeof globalThis?.open === 'function') {
        globalThis.open(url, '_blank', 'noopener,noreferrer');
      }
    },
  };
}
