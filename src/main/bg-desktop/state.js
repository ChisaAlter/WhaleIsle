'use strict';

/** @enum {string} */
const PHASE = Object.freeze({
  UNSUPPORTED: 'unsupported',
  IDLE: 'idle',
  ENABLING: 'enabling',
  STARTING: 'starting',
  READY: 'ready',
  STOPPING: 'stopping',
  ERROR: 'error',
});

/** @enum {string} */
const WINDOW_MODES = Object.freeze({
  PIP: 'pip',
  NORMAL: 'normal',
  MINIMIZED: 'minimized',
  HIDDEN: 'hidden',
});

/** @enum {string} */
const AUTH_MODES = Object.freeze({
  CREDUI: 'credui',
  SSO: 'sso',
  RDP_UI: 'rdp-ui',
});

const MAX_EVENTS = 40;

const REASON_TRANSLATIONS = [
  ['Home/Core', '当前 Windows 版本为家庭版（SKU 不支持原生 Child Session）'],
  ['Child sessions currently disabled', '子会话尚未启用，首次启用通常需输入一次电脑密码或重启'],
  ['Credential Guard', '已启用 VBS / Credential Guard（阻断默认凭据免密委派，需输入账户密码）'],
  ['DevicePasswordLessBuildVersion=2', '系统处于 Windows Hello 无密码模式（PIN 通常无法直接用于本地子会话，需输入真实账户密码）'],
  ['CloudAP', '当前使用微软账号 / Windows Hello（CloudAP）登录，可能需要输入完整账户密码'],
  ['LimitBlankPasswordUse=1', '系统禁止空密码账户通过 RDP 本地回环登录（需账户已设置密码）'],
  ['CredentialsDelegation GPO', '组策略覆盖了默认凭据委派规则（需要密码或补全策略拼接）'],
];

/**
 * @typedef {Object} BgDesktopEventEntry
 * @property {string} at
 * @property {'info' | 'warn' | 'error'} level
 * @property {string} code
 * @property {string} message
 */

/**
 * @typedef {Object} NormalizedPrecheck
 * @property {string} osVersion
 * @property {number} osBuild
 * @property {string} productTypeName
 * @property {boolean} skuSupported
 * @property {number | null} slChildMaxSessions
 * @property {number | null} slAgentMaxSessions
 * @property {boolean} childSessionsEnabled
 * @property {number | null} currentSessionId
 * @property {number | null} childSessionId
 * @property {string} termServiceState
 * @property {string} termServiceStartType
 * @property {string} authPackage
 * @property {string} samName
 * @property {boolean} vbsEnabled
 * @property {boolean} passwordlessDevice
 * @property {boolean} blankPasswordBlocked
 * @property {boolean} fDenyTsConnections
 * @property {boolean} gpoDelegationOverride
 * @property {boolean} suppressWhenMinimized
 * @property {boolean} passwordLikelyRequired
 * @property {string} recommendedAuthMode
 * @property {string[]} reasons
 */

/**
 * @typedef {Object} BgDesktopState
 * @property {string} platform
 * @property {boolean} binaryAvailable
 * @property {boolean} enabled
 * @property {boolean} supported
 * @property {string} unsupportedReason
 * @property {string} phase
 * @property {string} authMode
 * @property {string} windowMode
 * @property {number | null} childSessionId
 * @property {boolean} hostLocked
 * @property {string} lastError
 * @property {NormalizedPrecheck | null} precheck
 * @property {BgDesktopEventEntry[]} events
 */

/** @param {string} reason @returns {string} */
function translateReason(reason) {
  for (const [needle, zh] of REASON_TRANSLATIONS) {
    if (reason.includes(needle)) return zh;
  }
  return reason;
}

/** @param {Record<string, any>} reg */
function parseRegistryFlags(reg) {
  const vbs = Number(reg.EnableVirtualizationBasedSecurity || 0) !== 0;
  const lsaCfg = Number(reg.DeviceGuard_LsaCfgFlags || 0) !== 0 || Number(reg.Lsa_LsaCfgFlags || 0) !== 0;
  const scenario = Number(reg.CredentialGuard_ScenarioEnabled || 0) !== 0;
  const hkcuSuppress = Number(reg.HKCU_RemoteDesktop_SuppressWhenMinimized || 0) === 2;
  const hklmSuppress = Number(reg.HKLM_RemoteDesktop_SuppressWhenMinimized || 0) === 2;
  return {
    vbsEnabled: vbs || lsaCfg || scenario,
    passwordlessDevice: Number(reg.DevicePasswordLessBuildVersion || 0) === 2,
    blankPasswordBlocked: Number(reg.LimitBlankPasswordUse ?? 1) !== 0,
    fDenyTsConnections: Number(reg.fDenyTSConnections ?? 1) !== 0,
    gpoDelegationOverride: Boolean(reg.GPO_CredentialsDelegation_Present)
      && reg.GPO_AllowDefaultCredentials != null
      && Number(reg.GPO_ConcatenateDefaults_AllowDefault || 0) === 0,
    suppressWhenMinimized: hkcuSuppress || hklmSuppress,
  };
}

/** @param {unknown} val @returns {number | null} */
function finiteOrNull(val) {
  return Number.isFinite(val) ? Number(val) : null;
}

/** @param {unknown} val @returns {number | null} */
function intOrNull(val) {
  return Number.isInteger(val) ? Number(val) : null;
}

/** @param {unknown} val @returns {Record<string, any>} */
function recordOrEmpty(val) {
  return val && typeof val === 'object' ? /** @type {Record<string, any>} */ (val) : {};
}

/** @param {unknown} val @param {string} [fallback] @returns {string} */
function stringOrDefault(val, fallback = '') {
  return typeof val === 'string' ? val : fallback;
}

/**
 * Normalize raw `whale-bg-desktop-host.exe precheck` JSON into a typed domain object.
 * @param {Record<string, any> | null | undefined} raw
 * @returns {NormalizedPrecheck | null}
 */
function normalizePrecheck(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const reg = recordOrEmpty(raw.registry);
  const logon = recordOrEmpty(raw.logon);
  const termSvc = recordOrEmpty(raw.term_service);
  const flags = parseRegistryFlags(reg);

  const slChildMaxSessions = finiteOrNull(raw.sl_child_max_sessions);
  const skuSupported = slChildMaxSessions !== null && slChildMaxSessions > 0;
  const childSessionsEnabled = raw.wts_child_sessions_enabled === true;
  const rawReasons = Array.isArray(raw.password_likely_required_reasons)
    ? raw.password_likely_required_reasons.filter((/** @type {unknown} */ item) => typeof item === 'string')
    : [];
  const reasons = rawReasons.map(translateReason);
  const passwordLikelyRequired = reasons.length > 0 || flags.vbsEnabled || flags.passwordlessDevice || !childSessionsEnabled;

  return {
    osVersion: stringOrDefault(raw.os_version),
    osBuild: Number(raw.os_build || 0),
    productTypeName: stringOrDefault(raw.product_type_name),
    skuSupported,
    slChildMaxSessions,
    slAgentMaxSessions: finiteOrNull(raw.sl_agent_max_sessions),
    childSessionsEnabled,
    currentSessionId: intOrNull(raw.current_session_id),
    childSessionId: intOrNull(raw.child_session_id),
    termServiceState: stringOrDefault(termSvc.state_name, 'UNKNOWN'),
    termServiceStartType: stringOrDefault(termSvc.start_type_name, 'UNKNOWN'),
    authPackage: stringOrDefault(logon.auth_package),
    samName: stringOrDefault(logon.sam_name),
    ...flags,
    passwordLikelyRequired,
    recommendedAuthMode: (!passwordLikelyRequired && childSessionsEnabled) ? AUTH_MODES.SSO : AUTH_MODES.CREDUI,
    reasons,
  };
}

/**
 * Translate RDP disconnect codes into actionable Chinese diagnostics.
 * @param {number} discReason
 * @param {number} extendedReason
 * @param {string} description
 * @returns {string}
 */
function describeDisconnect(discReason, extendedReason, description) {
  if (discReason >= 1 && discReason <= 3) return '后台桌面会话已正常关闭。';
  if (discReason === 2055) {
    return '登录凭据验证失败（2055）：若使用 Windows Hello PIN，请改用真实的微软账户密码或本地账户密码；若为无密码微软账号，请先在系统登录选项中允许密码并在本机锁屏用密码解锁一次以建立缓存。';
  }
  if (discReason === 5639 || discReason === 5895) {
    return `CredSSP 凭据委派受限（${discReason}）：本机策略或 Credential Guard 阻止了免密委派，请切换“系统凭据框（CredUI）”并输入账户密码。`;
  }
  if (discReason === 516 || discReason === 3335) {
    return `无法建立本地 RDP 回环连接（${discReason}）：请确认远程桌面服务（TermService）已启动，或尝试在启用环境时勾选允许 TS 连接选项。`;
  }
  const detail = description ? `（${description}）` : '';
  return `后台桌面连接已断开（reason=${discReason}, ext=${extendedReason}）${detail}`;
}

/**
 * Translate `IMsTscAxEvents::OnLogonError` codes into Chinese diagnostics.
 * @param {number} errorCode
 * @returns {string}
 */
function describeLogonError(errorCode) {
  if (errorCode === -2 || errorCode === 1326) {
    return `Windows 登录验证失败（${errorCode}）：账户名或密码不正确（请确认输入的是真实登录密码而非 PIN）。`;
  }
  if (errorCode === 1327) {
    return 'Windows 安全策略禁止空密码账户通过子会话登录（1327），请先为当前账户设置登录密码。';
  }
  return `子会话登录阶段返回错误（code=${errorCode}）。`;
}

/**
 * @param {BgDesktopEventEntry[]} events
 * @param {'info' | 'warn' | 'error'} level
 * @param {string} code
 * @param {string} message
 * @param {string} [at]
 * @returns {BgDesktopEventEntry[]}
 */
function appendEvent(events, level, code, message, at = new Date().toISOString()) {
  const next = events.concat([{ at, level, code, message }]);
  return next.length > MAX_EVENTS ? next.slice(next.length - MAX_EVENTS) : next;
}

/**
 * @param {string} platform
 * @param {boolean} binaryAvailable
 * @param {NormalizedPrecheck | null} precheck
 * @returns {{ supported: boolean, unsupportedReason: string }}
 */
function computeSupport(platform, binaryAvailable, precheck) {
  if (platform !== 'win32') {
    return {
      supported: false,
      unsupportedReason: '当前系统不是 Windows，不支持 Windows RDP Child Session 后台桌面。',
    };
  }
  if (!binaryAvailable) {
    return {
      supported: false,
      unsupportedReason: '未找到原生后台桌面宿主程序（whale-bg-desktop-host.exe）。',
    };
  }
  if (precheck && !precheck.skuSupported) {
    return {
      supported: false,
      unsupportedReason: `当前 Windows 版本（${precheck.productTypeName || 'Home/Core'}）不支持原生 Child Session（需要专业版、企业版或教育版）。`,
    };
  }
  return { supported: true, unsupportedReason: '' };
}

/**
 * @param {{ platform?: string, binaryAvailable?: boolean, enabled?: boolean }} [options]
 * @returns {BgDesktopState}
 */
function createInitialState({
  platform = process.platform,
  binaryAvailable = false,
  enabled = false,
} = {}) {
  const support = computeSupport(platform, Boolean(binaryAvailable), null);
  return {
    platform,
    binaryAvailable: Boolean(binaryAvailable),
    enabled: Boolean(enabled),
    supported: support.supported,
    unsupportedReason: support.unsupportedReason,
    phase: support.supported ? PHASE.IDLE : PHASE.UNSUPPORTED,
    authMode: AUTH_MODES.CREDUI,
    windowMode: WINDOW_MODES.PIP,
    childSessionId: null,
    hostLocked: false,
    lastError: '',
    precheck: null,
    events: [],
  };
}

/** @param {BgDesktopState} state @param {Record<string, any>} ev @param {string | undefined} at */
function reduceDisconnectedEvent(state, ev, at) {
  const discReason = Number(ev.disc_reason || 0);
  const extReason = Number(ev.extended_reason || 0);
  const desc = typeof ev.description === 'string' ? ev.description : '';
  const msg = describeDisconnect(discReason, extReason, desc);
  const normalClose = discReason >= 1 && discReason <= 3 && state.phase === PHASE.STOPPING;
  const isError = !normalClose && discReason > 3;
  return {
    ...state,
    phase: isError ? PHASE.ERROR : PHASE.IDLE,
    childSessionId: null,
    lastError: isError ? msg : state.lastError,
    events: appendEvent(state.events, isError ? 'error' : 'info', 'disconnected', msg, at),
  };
}

/** @param {BgDesktopState} state @param {Record<string, any>} ev @param {string | undefined} at */
function reduceSidecarErrorEvent(state, ev, at) {
  const code = typeof ev.code === 'string' ? ev.code : 'SIDECAR_ERROR';
  const cancelled = code === 'AUTH_CANCELLED';
  const msg = cancelled
    ? '已取消系统凭据输入，后台桌面未启动。'
    : (typeof ev.message === 'string' && ev.message ? ev.message : `后台桌面异常（${code}）。`);
  return {
    ...state,
    phase: cancelled ? PHASE.IDLE : PHASE.ERROR,
    lastError: cancelled ? '' : msg,
    events: appendEvent(state.events, cancelled ? 'info' : 'error', code, msg, at),
  };
}

/** @param {BgDesktopState} state @param {Record<string, any>} ev @param {string | undefined} at */
function reduceSidecarEvent(state, ev, at) {
  switch (ev.event) {
    case 'ready':
      return {
        ...state,
        windowMode: typeof ev.mode === 'string' ? ev.mode : state.windowMode,
        events: appendEvent(state.events, 'info', 'ready', '原生宿主窗口已就绪，正在建立子会话连接。', at),
      };
    case 'connecting':
      return {
        ...state,
        phase: PHASE.STARTING,
        events: appendEvent(state.events, 'info', 'connecting', '正在连接本地 RDP 子会话…', at),
      };
    case 'connected':
      return {
        ...state,
        events: appendEvent(state.events, 'info', 'connected', 'RDP 通道已连接，等待桌面登录完成。', at),
      };
    case 'login_complete': {
      const childSessionId = intOrNull(ev.child_session_id) ?? state.childSessionId;
      return {
        ...state,
        phase: PHASE.READY,
        childSessionId,
        lastError: '',
        events: appendEvent(state.events, 'info', 'login_complete', `后台桌面已就绪（Child Session ${childSessionId ?? '未知'}）。`, at),
      };
    }
    case 'visibility_changed': {
      const mode = typeof ev.mode === 'string' ? ev.mode : state.windowMode;
      return {
        ...state,
        windowMode: mode,
        events: appendEvent(state.events, 'info', 'visibility_changed', `预览窗口已切换为 ${mode} 模式。`, at),
      };
    }
    case 'host_lock_changed': {
      const locked = ev.locked === true;
      return {
        ...state,
        hostLocked: locked,
        events: appendEvent(
          state.events,
          locked ? 'warn' : 'info',
          'host_lock_changed',
          locked ? '检测到宿主电脑已锁屏，建议暂停向后台桌面派发敏感输入。' : '宿主电脑已解锁。',
          at,
        ),
      };
    }
    case 'logon_error': {
      const msg = describeLogonError(Number(ev.error_code || 0));
      return { ...state, lastError: msg, events: appendEvent(state.events, 'error', 'logon_error', msg, at) };
    }
    case 'disconnected':
      return reduceDisconnectedEvent(state, ev, at);
    case 'warning':
      return { ...state, events: appendEvent(state.events, 'warn', 'warning', `RDP 警告（code=${Number(ev.code || 0)}）。`, at) };
    case 'fatal_error':
    case 'error':
      return reduceSidecarErrorEvent(state, ev, at);
    default:
      return state;
  }
}

/** @param {BgDesktopState} state @param {Record<string, any>} action */
function reduceSyncEnv(state, action) {
  const platform = typeof action.platform === 'string' ? action.platform : state.platform;
  const binaryAvailable = action.binaryAvailable !== undefined ? Boolean(action.binaryAvailable) : state.binaryAvailable;
  const enabled = action.enabled !== undefined ? Boolean(action.enabled) : state.enabled;
  const support = computeSupport(platform, binaryAvailable, state.precheck);
  const nextPhase = !support.supported ? PHASE.UNSUPPORTED : (state.phase === PHASE.UNSUPPORTED ? PHASE.IDLE : state.phase);
  return { ...state, platform, binaryAvailable, enabled, ...support, phase: nextPhase };
}

/** @param {BgDesktopState} state @param {Record<string, any>} action */
function reducePrecheckResult(state, action) {
  const precheck = normalizePrecheck(action.precheck);
  const support = computeSupport(state.platform, state.binaryAvailable, precheck);
  const nextAuthMode = state.phase === PHASE.IDLE && precheck ? precheck.recommendedAuthMode : state.authMode;
  const nextPhase = !support.supported ? PHASE.UNSUPPORTED : (state.phase === PHASE.UNSUPPORTED ? PHASE.IDLE : state.phase);
  return {
    ...state,
    precheck,
    childSessionId: precheck?.childSessionId ?? state.childSessionId,
    ...support,
    phase: nextPhase,
    authMode: nextAuthMode,
  };
}

/**
 * @param {BgDesktopState} state
 * @param {Record<string, any>} action
 * @returns {BgDesktopState}
 */
function reduceBgDesktopState(state, action) {
  switch (action.type) {
    case 'SYNC_ENV':
      return reduceSyncEnv(state, action);
    case 'PRECHECK_RESULT':
      return reducePrecheckResult(state, action);
    case 'PHASE':
      return {
        ...state,
        phase: typeof action.phase === 'string' ? action.phase : state.phase,
        authMode: typeof action.authMode === 'string' ? action.authMode : state.authMode,
        windowMode: typeof action.windowMode === 'string' ? action.windowMode : state.windowMode,
        childSessionId: action.childSessionId !== undefined ? action.childSessionId : state.childSessionId,
        lastError: typeof action.error === 'string' ? action.error : state.lastError,
      };
    case 'APPEND_EVENT':
      return {
        ...state,
        events: appendEvent(
          state.events,
          action.level === 'error' || action.level === 'warn' ? action.level : 'info',
          String(action.code || 'info'),
          String(action.message || ''),
          typeof action.at === 'string' ? action.at : undefined,
        ),
      };
    case 'SIDECAR_EVENT':
      return reduceSidecarEvent(
        state,
        action.event && typeof action.event === 'object' ? action.event : {},
        typeof action.at === 'string' ? action.at : undefined,
      );
    default:
      return state;
  }
}

/**
 * @param {BgDesktopState} state
 * @returns {BgDesktopState}
 */
function projectSnapshot(state) {
  return {
    platform: state.platform,
    binaryAvailable: state.binaryAvailable,
    enabled: state.enabled,
    supported: state.supported,
    unsupportedReason: state.unsupportedReason,
    phase: state.phase,
    authMode: state.authMode,
    windowMode: state.windowMode,
    childSessionId: state.childSessionId,
    hostLocked: state.hostLocked,
    lastError: state.lastError,
    precheck: state.precheck ? { ...state.precheck, reasons: [...state.precheck.reasons] } : null,
    events: state.events.map((entry) => ({ ...entry })),
  };
}

module.exports = {
  PHASE,
  WINDOW_MODES,
  AUTH_MODES,
  MAX_EVENTS,
  normalizePrecheck,
  describeDisconnect,
  describeLogonError,
  createInitialState,
  reduceBgDesktopState,
  projectSnapshot,
};
