'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  PHASE,
  AUTH_MODES,
  WINDOW_MODES,
  MAX_EVENTS,
  normalizePrecheck,
  describeDisconnect,
  describeLogonError,
  createInitialState,
  reduceBgDesktopState,
  projectSnapshot,
} = require('./state');

test('createInitialState gates non-Windows and missing-binary hosts to unsupported', () => {
  const mac = createInitialState({ platform: 'darwin', binaryAvailable: true });
  assert.equal(mac.supported, false);
  assert.equal(mac.phase, PHASE.UNSUPPORTED);
  assert.match(mac.unsupportedReason, /Windows/);

  const missing = createInitialState({ platform: 'win32', binaryAvailable: false });
  assert.equal(missing.supported, false);
  assert.equal(missing.phase, PHASE.UNSUPPORTED);
  assert.match(missing.unsupportedReason, /whale-bg-desktop-host\.exe/);

  const readyHost = createInitialState({ platform: 'win32', binaryAvailable: true });
  assert.equal(readyHost.supported, true);
  assert.equal(readyHost.phase, PHASE.IDLE);
});

test('normalizePrecheck rejects Home SKU and detects CloudAP/CredentialGuard password requirements', () => {
  const home = normalizePrecheck({
    os_version: '10.0.26200',
    os_build: 26200,
    product_type_name: 'PRODUCT_CORE_COUNTRYSPECIFIC',
    sl_child_max_sessions: 0,
    wts_child_sessions_enabled: false,
    password_likely_required_reasons: ['SKU does not license RDP Child Sessions (Home/Core edition)'],
  });
  assert.equal(home?.skuSupported, false);
  assert.equal(home?.passwordLikelyRequired, true);
  assert.equal(home?.recommendedAuthMode, AUTH_MODES.CREDUI);
  assert.match(home?.reasons[0] || '', /家庭版/);

  const ssoCapable = normalizePrecheck({
    os_version: '10.0.26200',
    os_build: 26200,
    product_type_name: 'PRODUCT_PROFESSIONAL',
    sl_child_max_sessions: 1,
    wts_child_sessions_enabled: true,
    child_session_id: 3,
    term_service: { state_name: 'RUNNING', start_type_name: 'DEMAND_START' },
    registry: {
      LimitBlankPasswordUse: 0,
      DevicePasswordLessBuildVersion: 0,
      EnableVirtualizationBasedSecurity: 0,
      fDenyTSConnections: 1,
    },
    logon: { auth_package: 'NTLM', sam_name: 'PC\\User' },
    password_likely_required_reasons: [],
  });
  assert.equal(ssoCapable?.skuSupported, true);
  assert.equal(ssoCapable?.passwordLikelyRequired, false);
  assert.equal(ssoCapable?.recommendedAuthMode, AUTH_MODES.SSO);
  assert.equal(ssoCapable?.childSessionId, 3);
});

test('reduceBgDesktopState drives full child-session lifecycle and bounds event history', () => {
  let st = createInitialState({ platform: 'win32', binaryAvailable: true });
  st = reduceBgDesktopState(st, {
    type: 'PRECHECK_RESULT',
    precheck: {
      os_version: '10.0.26200',
      product_type_name: 'PRODUCT_PROFESSIONAL',
      sl_child_max_sessions: 1,
      wts_child_sessions_enabled: true,
      password_likely_required_reasons: ['DevicePasswordLessBuildVersion=2'],
    },
  });
  assert.equal(st.supported, true);
  assert.equal(st.authMode, AUTH_MODES.CREDUI);

  st = reduceBgDesktopState(st, { type: 'SIDECAR_EVENT', event: { event: 'connecting' } });
  assert.equal(st.phase, PHASE.STARTING);

  st = reduceBgDesktopState(st, {
    type: 'SIDECAR_EVENT',
    event: { event: 'login_complete', child_session_id: 2 },
  });
  assert.equal(st.phase, PHASE.READY);
  assert.equal(st.childSessionId, 2);

  st = reduceBgDesktopState(st, {
    type: 'SIDECAR_EVENT',
    event: { event: 'visibility_changed', mode: WINDOW_MODES.HIDDEN },
  });
  assert.equal(st.windowMode, WINDOW_MODES.HIDDEN);

  st = reduceBgDesktopState(st, {
    type: 'SIDECAR_EVENT',
    event: { event: 'host_lock_changed', locked: true },
  });
  assert.equal(st.hostLocked, true);

  st = reduceBgDesktopState(st, {
    type: 'SIDECAR_EVENT',
    event: { event: 'disconnected', disc_reason: 2055, extended_reason: 0, description: '' },
  });
  assert.equal(st.phase, PHASE.ERROR);
  assert.equal(st.childSessionId, null);
  assert.match(st.lastError, /2055/);

  for (let i = 0; i < MAX_EVENTS + 15; i += 1) {
    st = reduceBgDesktopState(st, { type: 'APPEND_EVENT', level: 'info', code: 'tick', message: `m-${i}` });
  }
  const snap = projectSnapshot(st);
  assert.equal(snap.events.length, MAX_EVENTS);
  assert.equal(snap.events[0].message, 'm-15');
});

test('disconnect and logon diagnostic translators explain key error codes', () => {
  assert.match(describeDisconnect(5639, 0, ''), /Credential Guard/);
  assert.match(describeDisconnect(516, 0, ''), /TermService/);
  assert.match(describeDisconnect(2, 0, ''), /正常关闭/);
  assert.match(describeLogonError(1327), /空密码/);
  assert.match(describeLogonError(-2), /PIN/);
});
