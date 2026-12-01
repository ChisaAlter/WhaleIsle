/**
 * Hybrid execution UI slots:
 * - `sidebar.session.row.badge`: renders "云端沙箱" / "云端·本机运行" / "本地"
 * - `conversation.hero.options`: target selector (本机 / 云端沙箱 / 云端·挂本机 Worktree)
 * - `conversation.session.header.actions`: cloud <-> local handoff action bar & modal
 */

import * as React from 'react';
import { Button, Input, Modal, SettingsSelect } from '@deepseek-ai/dsh-client-ui-primitives';
import muxPkg from '../../../src/shared/cloud-multiplexer/index.js';

const { decodeCloudId } = muxPkg;
const h = React.createElement;

/**
 * Determine execution badge classification for a sidebar session row.
 * @param {string} sessionId
 * @param {Record<string, any>} state
 * @param {any} [sessionMeta]
 * @returns {'cloud-local' | 'cloud-sandbox' | 'local' | null}
 */
export function resolveSessionBadgeKind(sessionId, state, sessionMeta) {
  const decoded = decodeCloudId(sessionId);
  if (decoded) {
    const tracked = state.sessionTargets?.[sessionId];
    if (
      tracked === 'cloud-local-target'
      || sessionMeta?.targetMode === 'local-target'
      || sessionMeta?.executionTarget?.kind === 'local-daemon'
    ) {
      return 'cloud-local';
    }
    return 'cloud-sandbox';
  }
  if (state.signedIn) {
    return 'local';
  }
  return null;
}

/**
 * Create `sidebar.session.row.badge` component.
 * @param {{ useCloudState: () => Record<string, any> }} deps
 */
export function createSessionRowBadge({ useCloudState }) {
  /** @param {{ sessionId: string, useSessions?: Function, t: Function }} props */
  return function CloudSessionRowBadge({ sessionId, useSessions, t }) {
    const state = useCloudState();
    const sessionMeta = typeof useSessions === 'function'
      ? useSessions((s) => s?.byId?.[sessionId])
      : undefined;
    const kind = resolveSessionBadgeKind(sessionId, state, sessionMeta);
    if (!kind) return null;
    const className = kind === 'cloud-local'
      ? 'dshc-badge dshc-badgeHybrid'
      : kind === 'cloud-sandbox'
        ? 'dshc-badge dshc-badgeCloud'
        : 'dshc-badge';
    const labelKey = kind === 'cloud-local'
      ? 'badge.cloudLocal'
      : kind === 'cloud-sandbox'
        ? 'badge.cloudSandbox'
        : 'badge.local';
    return h('span', { className, 'data-cloud-badge': kind }, t(labelKey));
  };
}

/**
 * Create `conversation.hero.options` execution-target selector.
 * @param {{ cloudStore: any, useCloudState: () => Record<string, any> }} deps
 */
export function createHeroTargetSelector({ cloudStore, useCloudState }) {
  /** @param {{ t: Function }} props */
  return function HeroTargetSelector({ t }) {
    const state = useCloudState();
    if (!cloudStore.isAvailable() || !state.signedIn) return null;
    return h(
      'div',
      { className: 'dshc-heroTarget', 'data-cloud-target-selector': 'true' },
      h(SettingsSelect, {
        variant: 'inline',
        portal: true,
        value: state.executionTarget || 'local',
        options: [
          { id: 'local', label: t('target.local') },
          { id: 'cloud-sandbox', label: t('target.cloudSandbox') },
          { id: 'cloud-local-target', label: t('target.cloudLocalWorktree') },
        ],
        onChange: (next) => cloudStore.setExecutionTarget(next),
        'aria-label': t('target.label'),
      }),
    );
  };
}

/**
 * Invoke `exportSessionToCloud` / `importSessionFromCloud` via `cloudStore` or direct desktop bridge.
 * @param {any} cloudStore
 * @param {'exportSessionToCloud' | 'importSessionFromCloud'} method
 * @param {Record<string, any>} payload
 */
async function invokeBundleBridge(cloudStore, method, payload) {
  try {
    if (typeof cloudStore?.[method] === 'function') {
      const res = await cloudStore[method](payload);
      if (res && typeof res === 'object') return res;
    }
    const bridgeFn = globalThis?.window?.shell?.cloud?.[method];
    if (typeof bridgeFn === 'function') {
      const raw = await bridgeFn(payload);
      return raw && typeof raw === 'object' ? raw : { ok: true };
    }
    return { ok: false, error: `${method} unavailable` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function buildImportPayload({ decoded, activeSpaceId, cloudSessionInput, bundleIdInput, workspaceInput, cwd }) {
  const trimmedSession = cloudSessionInput.trim();
  const explicitDecoded = trimmedSession ? decodeCloudId(trimmedSession) : null;
  const targetSpaceId = explicitDecoded?.spaceId || decoded?.spaceId || activeSpaceId;
  const targetCloudId = explicitDecoded?.rawId || trimmedSession || (decoded ? decoded.rawId : '');
  const trimmedBundleId = bundleIdInput.trim();
  if (!targetSpaceId || (!targetCloudId && !trimmedBundleId)) return null;
  const targetWorkspace = workspaceInput.trim() || (typeof cwd === 'string' ? cwd : '');
  return {
    targetCloudId,
    trimmedBundleId,
    payload: {
      spaceId: targetSpaceId,
      ...(targetCloudId ? { sessionId: targetCloudId, cloudSessionId: targetCloudId } : {}),
      ...(trimmedBundleId ? { bundleId: trimmedBundleId } : {}),
      ...(targetWorkspace ? { targetWorkspacePath: targetWorkspace } : {}),
    },
  };
}

/**
 * Derive human-readable bundle migration feedback from local action result or store state.
 * @param {{ localFeedback: { kind: 'ok' | 'error', text: string } | null, state: Record<string, any>, t: Function }} opts
 */
function resolveBundleFeedback({ localFeedback, state, t }) {
  if (localFeedback) return localFeedback;
  const last = state?.lastBundleMigration;
  if (!last || typeof last !== 'object') return null;
  if (last.ok === false) {
    return { kind: 'error', text: t('bundle.failed', { error: last.error || state.error || 'failed' }) };
  }
  if (last.direction === 'export') {
    const id = last.cloudSessionId || last.sessionId || last.bundleId || '-';
    return { kind: 'ok', text: t('bundle.exportSuccess', { id }) };
  }
  if (last.direction === 'import') {
    const id = last.localSessionId || last.sessionId || '-';
    return { kind: 'ok', text: t('bundle.importSuccess', { id }) };
  }
  return null;
}

/** @param {Record<string, any>} props */
function HandoffModal({
  modalMode,
  repoPath,
  setRepoPath,
  snapshotId,
  setSnapshotId,
  buildCmd,
  setBuildCmd,
  busy,
  onClose,
  onConfirm,
  t,
}) {
  return h(
    Modal,
    {
      open: modalMode !== null,
      onClose: () => { if (!busy) onClose(); },
      title: modalMode === 'toLocal' ? t('handoff.modalLocalTitle') : t('handoff.modalCloudTitle'),
      closeLabel: t('common.close'),
      footer: h(
        React.Fragment,
        null,
        h(
          Button,
          { variant: 'ghost', size: 'sm', disabled: busy, onClick: onClose },
          t('handoff.cancel'),
        ),
        h(
          Button,
          {
            variant: 'primary',
            size: 'sm',
            disabled: busy || !repoPath.trim(),
            loading: busy,
            onClick: () => void onConfirm(),
          },
          t('handoff.confirm'),
        ),
      ),
    },
    h(
      'div',
      { className: 'dshc-col' },
      h(Input, {
        value: repoPath,
        onChange: (e) => setRepoPath(e?.target ? e.target.value : String(e || '')),
        placeholder: t('handoff.targetRepoPlaceholder'),
        'aria-label': t('handoff.targetRepo'),
      }),
      modalMode === 'toLocal'
        ? h(Input, {
          value: snapshotId,
          onChange: (e) => setSnapshotId(e?.target ? e.target.value : String(e || '')),
          placeholder: t('handoff.snapshotPlaceholder'),
          'aria-label': t('handoff.snapshotId'),
        })
        : null,
      modalMode === 'toLocal'
        ? h(Input, {
          value: buildCmd,
          onChange: (e) => setBuildCmd(e?.target ? e.target.value : String(e || '')),
          placeholder: t('handoff.buildCommandPlaceholder'),
          'aria-label': t('handoff.buildCommand'),
        })
        : null,
    ),
  );
}

/** @param {Record<string, any>} props */
function BundleMigrationModal({
  open,
  busy,
  isCloudSession,
  activeSpaceId,
  cloudSessionInput,
  setCloudSessionInput,
  bundleIdInput,
  setBundleIdInput,
  workspaceInput,
  setWorkspaceInput,
  feedback,
  onClose,
  onExport,
  onImport,
  t,
}) {
  return h(
    Modal,
    {
      open,
      onClose: () => { if (!busy) onClose(); },
      title: t('bundle.modalTitle'),
      closeLabel: t('common.close'),
      footer: h(
        React.Fragment,
        null,
        h(
          Button,
          { variant: 'ghost', size: 'sm', disabled: busy, onClick: onClose },
          t('handoff.cancel'),
        ),
        !isCloudSession
          ? h(
            Button,
            {
              variant: 'primary',
              size: 'sm',
              'data-cloud-bundle-submit': 'export',
              disabled: busy || !activeSpaceId,
              loading: busy,
              onClick: () => void onExport(),
            },
            t('bundle.confirmExport'),
          )
          : null,
        h(
          Button,
          {
            variant: isCloudSession ? 'primary' : 'ghost',
            size: 'sm',
            'data-cloud-bundle-submit': 'import',
            disabled: busy || !activeSpaceId || (!isCloudSession && !cloudSessionInput.trim() && !bundleIdInput.trim()),
            loading: busy,
            onClick: () => void onImport(),
          },
          t('bundle.confirmImport'),
        ),
      ),
    },
    h(
      'div',
      { className: 'dshc-col', 'data-cloud-bundle-panel': 'true' },
      h('div', { className: 'dshc-caption' }, isCloudSession ? t('bundle.modalImportDesc') : t('bundle.modalExportDesc')),
      h(Input, {
        value: cloudSessionInput,
        onChange: (e) => setCloudSessionInput(e?.target ? e.target.value : String(e || '')),
        placeholder: t('bundle.cloudSessionPlaceholder'),
        'aria-label': t('bundle.cloudSessionId'),
      }),
      h(Input, {
        value: bundleIdInput,
        onChange: (e) => setBundleIdInput(e?.target ? e.target.value : String(e || '')),
        placeholder: t('bundle.bundleIdPlaceholder'),
        'aria-label': t('bundle.bundleId'),
      }),
      h(Input, {
        value: workspaceInput,
        onChange: (e) => setWorkspaceInput(e?.target ? e.target.value : String(e || '')),
        placeholder: t('bundle.targetWorkspacePlaceholder'),
        'aria-label': t('bundle.targetWorkspace'),
      }),
      feedback
        ? h(
          'div',
          {
            className: feedback.kind === 'error' ? 'dshc-bundleFeedbackErr' : 'dshc-bundleFeedbackOk',
            'data-cloud-bundle-modal-feedback': feedback.kind,
          },
          feedback.text,
        )
        : null,
    ),
  );
}

/**
 * Create `conversation.session.header.actions` hybrid handoff bar.
 * @param {{ cloudStore: any, useCloudState: () => Record<string, any> }} deps
 */
export function createSessionHandoffActions({ cloudStore, useCloudState }) {
  /** @param {{ sessionId?: string, useSessions?: Function, t: Function }} props */
  return function CloudSessionHeaderActions({ sessionId, useSessions, t }) {
    const state = useCloudState();
    const cwd = typeof useSessions === 'function'
      ? useSessions((s) => (sessionId ? s?.byId?.[sessionId]?.cwd : undefined))
      : undefined;
    const [modalMode, setModalMode] = React.useState(/** @type {'toLocal' | 'toCloud' | null} */ (null));
    const [bundleOpen, setBundleOpen] = React.useState(false);
    const [bundleBusy, setBundleBusy] = React.useState(false);
    const [repoPath, setRepoPath] = React.useState('');
    const [snapshotId, setSnapshotId] = React.useState('latest');
    const [buildCmd, setBuildCmd] = React.useState('');
    const [cloudSessionInput, setCloudSessionInput] = React.useState('');
    const [bundleIdInput, setBundleIdInput] = React.useState('');
    const [workspaceInput, setWorkspaceInput] = React.useState('');
    const [localFeedback, setLocalFeedback] = React.useState(/** @type {{ kind: 'ok' | 'error', text: string } | null} */ (null));

    if (!cloudStore.isAvailable() || !state.signedIn || !sessionId) return null;

    const decoded = decodeCloudId(sessionId);
    const activeSpaceId = decoded?.spaceId || state.activeSpaceId || '';
    const isBusy = Boolean(state.busy || bundleBusy);

    const openDialog = (mode) => {
      setRepoPath(typeof cwd === 'string' ? cwd : '');
      setSnapshotId('latest');
      setBuildCmd('');
      setModalMode(mode);
    };

    const openBundlePanel = () => {
      setCloudSessionInput(decoded ? decoded.rawId : '');
      setBundleIdInput('');
      setWorkspaceInput(typeof cwd === 'string' ? cwd : '');
      setBundleOpen(true);
    };

    const submitHandoff = async () => {
      const trimmedPath = repoPath.trim();
      if (!trimmedPath || !activeSpaceId) return;
      if (modalMode === 'toLocal') {
        await cloudStore.handoffToLocal({
          spaceId: activeSpaceId,
          sessionId: decoded ? decoded.rawId : sessionId,
          snapshotId: snapshotId.trim() || 'latest',
          targetRepoPath: trimmedPath,
          ...(buildCmd.trim() ? { runBuildCommand: buildCmd.trim() } : {}),
        });
      } else if (modalMode === 'toCloud') {
        await cloudStore.handoffToCloud({
          spaceId: activeSpaceId,
          sessionId: decoded ? decoded.rawId : sessionId,
          sourceRepoPath: trimmedPath,
        });
      }
      setModalMode(null);
    };

    const runExportBundle = async () => {
      if (!activeSpaceId) return;
      setLocalFeedback(null);
      setBundleBusy(true);
      const workspacePath = workspaceInput.trim() || (typeof cwd === 'string' ? cwd : '');
      const res = await invokeBundleBridge(cloudStore, 'exportSessionToCloud', {
        localSessionId: sessionId,
        sessionId,
        spaceId: activeSpaceId,
        ...(workspacePath ? { workspacePath } : {}),
      });
      setBundleBusy(false);
      if (res.ok === false) {
        setLocalFeedback({ kind: 'error', text: t('bundle.failed', { error: res.error || 'export failed' }) });
        return;
      }
      const data = res.result && typeof res.result === 'object' ? res.result : res;
      const exportedId = data.cloudSessionId || data.sessionId || data.bundleId || activeSpaceId;
      setLocalFeedback({ kind: 'ok', text: t('bundle.exportSuccess', { id: exportedId }) });
      setBundleOpen(false);
    };

    const runImportBundle = async () => {
      const built = buildImportPayload({ decoded, activeSpaceId, cloudSessionInput, bundleIdInput, workspaceInput, cwd });
      if (!built) return;
      setLocalFeedback(null);
      setBundleBusy(true);
      const res = await invokeBundleBridge(cloudStore, 'importSessionFromCloud', built.payload);
      setBundleBusy(false);
      if (res.ok === false) {
        setLocalFeedback({ kind: 'error', text: t('bundle.failed', { error: res.error || 'import failed' }) });
        return;
      }
      const data = res.result && typeof res.result === 'object' ? res.result : res;
      const localId = data.localSessionId || data.sessionId || built.targetCloudId || built.trimmedBundleId;
      setLocalFeedback({ kind: 'ok', text: t('bundle.importSuccess', { id: localId }) });
      setBundleOpen(false);
    };

    const actionButton = decoded
      ? h(
        Button,
        {
          variant: 'ghost',
          size: 'sm',
          disabled: isBusy,
          'data-cloud-handoff': 'to-local',
          onClick: () => openDialog('toLocal'),
        },
        t('handoff.toLocal'),
      )
      : h(
        Button,
        {
          variant: 'ghost',
          size: 'sm',
          disabled: isBusy || !activeSpaceId,
          'data-cloud-handoff': 'to-cloud',
          onClick: () => openDialog('toCloud'),
        },
        t('handoff.toCloud'),
      );

    const quickBundleButton = decoded
      ? h(
        Button,
        {
          variant: 'ghost',
          size: 'sm',
          disabled: isBusy || !activeSpaceId,
          'data-cloud-bundle': 'import',
          onClick: () => void runImportBundle(),
        },
        t('bundle.import'),
      )
      : h(
        Button,
        {
          variant: 'ghost',
          size: 'sm',
          disabled: isBusy || !activeSpaceId,
          'data-cloud-bundle': 'export',
          onClick: () => void runExportBundle(),
        },
        t('bundle.export'),
      );

    const feedback = resolveBundleFeedback({ localFeedback, state, t });

    return h(
      'div',
      { className: 'dshc-headerActions' },
      actionButton,
      quickBundleButton,
      h(
        Button,
        {
          variant: 'ghost',
          size: 'sm',
          disabled: isBusy,
          'data-cloud-bundle': 'panel',
          onClick: openBundlePanel,
        },
        t('bundle.panelToggle'),
      ),
      feedback
        ? h(
          'span',
          {
            className: feedback.kind === 'error' ? 'dshc-bundleFeedbackErr' : 'dshc-bundleFeedbackOk',
            'data-cloud-bundle-feedback': feedback.kind,
          },
          feedback.text,
        )
        : null,
      h(HandoffModal, {
        modalMode,
        repoPath,
        setRepoPath,
        snapshotId,
        setSnapshotId,
        buildCmd,
        setBuildCmd,
        busy: isBusy,
        onClose: () => setModalMode(null),
        onConfirm: submitHandoff,
        t,
      }),
      h(BundleMigrationModal, {
        open: bundleOpen,
        busy: isBusy,
        isCloudSession: Boolean(decoded),
        activeSpaceId,
        cloudSessionInput,
        setCloudSessionInput,
        bundleIdInput,
        setBundleIdInput,
        workspaceInput,
        setWorkspaceInput,
        feedback,
        onClose: () => setBundleOpen(false),
        onExport: runExportBundle,
        onImport: runImportBundle,
        t,
      }),
    );
  };
}
