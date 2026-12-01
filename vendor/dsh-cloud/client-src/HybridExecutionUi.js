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
    const [repoPath, setRepoPath] = React.useState('');
    const [snapshotId, setSnapshotId] = React.useState('latest');
    const [buildCmd, setBuildCmd] = React.useState('');

    if (!cloudStore.isAvailable() || !state.signedIn || !sessionId) return null;

    const decoded = decodeCloudId(sessionId);
    const activeSpaceId = decoded?.spaceId || state.activeSpaceId || '';

    const openDialog = (mode) => {
      setRepoPath(typeof cwd === 'string' ? cwd : '');
      setSnapshotId('latest');
      setBuildCmd('');
      setModalMode(mode);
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

    const actionButton = decoded
      ? h(
        Button,
        {
          variant: 'ghost',
          size: 'sm',
          disabled: state.busy,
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
          disabled: state.busy || !activeSpaceId,
          'data-cloud-handoff': 'to-cloud',
          onClick: () => openDialog('toCloud'),
        },
        t('handoff.toCloud'),
      );

    return h(
      'div',
      { className: 'dshc-headerActions' },
      actionButton,
      h(
        Modal,
        {
          open: modalMode !== null,
          onClose: () => { if (!state.busy) setModalMode(null); },
          title: modalMode === 'toLocal' ? t('handoff.modalLocalTitle') : t('handoff.modalCloudTitle'),
          closeLabel: t('common.close'),
          footer: h(
            React.Fragment,
            null,
            h(
              Button,
              { variant: 'ghost', size: 'sm', disabled: state.busy, onClick: () => setModalMode(null) },
              t('handoff.cancel'),
            ),
            h(
              Button,
              { variant: 'primary', size: 'sm', disabled: state.busy || !repoPath.trim(), loading: state.busy, onClick: () => void submitHandoff() },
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
      ),
    );
  };
}
