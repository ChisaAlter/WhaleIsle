/**
 * Wisle Cloud — Remote Local Device & Capy Handoff / DevLoop agent tools (`remote-device-tools.js`).
 *
 * Activation fence:
 *   Registers ONLY inside isolated cloud space runners where:
 *   - `env.WISLE_RUNNER_ISOLATED === '1'`
 *   - `env.WISLE_CLOUD_CONTROL_URL` is non-empty
 *   - `env.WISLE_SPACE_ID` is non-empty
 *   In pure local desktop or unconfigured environments, performs zero registrations and zero side effects.
 *
 * NOTE: `src/main/model-tool-effects.test.js` statically scans every `name: '...'`
 * literal in files containing `tools.register` or `defineTool`. Keep ONLY the 8
 * tool names as `name: '...'` literals in this file.
 */

import path from 'node:path';
import {
  EXEC_TIMEOUT_MS,
  createControlRequester,
  definedProps,
  extractStagedRestoreParams,
  isRemoteDeviceToolsEnabled,
  resolveDefineToolAsync,
  resolveDefineToolSync,
  resolveRemoteDeviceToolsConfig,
} from './remote-device-client.js';

const STRUCTURED_OUTPUT = {
  schema: /** @type {const} */ ({
    type: 'object',
    additionalProperties: true,
    properties: {
      ok: { type: 'boolean', required: true },
    },
  }),
  render: (_args, value) => [{
    type: /** @type {const} */ ('text'),
    text: typeof value === 'string' ? value : JSON.stringify(value, null, 2),
  }],
};

/**
 * Build the 8 remote device / handoff / dev-loop tool definitions using `defineTool`.
 * @param {{ defineTool: Function, config: NonNullable<ReturnType<typeof resolveRemoteDeviceToolsConfig>>, fetchImpl: typeof fetch, token?: string }} deps
 * @returns {any[]}
 */
export function buildRemoteDeviceTools({ defineTool, config, fetchImpl, token }) {
  const { request, deviceRpc } = createControlRequester({ config, fetchImpl, token });

  const localDevicesTool = defineTool({
    name: 'wisle_local_devices',
    description: 'List paired local target devices registered in the current Wisle Cloud Space along with online/busy status and capabilities.',
    parameters: {
      spaceId: { type: 'string', description: 'Optional Space ID override; defaults to current WISLE_SPACE_ID.' },
      onlineOnly: { type: 'boolean', description: 'When true, filter out offline and revoked devices.' },
    },
    output: STRUCTURED_OUTPUT,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const targetSpaceId = args.spaceId?.trim() || config.spaceId;
      let res = await request('GET', `/api/v1/spaces/${encodeURIComponent(targetSpaceId)}/devices`, {
        signal: exec?.signal,
        spaceId: targetSpaceId,
      });
      if (!res.ok && res.unrouted404) {
        res = await request('GET', `/api/v1/devices?spaceId=${encodeURIComponent(targetSpaceId)}`, {
          signal: exec?.signal,
          spaceId: targetSpaceId,
        });
      }
      if (!res.ok) return res;
      const rawItems = Array.isArray(res.data?.items)
        ? res.data.items
        : (Array.isArray(res.data?.devices) ? res.data.devices : (Array.isArray(res.data) ? res.data : []));
      const isOnline = (dev) => dev?.status === 'online_idle' || dev?.status === 'busy' || dev?.status === 'online';
      const devices = args.onlineOnly ? rawItems.filter(isOnline) : rawItems;
      return {
        ok: true,
        spaceId: targetSpaceId,
        totalCount: rawItems.length,
        onlineCount: rawItems.filter(isOnline).length,
        devices,
      };
    },
  });

  const localExecTool = defineTool({
    name: 'wisle_local_exec',
    description: 'Execute an authorized command or build on a paired local target device via device tunnel RPC (subprocess.exec).',
    timeoutMs: EXEC_TIMEOUT_MS,
    parameters: {
      deviceId: { type: 'string', required: true, description: 'Target local device ID from wisle_local_devices.' },
      command: { type: 'string', required: true, description: 'Executable binary (no shell wrappers).' },
      args: { type: 'array', items: { type: 'string' }, description: 'Command argument array.' },
      cwd: { type: 'string', description: 'Authorized workspace directory on the local device.' },
      workspacePath: { type: 'string', description: 'Authorized workspace root alias on the local device.' },
      logicalRepoKey: { type: 'string', description: 'Optional logical repo key for standing-grant matching.' },
      timeoutMs: { type: 'integer', description: 'Execution timeout in milliseconds (100..120000).' },
      standingGrantId: { type: 'string', description: 'Optional standing-grant ID authorizing this command.' },
      sessionId: { type: 'string', description: 'Optional cloud session ID for audit attribution.' },
    },
    output: STRUCTURED_OUTPUT,
    async execute(args, exec) {
      const rpcParams = definedProps({
        command: args.command,
        args: Array.isArray(args.args) ? args.args : undefined,
        cwd: args.cwd,
        workspacePath: args.workspacePath,
        logicalRepoKey: args.logicalRepoKey,
        timeoutMs: args.timeoutMs,
      });
      const res = await deviceRpc(args.deviceId, 'subprocess.exec', rpcParams, {
        signal: exec?.signal,
        timeoutMs: args.timeoutMs,
        standingGrantId: args.standingGrantId,
        sessionId: args.sessionId,
      });
      if (!res.ok) return res;
      return { ok: true, deviceId: args.deviceId, result: res.result };
    },
  });

  const handoffCaptureTool = defineTool({
    name: 'wisle_handoff_capture',
    description: 'Capture a lossless Git incremental commit/packfile snapshot on a paired local device (handoff_capture) and optionally stage it to Wisle Cloud Handoff.',
    timeoutMs: EXEC_TIMEOUT_MS,
    parameters: {
      deviceId: { type: 'string', required: true, description: 'Target local device ID.' },
      repoPath: { type: 'string', description: 'Local repository path.' },
      workspacePath: { type: 'string', description: 'Authorized workspace path alias.' },
      snapshotId: { type: 'string', description: 'Optional snapshot identifier.' },
      baseSha: { type: 'string', description: 'Optional base commit SHA for delta packfile.' },
      includeUntracked: { type: 'boolean', description: 'Include untracked files (defaults to true).' },
      includePackBase64: { type: 'boolean', description: 'Include base64 packfile bytes in RPC response.' },
      stageToCloud: { type: 'boolean', description: 'When true and packBase64 is returned, stage snapshot to Space handoffs.' },
      logicalRepoKey: { type: 'string', description: 'Logical repo key when staging to cloud.' },
      branch: { type: 'string', description: 'Branch hint when staging to cloud.' },
      standingGrantId: { type: 'string', description: 'Optional standing-grant ID.' },
    },
    output: STRUCTURED_OUTPUT,
    async execute(args, exec) {
      const rpcParams = definedProps({
        repoPath: args.repoPath,
        workspacePath: args.workspacePath,
        snapshotId: args.snapshotId,
        baseSha: args.baseSha,
        includeUntracked: args.includeUntracked,
        includePackBase64: args.includePackBase64,
      });
      const res = await deviceRpc(args.deviceId, 'handoff_capture', rpcParams, {
        signal: exec?.signal,
        standingGrantId: args.standingGrantId,
      });
      if (!res.ok) return res;
      const capture = res.result || {};
      let staged = null;
      if (args.stageToCloud && typeof capture.packBase64 === 'string' && capture.packBase64) {
        const envelope = JSON.stringify({
          format: 'wisle-git-pack-v1',
          snapshotId: capture.snapshotId,
          refName: capture.refName,
          baseSha: capture.baseSha,
          snapshotCommitSha: capture.snapshotCommitSha,
          bundleSha256: capture.bundleSha256,
          fingerprint: capture.fingerprint,
          packBase64: capture.packBase64,
        });
        const stageRes = await request('POST', `/api/v1/spaces/${encodeURIComponent(config.spaceId)}/handoffs`, {
          signal: exec?.signal,
          body: {
            logicalRepoKey: args.logicalRepoKey || path.basename(args.repoPath || args.workspacePath || 'workspace'),
            branch: args.branch || 'HEAD',
            baseCommitSha: capture.baseSha || 'unborn',
            patchPayload: envelope,
            untrackedFiles: [],
          },
        });
        if (!stageRes.ok) return stageRes;
        staged = stageRes.data;
      }
      return { ok: true, deviceId: args.deviceId, capture, ...(staged ? { staged } : {}) };
    },
  });

  const handoffRestoreTool = defineTool({
    name: 'wisle_handoff_restore',
    description: 'Restore a cloud Handoff snapshot into an isolated local worktree on a paired device (handoff_restore) and optionally run a build/test command.',
    timeoutMs: EXEC_TIMEOUT_MS,
    parameters: {
      deviceId: { type: 'string', required: true, description: 'Target local device ID.' },
      handoffId: { type: 'string', description: 'Optional cloud Handoff ID to fetch packfile payload from Space storage.' },
      spaceId: { type: 'string', description: 'Optional Space ID override.' },
      targetWorktreePath: { type: 'string', description: 'Target local worktree directory.' },
      worktreePath: { type: 'string', description: 'Alias for targetWorktreePath.' },
      workspacePath: { type: 'string', description: 'Workspace path alias.' },
      snapshotCommitSha: { type: 'string', description: 'Explicit snapshot commit SHA.' },
      refName: { type: 'string', description: 'Explicit hidden ref name.' },
      packBase64: { type: 'string', description: 'Explicit base64 Git packfile payload.' },
      packPath: { type: 'string', description: 'Local path to staged packfile.' },
      expectedBundleSha256: { type: 'string', description: 'Expected SHA-256 hex digest of packfile.' },
      requireUntouched: { type: 'boolean', description: 'Abort if target worktree was modified (defaults to true).' },
      preserveStaged: { type: 'boolean', description: 'Preserve staged vs unstaged index split.' },
      buildCommand: { type: 'string', description: 'Optional executable to run after restoring the worktree.' },
      buildArgs: { type: 'array', items: { type: 'string' }, description: 'Arguments for optional buildCommand.' },
      standingGrantId: { type: 'string', description: 'Optional standing-grant ID.' },
    },
    output: STRUCTURED_OUTPUT,
    async execute(args, exec) {
      let fetchedParams = {};
      if (args.handoffId && !args.packBase64 && !args.snapshotCommitSha) {
        const targetSpaceId = args.spaceId?.trim() || config.spaceId;
        const fetchRes = await request(
          'GET',
          `/api/v1/spaces/${encodeURIComponent(targetSpaceId)}/handoffs/${encodeURIComponent(args.handoffId)}`,
          { signal: exec?.signal, spaceId: targetSpaceId },
        );
        if (!fetchRes.ok) return fetchRes;
        fetchedParams = extractStagedRestoreParams(fetchRes.data);
      }
      const rpcParams = {
        ...fetchedParams,
        ...definedProps({
          handoffId: args.handoffId,
          targetWorktreePath: args.targetWorktreePath,
          worktreePath: args.worktreePath,
          workspacePath: args.workspacePath,
          snapshotCommitSha: args.snapshotCommitSha,
          refName: args.refName,
          packBase64: args.packBase64,
          packPath: args.packPath,
          expectedBundleSha256: args.expectedBundleSha256,
        }),
        ...(args.requireUntouched !== undefined ? { requireUntouched: args.requireUntouched } : {}),
        ...(args.preserveStaged !== undefined ? { preserveStaged: args.preserveStaged } : {}),
      };
      const res = await deviceRpc(args.deviceId, 'handoff_restore', rpcParams, {
        signal: exec?.signal,
        standingGrantId: args.standingGrantId,
      });
      if (!res.ok) return res;
      let buildResult = null;
      if (args.buildCommand) {
        const cwd = args.targetWorktreePath || args.worktreePath || args.workspacePath;
        const buildRes = await deviceRpc(args.deviceId, 'subprocess.exec', definedProps({
          command: args.buildCommand,
          args: Array.isArray(args.buildArgs) ? args.buildArgs : undefined,
          cwd,
        }), { signal: exec?.signal, standingGrantId: args.standingGrantId });
        if (!buildRes.ok) return buildRes;
        buildResult = buildRes.result;
      }
      return {
        ok: true,
        deviceId: args.deviceId,
        restored: res.result,
        ...(buildResult ? { buildResult } : {}),
      };
    },
  });

  async function executeHandoffRelease(args, exec) {
    if (!args.deviceId && !args.handoffId) {
      return { ok: false, status: 400, code: 'VALIDATION_ERROR', error: 'At least one of deviceId or handoffId is required.' };
    }
    const signal = exec?.signal;
    const out = { ok: true };
    if (args.deviceId && (args.snapshotId || args.repoPath || args.workspacePath || !args.handoffId)) {
      const localRes = await deviceRpc(args.deviceId, 'handoff_release', definedProps({
        repoPath: args.repoPath,
        workspacePath: args.workspacePath,
        snapshotId: args.snapshotId || args.handoffId,
      }), { signal, standingGrantId: args.standingGrantId });
      if (!localRes.ok) return localRes;
      out.localRelease = localRes.result;
    }
    if (args.deviceId && args.worktreePath && args.removeWorktree) {
      const wtRes = await deviceRpc(args.deviceId, 'worktree_delete', definedProps({
        repoPath: args.repoPath,
        worktreePath: args.worktreePath,
        force: Boolean(args.force),
      }), { signal, standingGrantId: args.standingGrantId });
      if (!wtRes.ok) return wtRes;
      out.worktreeRemoved = wtRes.result;
    }
    if (args.handoffId && args.releaseCloud !== false) {
      const targetSpaceId = args.spaceId?.trim() || config.spaceId;
      const cloudRes = await request(
        'DELETE',
        `/api/v1/spaces/${encodeURIComponent(targetSpaceId)}/handoffs/${encodeURIComponent(args.handoffId)}`,
        { signal, spaceId: targetSpaceId },
      );
      if (!cloudRes.ok) return cloudRes;
      out.cloudRelease = cloudRes.data;
    }
    return out;
  }

  const handoffReleaseTool = defineTool({
    name: 'wisle_handoff_release',
    description: 'Release temporary local Handoff refs/worktrees (handoff_release / worktree_delete) and optional cloud staged Handoff state.',
    parameters: {
      deviceId: { type: 'string', description: 'Target local device ID when releasing local snapshot or worktree.' },
      spaceId: { type: 'string', description: 'Optional Space ID override.' },
      handoffId: { type: 'string', description: 'Optional cloud Handoff ID to release.' },
      snapshotId: { type: 'string', description: 'Local snapshot ID to release.' },
      repoPath: { type: 'string', description: 'Local repository path.' },
      workspacePath: { type: 'string', description: 'Authorized workspace path alias.' },
      worktreePath: { type: 'string', description: 'Optional isolated worktree path to remove.' },
      removeWorktree: { type: 'boolean', description: 'When true with worktreePath, delete the isolated worktree.' },
      force: { type: 'boolean', description: 'Force remove dirty isolated worktree.' },
      releaseCloud: { type: 'boolean', description: 'Release cloud Handoff when handoffId is provided (defaults to true).' },
      standingGrantId: { type: 'string', description: 'Optional standing-grant ID.' },
    },
    output: STRUCTURED_OUTPUT,
    execute: executeHandoffRelease,
  });

  const devLoopStartTool = defineTool({
    name: 'wisle_dev_loop_start',
    description: 'Start a persistent local build/watch loop (dev_loop_start) and optional loopback port forward on an authorized device.',
    parameters: {
      deviceId: { type: 'string', required: true, description: 'Target local device ID.' },
      command: { type: 'string', required: true, description: 'Executable command for dev loop.' },
      args: { type: 'array', items: { type: 'string' }, description: 'Command argument array.' },
      cwd: { type: 'string', description: 'Authorized workspace directory.' },
      workspacePath: { type: 'string', description: 'Authorized workspace root alias.' },
      loopId: { type: 'string', description: 'Optional explicit dev loop identifier.' },
      targetPort: { type: 'integer', description: 'Optional local port on target device to forward via ports.forward.' },
      standingGrantId: { type: 'string', description: 'Optional standing-grant ID.' },
      sessionId: { type: 'string', description: 'Optional cloud session ID.' },
    },
    output: STRUCTURED_OUTPUT,
    async execute(args, exec) {
      const startRes = await deviceRpc(args.deviceId, 'dev_loop_start', definedProps({
        command: args.command,
        args: Array.isArray(args.args) ? args.args : undefined,
        cwd: args.cwd,
        workspacePath: args.workspacePath,
        loopId: args.loopId,
      }), { signal: exec?.signal, standingGrantId: args.standingGrantId, sessionId: args.sessionId });
      if (!startRes.ok) return startRes;

      let portForward = null;
      if (Number.isInteger(args.targetPort) && args.targetPort > 0) {
        const fwdRes = await deviceRpc(args.deviceId, 'ports.forward', { targetPort: args.targetPort }, {
          signal: exec?.signal,
          standingGrantId: args.standingGrantId,
          sessionId: args.sessionId,
        });
        if (!fwdRes.ok) return fwdRes;
        portForward = fwdRes.result;
      }
      return { ok: true, deviceId: args.deviceId, loop: startRes.result, ...(portForward ? { portForward } : {}) };
    },
  });

  const devLoopStatusTool = defineTool({
    name: 'wisle_dev_loop_status',
    description: 'Inspect dev loop status, recent build logs (dev_loop_status), and optional active port forwards on a paired device.',
    parameters: {
      deviceId: { type: 'string', required: true, description: 'Target local device ID.' },
      loopId: { type: 'string', description: 'Optional loop ID; omit to list all loops.' },
      includePorts: { type: 'boolean', description: 'When true, also query ports.list.' },
    },
    output: STRUCTURED_OUTPUT,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const statusRes = await deviceRpc(args.deviceId, 'dev_loop_status', definedProps({
        loopId: args.loopId,
      }), { signal: exec?.signal });
      if (!statusRes.ok) return statusRes;
      let ports = null;
      if (args.includePorts) {
        const portsRes = await deviceRpc(args.deviceId, 'ports.list', {}, { signal: exec?.signal });
        if (!portsRes.ok) return portsRes;
        ports = portsRes.result;
      }
      return { ok: true, deviceId: args.deviceId, status: statusRes.result, ...(ports ? { ports } : {}) };
    },
  });

  const devLoopStopTool = defineTool({
    name: 'wisle_dev_loop_stop',
    description: 'Stop a running dev loop (dev_loop_stop) and optionally close its port forward on a paired device.',
    parameters: {
      deviceId: { type: 'string', required: true, description: 'Target local device ID.' },
      loopId: { type: 'string', required: true, description: 'Running dev loop ID to stop.' },
      forwardId: { type: 'string', description: 'Optional port forward ID to close via ports.close.' },
      standingGrantId: { type: 'string', description: 'Optional standing-grant ID.' },
    },
    output: STRUCTURED_OUTPUT,
    async execute(args, exec) {
      const stopRes = await deviceRpc(args.deviceId, 'dev_loop_stop', { loopId: args.loopId }, {
        signal: exec?.signal,
        standingGrantId: args.standingGrantId,
      });
      if (!stopRes.ok) return stopRes;
      let portClosed = null;
      if (args.forwardId) {
        const closeRes = await deviceRpc(args.deviceId, 'ports.close', { forwardId: args.forwardId }, {
          signal: exec?.signal,
          standingGrantId: args.standingGrantId,
        });
        if (!closeRes.ok) return closeRes;
        portClosed = closeRes.result;
      }
      return { ok: true, deviceId: args.deviceId, stopped: stopRes.result, ...(portClosed ? { portClosed } : {}) };
    },
  });

  return [
    localDevicesTool,
    localExecTool,
    handoffCaptureTool,
    handoffRestoreTool,
    handoffReleaseTool,
    devLoopStartTool,
    devLoopStatusTool,
    devLoopStopTool,
  ];
}

/**
 * Register the 8 remote device / handoff / dev-loop tools on Cordis `ctx` when
 * inside an isolated cloud space runner (`WISLE_RUNNER_ISOLATED === '1'`).
 * Pure local desktop & unconfigured runs return immediately with zero side effects.
 * @param {any} ctx
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, defineTool?: Function, token?: string }} [options]
 * @returns {{ active: boolean, ready: Promise<boolean>, dispose: () => void }}
 */
export function registerRemoteDeviceTools(ctx, options = {}) {
  const env = options.env || process.env;
  const config = resolveRemoteDeviceToolsConfig(env);
  if (!config || !ctx || typeof ctx.inject !== 'function') {
    return { active: false, ready: Promise.resolve(false), dispose: () => undefined };
  }
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return { active: false, ready: Promise.resolve(false), dispose: () => undefined };
  }

  let disposed = false;
  /** @type {Array<() => void>} */
  const disposers = [];
  /** @type {(value: boolean) => void} */
  let resolveReady = () => undefined;
  let readySettled = false;
  const readyPromise = new Promise((resolve) => {
    resolveReady = resolve;
  });
  const settleReady = (value) => {
    if (readySettled) return;
    readySettled = true;
    resolveReady(Boolean(value));
  };

  const disposeAll = () => {
    disposed = true;
    settleReady(false);
    while (disposers.length > 0) {
      const fn = disposers.pop();
      try { fn?.(); } catch { /* ignore disposer error */ }
    }
  };

  const mountTools = (toolCtx, defineTool) => {
    if (disposed || typeof toolCtx?.tools?.register !== 'function') return false;
    const tools = buildRemoteDeviceTools({ defineTool, config, fetchImpl, token: options.token });
    for (const tool of tools) {
      const off = toolCtx.tools.register(tool);
      if (typeof off === 'function') disposers.push(off);
    }
    return true;
  };

  ctx.inject(['tools'], (toolCtx) => {
    const syncDefineTool = typeof options.defineTool === 'function'
      ? options.defineTool
      : resolveDefineToolSync(env);

    if (syncDefineTool) {
      settleReady(mountTools(toolCtx, syncDefineTool));
    } else {
      resolveDefineToolAsync(env)
        .then((defineTool) => settleReady(mountTools(toolCtx, defineTool)))
        .catch(() => settleReady(false));
    }

    const effectHost = typeof toolCtx?.effect === 'function' ? toolCtx : (typeof ctx?.effect === 'function' ? ctx : null);
    if (effectHost) {
      effectHost.effect(() => disposeAll, 'dsh-cloud: remote-device-tools');
    }
    return disposeAll;
  });

  return {
    active: true,
    ready: readyPromise,
    dispose: disposeAll,
  };
}

export { isRemoteDeviceToolsEnabled, resolveRemoteDeviceToolsConfig };
