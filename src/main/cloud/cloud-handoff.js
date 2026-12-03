'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const { decodeRemoteHandoffPayload, runLocalBuildCommand } = require('./cloud-api');
const { createCloudError, isPlainObject, normalizeNonEmptyId } = require('./crypto-envelope');
const handoffSnapshot = require('./handoff-snapshot');

const DAY_MS = 24 * 60 * 60 * 1000;
const RUN_DEFAULT_ALLOWLIST = Object.freeze([
  'fs.list',
  'fs.read',
  'fs.stat',
  'fs.write',
  'git.status',
  'git.diff',
  'git.log',
  'git.branch_list',
  'worktree_list',
  'worktree_ensure',
  'worktree_restore',
  'handoff_probe',
  'handoff_capture',
  'handoff_restore',
  'dev_loop_start',
  'dev_loop_stop',
  'dev_loop_status',
  'ports.list',
  'ports.forward',
  'ports.close',
]);

/**
 * Resolve path-prefix grant list from optional `workspacePath` validated against `workspaceAuthority`.
 * @param {any} authority
 * @param {Record<string, any>} payload
 * @param {'read-only' | 'run'} allowedTier
 * @returns {string[]}
 */
function resolveStandingPathPrefixes(authority, payload, allowedTier) {
  if (Array.isArray(payload.pathPrefixes) && payload.pathPrefixes.length > 0) {
    return payload.pathPrefixes;
  }
  if (typeof payload.workspacePath === 'string' && payload.workspacePath.trim()) {
    const authorized = authority.resolveAuthorizedCwd(payload.workspacePath);
    if (!authorized) {
      throw createCloudError('WORKSPACE_UNAUTHORIZED', 'standing-grant workspacePath is outside workspace-authority');
    }
    return ['.'];
  }
  if (allowedTier === 'run' && !payload.logicalRepoKey && !Array.isArray(payload.commandPrefixes)) {
    return ['.'];
  }
  return [];
}

/** @type {Record<string, (prompt: Record<string, any>) => Record<string, any>>} */
const NATIVE_PROMPT_BUILDERS = {
  'trust-mode-downgrade': (prompt) => ({
    title: '确认降低本机设备信任等级',
    message: `将本地设备信任策略从 ${prompt.fromMode} 降级为 ${prompt.toMode}`,
    detail: prompt.reason
      ? `降级后远程智能体可执行更多本机操作。原因：${String(prompt.reason)}`
      : '降级后远程智能体可执行更多本机操作，请确认您明确信任当前操作来源。',
    confirmLabel: '确认降级',
  }),
  'standing-grant': (prompt) => {
    const grant = prompt.grant || {};
    const tools = Array.isArray(grant.toolAllowlist) ? grant.toolAllowlist.slice(0, 6).join(', ') : '';
    const days = grant.expiresAtMs && grant.createdAtMs
      ? Math.max(1, Math.round((grant.expiresAtMs - grant.createdAtMs) / DAY_MS))
      : 7;
    return {
      title: '确认授予长期免确认权限（不超过 30 天）',
      message: `允许 Space ${grant.spaceId || ''} 在 ${days} 天内自动执行 ${grant.allowedTier || ''} 操作`,
      detail: `授权工具：${tools || '已限定白名单'}。请仅在受信任的工作区授予此权限。`,
      confirmLabel: '确认授权',
    };
  },
  'trust-reset': (prompt) => ({
    title: '确认重置被锁定的设备信任配置',
    message: '检测到本地信任密封异常，重置将重建受信任基线并保持 enforce 模式',
    detail: `原因：${String(prompt.reason || 'seal-tamper')}`,
    confirmLabel: '确认重置',
  }),
  'inbound-action': (prompt) => {
    const req = prompt.request || {};
    const cmdLine = req.command ? `\n命令：${String(req.command)}` : '';
    return {
      title: '确认远程云端执行本地操作',
      message: `允许云端智能体执行 ${String(req.method || 'unknown')}（${String(prompt.tier || 'run')}）`,
      detail: `工作区：${String(req.cwd || '未指定')}${cmdLine}`,
      cancelLabel: '拒绝',
      confirmLabel: '仅允许这一次',
    };
  },
};

/**
 * Prompt the user via native OS dialog (`presentNativeMessageBox`) with the
 * cancel button explicitly pinned to both `defaultId` and `cancelId` (index 0).
 * @param {((options: Record<string, any>) => Promise<{ response?: number, checkboxChecked?: boolean }>) | undefined} presentBox
 * @param {Record<string, any>} prompt
 * @returns {Promise<boolean>}
 */
async function runNativeTrustDialog(presentBox, prompt) {
  const builder = prompt && typeof prompt.kind === 'string' ? NATIVE_PROMPT_BUILDERS[prompt.kind] : null;
  if (!presentBox || !builder) return false;
  const spec = builder(prompt);
  const res = await presentBox({
    type: 'warning',
    title: spec.title,
    message: spec.message,
    detail: spec.detail,
    buttons: [spec.cancelLabel || '取消', spec.confirmLabel],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  return Boolean(res && res.response === 1);
}

/**
 * Pull cloud handoff packfile, verify SHA-256 and workspace bounds, restore into
 * isolated/authorized worktree, and run optional local build command.
 * @param {{
 *   session: { serverOrigin: string, accessToken: string } | null,
 *   authority: any,
 *   apiClient: { fetchHandoff: (origin: string, token: string, spaceId: string, snapshotId: string) => Promise<any> },
 *   trackTask: (task: { kind: 'cloud-handoff', id: string, method: string, spaceId: string }) => () => void,
 * }} ctx
 * @param {Record<string, any>} payload
 */
async function performHandoffToLocal(ctx, payload) {
  if (!isPlainObject(payload)) {
    throw createCloudError('VALIDATION_ERROR', 'handoffToLocal payload must be an object');
  }
  if (!ctx.session) {
    throw createCloudError('CLOUD_NOT_SIGNED_IN', 'Cloud sign-in required for handoffToLocal');
  }
  const spaceId = normalizeNonEmptyId(payload.spaceId, 'spaceId', 256);
  const sessionId = normalizeNonEmptyId(payload.sessionId, 'sessionId', 256);
  const snapshotId = normalizeNonEmptyId(payload.snapshotId, 'snapshotId', 256);
  const targetCwd = ctx.authority.resolveAuthorizedCwd(payload.targetRepoPath);
  if (!targetCwd) {
    throw createCloudError('WORKSPACE_UNAUTHORIZED', 'targetRepoPath is outside workspace-authority');
  }

  const taskId = `handoff-local-${crypto.randomUUID().slice(0, 8)}`;
  const doneTask = ctx.trackTask({ kind: 'cloud-handoff', id: taskId, method: 'handoffToLocal', spaceId });
  try {
    const remote = await ctx.apiClient.fetchHandoff(ctx.session.serverOrigin, ctx.session.accessToken, spaceId, snapshotId);
    const decoded = decodeRemoteHandoffPayload(remote);
    const restored = await handoffSnapshot.restoreToWorktree({
      targetWorktreePath: targetCwd,
      packBuffer: decoded.packBuffer,
      expectedBundleSha256: decoded.bundleSha256,
      snapshotCommitSha: decoded.snapshotCommitSha,
      refName: decoded.refName,
      expectedBaseSha: decoded.expectedBaseSha,
      requireUntouched: payload.requireUntouched !== false,
      workspaceAuthority: ctx.authority,
    });

    let buildResult = null;
    if (typeof payload.runBuildCommand === 'string' && payload.runBuildCommand.trim()) {
      buildResult = await runLocalBuildCommand(targetCwd, payload.runBuildCommand.trim());
    }
    return { ...restored, spaceId, sessionId, snapshotId, buildResult };
  } finally {
    doneTask();
  }
}

/**
 * Capture lossless snapshot of `sourceRepoPath` and upload packfile to Wisle-Cloud.
 * @param {{
 *   session: { serverOrigin: string, accessToken: string } | null,
 *   authority: any,
 *   apiClient: { uploadHandoff: (origin: string, token: string, spaceId: string, body: any) => Promise<any> },
 *   trackTask: (task: { kind: 'cloud-handoff', id: string, method: string, spaceId: string }) => () => void,
 * }} ctx
 * @param {Record<string, any>} payload
 */
async function performHandoffToCloud(ctx, payload) {
  if (!isPlainObject(payload)) {
    throw createCloudError('VALIDATION_ERROR', 'handoffToCloud payload must be an object');
  }
  if (!ctx.session) {
    throw createCloudError('CLOUD_NOT_SIGNED_IN', 'Cloud sign-in required for handoffToCloud');
  }
  const spaceId = normalizeNonEmptyId(payload.spaceId, 'spaceId', 256);
  const sessionId = normalizeNonEmptyId(payload.sessionId, 'sessionId', 256);
  const sourceCwd = ctx.authority.resolveAuthorizedCwd(payload.sourceRepoPath);
  if (!sourceCwd) {
    throw createCloudError('WORKSPACE_UNAUTHORIZED', 'sourceRepoPath is outside workspace-authority');
  }

  const snapshotId = typeof payload.snapshotId === 'string' && payload.snapshotId.trim()
    ? normalizeNonEmptyId(payload.snapshotId, 'snapshotId', 128)
    : `snap-${crypto.randomUUID().slice(0, 12)}`;
  const taskId = `handoff-cloud-${crypto.randomUUID().slice(0, 8)}`;
  const doneTask = ctx.trackTask({ kind: 'cloud-handoff', id: taskId, method: 'handoffToCloud', spaceId });
  try {
    const captured = await handoffSnapshot.captureSnapshot({
      repoPath: sourceCwd,
      snapshotId,
      workspaceAuthority: ctx.authority,
    });
    const envelope = JSON.stringify({
      format: 'wisle-git-pack-v1',
      snapshotId: captured.snapshotId,
      refName: captured.refName,
      baseSha: captured.baseSha,
      snapshotCommitSha: captured.snapshotCommitSha,
      bundleSha256: captured.bundleSha256,
      fingerprint: captured.fingerprint,
      packBase64: captured.packBuffer.toString('base64'),
    });
    const baseCommitSha = captured.baseSha || 'unborn';
    const untrackedFiles = /** @type {any[]} */ ([]);
    const stageBundleSha256 = crypto.createHash('sha256').update(
      JSON.stringify({
        baseCommitSha,
        patchPayload: envelope,
        untrackedFiles,
      }),
      'utf8',
    ).digest('hex');

    const uploaded = await ctx.apiClient.uploadHandoff(ctx.session.serverOrigin, ctx.session.accessToken, spaceId, {
      logicalRepoKey: typeof payload.logicalRepoKey === 'string' && payload.logicalRepoKey.trim()
        ? payload.logicalRepoKey.trim()
        : path.basename(sourceCwd),
      branch: typeof payload.branch === 'string' && payload.branch.trim() ? payload.branch.trim() : 'HEAD',
      baseCommitSha,
      patchPayload: envelope,
      bundleSha256: stageBundleSha256,
    });
    return {
      ok: true,
      spaceId,
      sessionId,
      handoffId: uploaded?.handoffId || uploaded?.id || snapshotId,
      snapshotId: captured.snapshotId,
      snapshotCommitSha: captured.snapshotCommitSha,
      bundleSha256: captured.bundleSha256,
      stagedFiles: captured.stagedFiles,
      unstagedFiles: captured.unstagedFiles,
      untrackedFiles: captured.untrackedFiles,
    };
  } finally {
    doneTask();
  }
}

module.exports = {
  DAY_MS,
  RUN_DEFAULT_ALLOWLIST,
  resolveStandingPathPrefixes,
  runNativeTrustDialog,
  performHandoffToLocal,
  performHandoffToCloud,
};
