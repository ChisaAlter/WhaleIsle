import * as React from 'react';
import { SettingsSelect } from '@deepseek-ai/dsh-client-ui-primitives';
import { ActionButton, FeedbackToast, ConfirmDialog } from '../../feedback.js';

import { WhatsappLogoGlyph } from '../../channel-logos.js';
import { QrActionIcon } from '../../credential-binding.js';
import { h } from '../../i18n.js';
import { WorkspaceEditor } from '../../workspace-editor.js';
import {
  AgentPresetCatalogContext,
  AgentPresetEditor,
  EMPTY_AGENT_PRESET_CATALOG,
} from '../../agent-preset.js';
import { useWorkspaceSnapshotFence } from '../../workspace-snapshot-fence.js';
import {
  BotStatusMeta,
  ChannelListHeading,
  LastMessageErrorSummary,
} from '../../channel-card-meta.js';
import { installDingtalkStyles } from '../dingtalk/styles.js';
import {
  WHATSAPP_ENDPOINTS,
  formatRemaining,
  normalizeProvisioning,
  normalizeSnapshot,
  presentError,
  safeQrSource,
  unwrapRpcResult,
} from './api.js';
import { installWhatsappStyles } from './styles.js';

const ACTIVE_STATES = new Set(['pending', 'connecting']);

function accessPolicyFor(account) {
  const accessMode = ['self-only', 'private-allowlist', 'open'].includes(
    account?.accessPolicy?.accessMode,
  ) ? account.accessPolicy.accessMode : 'self-only';
  return {
    accessMode,
    allowedNumbers: Array.isArray(account?.accessPolicy?.allowedNumbers)
      ? account.accessPolicy.allowedNumbers : [],
  };
}

function allowedNumbersFromText(value) {
  const entries = value.split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean);
  const normalized = entries.map((entry) => entry.replace(/^\+/, ''));
  if (normalized.some((entry) => !/^[1-9]\d{4,14}$/.test(entry))) {
    throw new TypeError('电话号码必须包含国家或地区代码，每行一个。');
  }
  return [...new Set(normalized)];
}

export function WhatsappAccessSettings({ account, busy = false, onSave }) {
  const policy = accessPolicyFor(account);
  const sourceNumbers = policy.allowedNumbers.join('\n');
  const helpId = React.useId();
  const modeId = React.useId();
  const numbersId = React.useId();
  const [accessMode, setAccessMode] = React.useState(policy.accessMode);
  const [allowedNumbers, setAllowedNumbers] = React.useState(sourceNumbers);
  const [error, setError] = React.useState(null);

  React.useEffect(() => {
    setAccessMode(policy.accessMode);
    setAllowedNumbers(sourceNumbers);
    setError(null);
  }, [policy.accessMode, sourceNumbers]);

  const dirty = accessMode !== policy.accessMode || allowedNumbers.trim() !== sourceNumbers.trim();

  const discard = () => {
    if (busy) return;
    setAccessMode(policy.accessMode);
    setAllowedNumbers(sourceNumbers);
    setError(null);
  };

  const save = async (event) => {
    event.preventDefault();
    setError(null);
    try {
      const normalized = allowedNumbersFromText(allowedNumbers);
      if (typeof onSave !== 'function') throw new Error('WhatsApp 访问设置暂不可用。');
      await onSave({ accessMode, allowedNumbers: normalized });
    } catch (caught) {
      setError(caught?.message ?? 'WhatsApp 访问设置保存失败。');
    }
  };

  const allowlistEnabled = accessMode === 'private-allowlist';
  const labels = {
    'self-only': '仅自己模式',
    'private-allowlist': '指定联系人模式',
    open: '开放响应模式',
  };
  return h('form', { className: 'dwa-access', onSubmit: save },
    h('div', { className: 'dwa-accessHeading' },
      h('strong', null, '访问设置'),
      h('span', { className: 'dwa-accessStatus' },
        h('span', { className: 'dwa-accessBadge', 'data-mode': policy.accessMode },
          ['已生效：', labels[policy.accessMode]]),
        h('span', { className: 'dwa-accessHelp' },
          h('button', {
            type: 'button',
            className: 'dwa-accessHelpButton',
            'aria-label': '查看 WhatsApp 访问模式说明',
            'aria-describedby': helpId,
          }, h('span', { 'aria-hidden': 'true' }, '?')),
          h('span', { id: helpId, className: 'dwa-accessTooltip', role: 'tooltip' },
            h('span', { className: 'dwa-accessTooltipItem' },
              h('strong', null, '仅自己模式'),
              h('span', null, '只响应已绑定 WhatsApp 账号的自聊消息。')),
            h('span', { className: 'dwa-accessTooltipItem' },
              h('strong', null, '指定联系人模式'),
              h('span', null, '响应自聊和白名单联系人的私聊，忽略群聊。')),
            h('span', { className: 'dwa-accessTooltipItem' },
              h('strong', null, '开放响应模式'),
              h('span', null, '响应所有私聊、已绑定账号自己发出的群聊消息，以及其他群成员的提及或回复。')))))),
    h('div', { className: 'dwa-accessField' },
      h('label', { htmlFor: modeId }, '模式'),
      h(SettingsSelect, {
        id: modeId,
        variant: 'block',
        size: 'sm',
        value: accessMode,
        disabled: busy,
        'aria-label': 'WhatsApp 访问模式',
        options: [
          { id: 'self-only', label: '仅自己模式（默认）' },
          { id: 'private-allowlist', label: '指定联系人模式' },
          { id: 'open', label: '开放响应模式' },
        ],
        onChange: (nextMode) => { setAccessMode(nextMode); setError(null); },
      })),
    allowlistEnabled
      ? h('div', { className: 'dwa-accessField' },
          h('label', { htmlFor: numbersId }, '允许私聊的 WhatsApp 电话号码'),
          h('textarea', {
            id: numbersId,
            value: allowedNumbers,
            disabled: busy,
            rows: 3,
            placeholder: '每行一个含国家或地区代码的号码',
            'aria-label': '允许私聊的 WhatsApp 电话号码',
            onChange: (event) => { setAllowedNumbers(event.target.value); setError(null); },
          }),
          h('small', null, '可以包含开头的 +，保存时会自动移除。'))
      : null,
    allowlistEnabled && allowedNumbers.trim() === ''
      ? h('p', { className: 'dwa-accessWarning', role: 'status' },
          '白名单为空；保存后将只接受自聊消息。')
      : null,
    error ? h(FeedbackToast, { text: error, tone: 'error' }) : null,
    (dirty || busy)
      ? h('div', { className: 'dwa-accessActions' },
          h(ActionButton, {
            type: 'button',
            variant: 'ghost',
            size: 'sm',
            shape: 'pill',
            disabled: busy,
            onClick: discard,
          }, '放弃'),
          h(ActionButton, {
            type: 'submit',
            variant: 'primary',
            size: 'sm',
            shape: 'pill',
            className: 'ddt-button',
            'data-kind': 'primary',
            disabled: busy,
            loading: busy,
          }, '保存访问设置'))
      : null);
}

const Button = React.forwardRef(function Button(
  { children, kind = 'secondary', className = '', ...props },
  ref,
) {
  return h(ActionButton, {
    ...props,
    ref,
    variant: kind === 'primary' ? 'primary' : 'outline',
    size: className.includes('dim-cardAction') ? 'sm' : 'md',
    shape: 'pill',
    type: 'button',
    className: `ddt-button ${className}`.trim(),
    'data-kind': kind,
  }, children);
});

function checkedTime(value) {
  if (!value) return '尚未检查';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).format(new Date(value));
  } catch {
    return '刚刚';
  }
}

function connectionTestNotice(value) {
  if (value?.testMessage?.sent === true) {
    return '测试消息已发送，请到 WhatsApp 自聊会话中确认。';
  }
  if (value?.testMessage?.code === 'test-target-unavailable') {
    return '连接检查完成，但当前没有可用的 WhatsApp 自聊目标。';
  }
  return value?.testMessage ? '连接检查完成，但测试消息发送失败。' : null;
}

function Heading({ totals, busy, primaryAction, onAdd, addButtonRef }) {
  return h('div', { className: 'ddt-heading' },
    h('div', { className: 'ddt-tools' },
      h('div', { className: 'dim-bindActions' },
        h(Button, {
          kind: primaryAction ? 'primary' : 'secondary',
          className: 'dim-scanButton',
          onClick: onAdd,
          disabled: busy,
          ref: addButtonRef,
          'aria-label': '扫码接入 WhatsApp 机器人', loading: busy, }, h(QrActionIcon), '扫码接入机器人')),
      totals.configured > 0
        ? h('div', { className: 'ddt-badge dim-onlineBadge' },
            h('span', null, `${totals.connected} / ${totals.configured} 在线`))
        : null));
}

function LoadingView() {
  return h('div', {
    className: 'ddt-card ddt-loading dim-surfaceCard dim-loadingView',
    'aria-busy': 'true',
  }, h('div', { className: 'ddt-spinner dim-spinner' }), '正在读取 WhatsApp 机器人状态…');
}

export function EmptyView({ busy, onStart }) {
  return h('div', { className: 'ddt-card dim-surfaceCard' },
    h('div', { className: 'ddt-cardBody ddt-empty dim-surfaceBody dim-emptyView' },
      h('div', { className: 'dim-emptyCopy' },
        h('div', { className: 'ddt-stateLabel dim-stateLabel' },
          h('span', { className: 'ddt-dot dim-stateDot' }),
          h('span', null, '尚未接入 WhatsApp 机器人')),
        h('h3', null, '扫码绑定 WhatsApp 机器人'),
        h('p', null, '使用手机 WhatsApp 扫描二维码即可接入。'),
        h('div', { className: 'ddt-actions dim-viewActions' },
          h(Button, { kind: 'primary', onClick: onStart, disabled: busy, loading: busy, },
            '生成二维码'))),
      h('div', {
        className: 'ddt-brandMark dim-emptyBrand dwa-avatar',
        'aria-hidden': 'true',
      }, h(WhatsappLogoGlyph, { size: 64 }))));
}

export function QrPanel({ provision, now, busy, onRefresh, onCancel }) {
  const source = safeQrSource(provision.qrCodeDataUrl);
  const remaining = Math.max(0, provision.expiresAt - now);
  const duration = Math.max(1, provision.durationMs ?? 60_000);
  const progress = Math.round(Math.min(1, remaining / duration) * 100);
  return h('div', { className: 'ddt-card dim-surfaceCard' },
    h('div', { className: 'ddt-cardBody ddt-qrLayout dim-surfaceBody dim-qrLayout' },
      h('div', { className: 'ddt-qrColumn dim-qrColumn' },
        h('div', { className: 'ddt-qrFrame dim-qrFrame' },
          source ? h('img', {
            src: source,
            alt: '用于关联 WhatsApp 设备的一次性二维码',
          }) : h('div', { className: 'ddt-qrFallback dim-qrFallback' }, '二维码正在生成…')),
        h('div', { className: 'ddt-countdown dim-countdown' },
          h('div', { className: 'ddt-countdownTop dim-countdownTop' },
            h('span', null, '当前二维码有效时间'),
            h('strong', null, formatRemaining(remaining))),
          h('div', {
            className: 'ddt-progress dim-progress',
            style: { '--ddt-progress': `${progress}%` },
          }, h('span')))),
      h('div', { className: 'ddt-qrCopy dim-qrCopy' },
        h('div', { className: 'ddt-stateLabel dim-stateLabel' },
          h('span', { className: 'ddt-dot dim-stateDot', 'data-tone': 'warning' }),
          h('span', null, '等待 WhatsApp 扫码')),
        h('h3', null, '用手机 WhatsApp 扫描二维码'),
        h('ol', { className: 'ddt-steps dim-steps' },
          h('li', null, '打开 WhatsApp → 设置 → 已关联设备'),
          h('li', null, '点击“关联设备”并扫描左侧二维码')),
        h('div', { className: 'ddt-actions dim-viewActions' },
          h(Button, { onClick: onRefresh, disabled: busy }, '重新生成二维码'),
          h(Button, { kind: 'quiet', onClick: onCancel, disabled: busy }, '取消')))));
}

export function ProvisionView({ provision, busy, onRetry, onClose }) {
  if (provision.status === 'starting' || provision.status === 'connecting') {
    const starting = provision.status === 'starting';
    return h('div', {
      className: 'ddt-card ddt-loading dim-surfaceCard dim-specialView',
      'aria-busy': 'true',
    }, h('div', { className: 'ddt-spinner dim-spinner' }),
    h('h3', null, starting ? '正在生成 WhatsApp 二维码' : '已扫码，正在连接 WhatsApp'),
    h('p', null, starting
      ? '正在建立安全的关联设备会话。'
      : '关联设备正在接入 Wisle。'));
  }
  const error = provision.error ?? {
    code: 'WHATSAPP_PROVISION_FAILED',
    message: 'WhatsApp 没有接入完成',
  };
  return h('div', { className: 'ddt-card dim-surfaceCard' },
    h('div', { className: 'ddt-inlineError dim-inlineError', role: 'alert' },
      h('h3', null, 'WhatsApp 没有接入完成'),
      h('p', null, error.message),
      h('span', { className: 'ddt-errorCode' }, error.code),
      h('div', { className: 'ddt-actions dim-viewActions' },
        h(Button, { kind: 'primary', onClick: onRetry, disabled: busy }, '重新生成二维码'),
        h(Button, { onClick: onClose, disabled: busy }, '关闭'))));
}

function RemoveConfirmation({ account, busy, error, feedbackSequence, onConfirm, onCancel }) {
  return h(ConfirmDialog, { className: 'ddt-confirm dim-confirm', role: 'alertdialog', onClose: onCancel, busy: Boolean(busy), error, feedbackSequence },
    h('strong', null, `从 Wisle 移除“${account.bot.name}”？`),
    h('p', null, '这会停止消息连接，并删除本机保存的 WhatsApp 关联设备和会话映射。'),
    h('div', { className: 'ddt-actions dim-viewActions' },
      h(Button, { onClick: onCancel, disabled: busy }, '保留机器人'),
      h(Button, { kind: 'danger', onClick: onConfirm, disabled: busy, loading: busy, },
        '确认移除接入')));
}

export function WhatsappAccountCard({
  account,
  busy,
  testNotice,
  removing,
  removeError,
  removeFeedbackSequence,
  onReconnect,
  onWorkspaceSave,
  onAgentPresetSave,
  onAccessPolicySave,
  onRequestRemove,
  onConfirmRemove,
  onCancelRemove,
}) {
  const state = busy === 'reconnect' ? 'connecting' : account.state;
  const tone = account.connected ? 'success' : state === 'error' ? 'error' : 'warning';
  const stateLabel = account.connected ? '运行正常' : state === 'connecting' ? '正在连接' : '连接未就绪';
  const summary = account.error?.message ?? (account.connected ? null : account.health.summary);
  return h('article', { className: 'ddt-card dim-botCard', 'data-bot-id': account.botId },
    h('div', { className: 'ddt-cardBody dim-botCardBody' },
      h('div', { className: 'ddt-accountTop dim-botCardTop' },
        h('div', { className: 'ddt-accountIdentity dim-botIdentity' },
          h('div', {
            className: 'ddt-avatar dim-botAvatar dwa-avatar',
            'aria-hidden': 'true',
          }, h(WhatsappLogoGlyph, { size: 29 })),
          h('div', { className: 'dim-botName' },
            h('h3', null, account.bot.name), h('p', null, account.bot.idMasked))),
        h(BotStatusMeta, {
          className: 'ddt-health',
          dotClassName: 'ddt-dot',
          tone,
          stateLabel,
          lastCheckedAt: account.health.lastCheckedAt,
          formatCheckedTime: checkedTime,
        })),
      h(WorkspaceEditor, {
        workspace: account.workspace,
        disabled: Boolean(busy),
        onSave: onWorkspaceSave,
      }),
      h(AgentPresetEditor, {
        agentPreset: account.agentPreset,
        disabled: Boolean(busy),
        onSave: onAgentPresetSave,
      }),
      h(WhatsappAccessSettings, {
        account,
        busy: Boolean(busy),
        onSave: onAccessPolicySave,
      }),
      h('div', { className: 'ddt-accountFooter dim-cardFooter' },
        h('div', { className: 'dim-cardFooterLayout' },
          h('div', { className: 'ddt-actions dim-cardActions' },
            h(Button, {
              className: 'dim-cardAction', onClick: onReconnect, disabled: Boolean(busy), loading: busy === 'reconnect', }, account.connected ? '检查连接' : '重试连接'),
            h(Button, {
              className: 'dim-cardAction', kind: 'danger', onClick: onRequestRemove, disabled: Boolean(busy),
            }, '移除接入')),
          summary ? h('div', { className: 'ddt-summary dim-cardSummary' }, summary) : null,
          account.lastMessageError ? h(LastMessageErrorSummary, {
            className: 'ddt-summary',
            error: account.lastMessageError,
          }) : null,
          testNotice ? h(FeedbackToast, { text: testNotice }) : null))),
    removing ? h(RemoveConfirmation, {
      account,
      busy: busy === 'delete',
      error: removeError,
      feedbackSequence: removeFeedbackSequence,
      onConfirm: onConfirmRemove,
      onCancel: onCancelRemove,
    }) : null);
}

export function WhatsappSettingsTab({ rpcCall }) {
  const [model, setModel] = React.useState({
    phase: 'loading', bots: [], totals: { configured: 0, connected: 0 }, error: null,
    agentPresetCatalog: EMPTY_AGENT_PRESET_CATALOG,
  });
  const [provision, setProvision] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [busyByBot, setBusyByBot] = React.useState({});
  const [testNoticeByBot, setTestNoticeByBot] = React.useState({});
  const [removeTarget, setRemoveTarget] = React.useState(null);
  const [actionError, setActionError] = React.useState(null);
  const [removeErrorsByBot, setRemoveErrorsByBot] = React.useState({});
  const [now, setNow] = React.useState(Date.now());
  const mounted = React.useRef(true);
  const workspaceFence = useWorkspaceSnapshotFence();
  const addButtonRef = React.useRef(null);

  React.useEffect(() => {
    const disposeDingtalk = installDingtalkStyles();
    const disposeWhatsapp = installWhatsappStyles();
    mounted.current = true;
    return () => {
      mounted.current = false;
      disposeWhatsapp();
      disposeDingtalk();
    };
  }, []);

  const invoke = React.useCallback(async (endpoint, payload = {}, signal) => {
    if (typeof rpcCall !== 'function') throw new TypeError('WhatsApp 设置页缺少 RPC 连接');
    return unwrapRpcResult(await rpcCall(endpoint, payload, signal));
  }, [rpcCall]);

  const loadStatus = React.useCallback(async ({ signal, silent = false, restore = false } = {}) => {
    const workspaceVersion = workspaceFence.beginStatus();
    if (workspaceVersion === null) return undefined;
    if (!silent && mounted.current) setModel((current) => ({ ...current, phase: 'loading', error: null }));
    try {
      const snapshot = normalizeSnapshot(await invoke(WHATSAPP_ENDPOINTS.status, {}, signal));
      if (!mounted.current || signal?.aborted
        || !workspaceFence.canCommitStatus(workspaceVersion)) return undefined;
      setModel({
        phase: 'ready', bots: snapshot.bots, totals: snapshot.totals, error: null,
        agentPresetCatalog: snapshot.agentPresetCatalog ?? EMPTY_AGENT_PRESET_CATALOG,
      });
      if (restore && snapshot.provisioning) setProvision({
        ...snapshot.provisioning,
        durationMs: Math.max(1, snapshot.provisioning.expiresAt - Date.now()),
      });
      return snapshot;
    } catch (error) {
      if (error?.name !== 'AbortError' && mounted.current && !signal?.aborted
        && workspaceFence.canCommitStatus(workspaceVersion)) {
        setModel((current) => ({
          ...current,
          phase: silent ? current.phase : 'error',
          error: presentError(error),
        }));
      }
      return undefined;
    }
  }, [invoke, workspaceFence]);

  React.useEffect(() => {
    const controller = new AbortController();
    void loadStatus({ signal: controller.signal, restore: true });
    return () => controller.abort();
  }, [loadStatus]);

  React.useEffect(() => {
    if (model.phase !== 'ready') return undefined;
    const controller = new AbortController();
    const timer = window.setInterval(
      () => void loadStatus({ signal: controller.signal, silent: true }),
      15_000,
    );
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [loadStatus, model.phase]);

  React.useEffect(() => {
    if (!provision || !ACTIVE_STATES.has(provision.status)) return undefined;
    const timer = window.setInterval(() => mounted.current && setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [provision?.attemptId, provision?.status]);

  const startProvisioning = React.useCallback(async (replace = false) => {
    setBusy(true);
    try {
      if (replace && provision?.attemptId) {
        await invoke(WHATSAPP_ENDPOINTS.cancelProvisioning, { attemptId: provision.attemptId });
      }
      if (!mounted.current) return;
      setProvision({ status: 'starting' });
      const started = normalizeProvisioning(await invoke(WHATSAPP_ENDPOINTS.beginProvisioning, {}));
      if (!mounted.current) return;
      setNow(Date.now());
      setProvision({ ...started, durationMs: Math.max(1, started.expiresAt - Date.now()) });
    } catch (error) {
      if (mounted.current) setProvision({ status: 'failed', error: presentError(error) });
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [invoke, provision?.attemptId]);

  const closeProvision = React.useCallback(async () => {
    setBusy(true);
    try {
      if (provision?.attemptId && ACTIVE_STATES.has(provision.status)) {
        await invoke(WHATSAPP_ENDPOINTS.cancelProvisioning, { attemptId: provision.attemptId });
      }
      if (mounted.current) {
        setProvision(null);
        setActionError(null);
      }
    } catch (cause) {
      if (mounted.current) setActionError((current) => ({
        message: cause?.message ?? '操作失败，请稍后重试。',
        sequence: (current?.sequence ?? 0) + 1,
      }));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [invoke, provision?.attemptId, provision?.status]);

  React.useEffect(() => {
    const attemptId = provision?.attemptId;
    if (!attemptId || !ACTIVE_STATES.has(provision.status)) return undefined;
    const controller = new AbortController();
    let disposed = false;
    let timer;
    const schedule = (delay) => {
      if (disposed || controller.signal.aborted) return;
      timer = window.setTimeout(() => void poll(), delay);
    };
    const poll = async () => {
      try {
        const current = normalizeProvisioning(await invoke(
          WHATSAPP_ENDPOINTS.pollProvisioning,
          { attemptId },
          controller.signal,
        ));
        if (disposed || controller.signal.aborted || !mounted.current) return;
        if (current.status === 'connected') {
          setProvision(null);
          await loadStatus({ signal: controller.signal, silent: true });
          return;
        }
        setProvision((previous) => ({
          ...current,
          durationMs: previous?.durationMs ?? Math.max(1, current.expiresAt - Date.now()),
        }));
        if (ACTIVE_STATES.has(current.status)) schedule(current.pollIntervalMs);
      } catch (error) {
        if (!disposed && !controller.signal.aborted && mounted.current) {
          setProvision({ status: 'failed', error: presentError(error) });
        }
      }
    };
    schedule(provision.pollIntervalMs ?? 1_000);
    return () => {
      disposed = true;
      controller.abort();
      if (timer) window.clearTimeout(timer);
    };
  }, [invoke, loadStatus, provision?.attemptId, provision?.status]);

  const botAction = React.useCallback(async (account, operation, endpoint, payload) => {
    const snapshotVersion = workspaceFence.beginMutation();
    setBusyByBot((current) => ({ ...current, [account.botId]: operation }));
    if (operation === 'reconnect') {
      setTestNoticeByBot((current) => {
        const next = { ...current };
        delete next[account.botId];
        return next;
      });
    }
    try {
      const value = await invoke(endpoint, payload);
      const snapshot = normalizeSnapshot(value);
      if (mounted.current && workspaceFence.canCommitMutation(snapshotVersion)) {
        setModel({
          phase: 'ready', bots: snapshot.bots, totals: snapshot.totals, error: null,
          agentPresetCatalog: snapshot.agentPresetCatalog ?? EMPTY_AGENT_PRESET_CATALOG,
        });
        if (operation === 'reconnect') {
          setTestNoticeByBot((current) => ({
            ...current,
            [account.botId]: connectionTestNotice(value),
          }));
        }
      }
    } catch (error) {
      if (operation !== 'reconnect') throw error;
      if (mounted.current && workspaceFence.canCommitMutation(snapshotVersion)) {
        setTestNoticeByBot((current) => ({
          ...current,
          [account.botId]: '连接检查失败，请稍后重试。',
        }));
      }
    } finally {
      const shouldRefresh = workspaceFence.endMutation();
      if (shouldRefresh && mounted.current) void loadStatus({ silent: true });
      if (mounted.current) setBusyByBot((current) => {
        const next = { ...current };
        delete next[account.botId];
        return next;
      });
    }
  }, [invoke, loadStatus, workspaceFence]);

  const botList = model.bots.length > 0
    ? h('section', { className: 'dim-listSection' },
        h(ChannelListHeading, {
          className: 'ddt-listHeading',
          title: '已接入的 WhatsApp 机器人',
          connectionLabel: 'WhatsApp Web',
        }),
        h('ul', { className: 'ddt-list dim-botList' }, model.bots.map((account) =>
          h('li', { key: account.botId }, h(WhatsappAccountCard, {
            account,
            busy: busyByBot[account.botId],
            testNotice: testNoticeByBot[account.botId],
            removing: removeTarget === account.botId,
            removeError: removeErrorsByBot[account.botId]?.message,
            removeFeedbackSequence: removeErrorsByBot[account.botId]?.sequence,
            onReconnect: () => void botAction(
              account,
              'reconnect',
              WHATSAPP_ENDPOINTS.reconnectBot,
              { botId: account.botId, sendTest: true },
            ),
            onWorkspaceSave: (workspace) => botAction(
              account,
              'workspace',
              WHATSAPP_ENDPOINTS.setWorkspace,
              { botId: account.botId, workspace },
            ),
            onAgentPresetSave: (agentPreset) => botAction(
              account,
              'preset',
              WHATSAPP_ENDPOINTS.setAgentPreset,
              { botId: account.botId, agentPreset },
            ),
            onAccessPolicySave: (accessPolicy) => botAction(
              account,
              'access',
              WHATSAPP_ENDPOINTS.setAccessPolicy,
              { botId: account.botId, ...accessPolicy },
            ),
            onRequestRemove: () => setRemoveTarget(account.botId),
            onCancelRemove: () => setRemoveTarget(null),
            onConfirmRemove: async () => {
              try {
                await botAction(account, 'delete', WHATSAPP_ENDPOINTS.deleteBot, {
                  botId: account.botId,
                  confirm: true,
                });
                if (mounted.current) {
                  setRemoveTarget(null);
                  setRemoveErrorsByBot((current) => {
                    const next = { ...current }; delete next[account.botId]; return next;
                  });
                }
              } catch (cause) {
                if (mounted.current) setRemoveErrorsByBot((current) => ({
                  ...current,
                  [account.botId]: {
                    message: cause?.message ?? '移除失败，请重试。',
                    sequence: (current[account.botId]?.sequence ?? 0) + 1,
                  },
                }));
              }
            },
          })))))
    : null;

  return h(AgentPresetCatalogContext.Provider, {
    value: model.agentPresetCatalog ?? EMPTY_AGENT_PRESET_CATALOG,
  }, h('section', {
    className: 'ddt-page dwa-page dim-channelPage',
    'aria-label': 'WhatsApp 设置',
  },
    actionError ? h(FeedbackToast, { text: actionError.message, tone: 'error', sequence: actionError.sequence }) : null,
    Object.entries(removeErrorsByBot).map(([botId, failure]) => botId !== removeTarget
      ? h(FeedbackToast, { key: botId, text: failure.message, tone: 'error', sequence: failure.sequence }) : null),
  h(Heading, {
    totals: model.totals,
    busy,
    primaryAction: !provision && model.bots.length > 0,
    onAdd: () => void startProvisioning(false),
    addButtonRef,
  }),
  model.phase === 'loading'
    ? h(LoadingView)
    : model.phase === 'error'
      ? h('div', { className: 'ddt-card dim-surfaceCard' },
          h('div', { className: 'ddt-inlineError dim-inlineError' },
            h('h3', null, '无法读取 WhatsApp 机器人状态'),
            h('p', null, model.error?.message),
            h(Button, { onClick: () => void loadStatus() }, '重新读取')))
      : h(React.Fragment, null,
          provision?.status === 'pending'
            ? h(QrPanel, {
                provision,
                now,
                busy,
                onRefresh: () => void startProvisioning(true),
                onCancel: () => void closeProvision(),
              })
            : provision
              ? h(ProvisionView, {
                  provision,
                  busy,
                  onRetry: () => void startProvisioning(true),
                  onClose: () => void closeProvision(),
                })
              : model.bots.length === 0
                ? h(EmptyView, { busy, onStart: () => void startProvisioning(false) })
                : null,
          botList)));
}
