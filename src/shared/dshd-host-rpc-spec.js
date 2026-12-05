'use strict';

const MAX_FILE_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_UPLOAD_NAME_LENGTH = 255;

const HOST_RPC_METHODS = new Set([
  'host.describe', 'host.listDirectory', 'host.createDirectory',
  'session.list', 'session.search', 'session.create', 'session.history', 'session.projections',
  'session.models', 'session.selectModel', 'session.rename', 'session.fork', 'session.prompt',
  'session.attachment', 'session.updateQueue', 'session.cancel', 'session.delete', 'session.blankReuse',
  'subagent.list', 'subagent.history', 'subagent.prompt', 'subagent.interrupt',
  'workspace.list', 'workspace.create', 'workspace.rename', 'workspace.delete',
  'workspace.insertBefore', 'workspace.insertSessionBefore',
  'workspace.archiveSession', 'workspace.unarchiveSession',
  'workspace.pinSession', 'workspace.unpinSession',
  'skill.list', 'agentPreset.list', 'llm.models', 'llm.providers',
  'workspaceFiles.list', 'workspaceFiles.read', 'workspaceFiles.stat', 'workspaceFiles.readImage',
  'fileReferences.list', 'sessionReferenceResolver.candidates', 'fileUploads.upload',
  'sessionStatus.mark',
  'permissionPresets.catalog', 'permissionPresets.set',
  'userQuestions.answer',
  'mcpServers.list', 'mcpServers.upsert', 'mcpServers.delete', 'mcpServers.setEnabled',
  'mcpServers.retry', 'mcpServers.test', 'mcpServers.authorize',
  'skillInventory.list', 'skillInventory.get', 'skillInventory.create', 'skillInventory.update',
  'skillInventory.delete', 'skillInventory.setInvocation', 'skillInventory.searchHub', 'skillInventory.installHub',
  'pluginInventory.list', 'pluginManager.listPlugins', 'pluginManager.listBundles',
  'pluginManager.registries', 'pluginManager.inspect', 'pluginManager.setPluginEnabled',
  'pluginManager.setBundleEnabled', 'pluginManager.installBundle', 'pluginManager.removeBundle',
  'pluginManager.cancelInstall', 'pluginManager.waitForInstall',
  'settings.describe', 'settings.update', 'settings.replace', 'settings.mutate',
  'credentials.describe', 'credentials.set', 'credentials.unset',
  'account.getState', 'account.getProfile', 'account.getBalance', 'account.getUnnotifiedBonuses',
  'account.ackBonusNotified', 'account.getNotifications', 'account.getNotificationContent',
  'account.reportNotificationEvent', 'account.hasRunningAccountTasks', 'account.cancelSignIn',
  'account.signOut', 'account.startSignIn', 'account.completeSignIn',
  'commands/list', 'commands/execute', 'conversation.next-prompt',
  'dshBots.rpc',
]);

/** Safe read/review/reply subset allowed over Mobile E2EE -> loopback `/dsh-bots/rpc`. */
const DSH_BOTS_RPC_METHODS = new Set([
  'bots.list', 'bots.roster', 'bots.activity',
  'bots.items.list', 'bots.items.detail', 'bots.items.show',
  'bots.items.owner.list', 'bots.items.owner.show', 'bots.items.owner.opened',
  'bots.items.ownerComment', 'bots.items.ownerStatus', 'bots.items.ownerSnooze',
  'bots.items.owner.comment', 'bots.items.owner.status', 'bots.items.owner.snooze',
  'bots.access.list', 'bots.access.decide',
  'bots.groups.list', 'bots.groups.messages', 'bots.groups.read',
  'bots.groups.send', 'bots.groups.approvePlan',
  'bots.budget.get', 'bots.budget.usage',
  'bots.decisions.read',
]);

/** @type {Record<string, string>} */
const DSH_BOTS_RPC_WIRE_ALIAS = {
  'bots.items.detail': 'bots.items.owner.show',
  'bots.items.ownerComment': 'bots.items.owner.comment',
  'bots.items.ownerStatus': 'bots.items.owner.status',
  'bots.items.ownerSnooze': 'bots.items.owner.snooze',
  'bots.groups.messages': 'bots.groups.read',
};

/** @type {Record<string, string>} */
const HOST_RPC_ALIAS = {
  'session.history': 'session/page',
  'session.models': 'session/modelCatalog',
  'host.listDirectory': 'directoryPicker/list',
  'host.createDirectory': 'directoryPicker/createDirectory',
  'agentPreset.list': 'agentPresets/list',
  'conversation.next-prompt': 'conversation.next-prompt',
};

/** 0.1.2 Typert wire names. `session.list` is `_request` because the Host method is `list(_request, signal)`. */
/** @type {Record<string, string>} */
const HOST_RPC_ARG_WIRE = {
  'session.list': '_request', 'host.describe': '_request',
  'session.search': 'request', 'session.create': 'request', 'session.selectModel': 'request',
  'session.rename': 'request', 'session.fork': 'request', 'session.delete': 'request',
  'session.blankReuse': 'request',
  'session.prompt': 'request', 'session.attachment': 'request', 'session.updateQueue': 'request',
  'session.cancel': 'request', 'session.history': 'request', 'session.projections': 'request',
  'workspace.list': 'request', 'workspace.create': 'request', 'workspace.rename': 'request',
  'workspace.delete': 'request', 'workspace.insertBefore': 'request', 'workspace.insertSessionBefore': 'request',
  'workspace.archiveSession': 'request', 'workspace.unarchiveSession': 'request',
  'workspace.pinSession': 'request', 'workspace.unpinSession': 'request',
  'permissionPresets.set': 'request',
  'mcpServers.upsert': 'request', 'mcpServers.delete': 'request', 'mcpServers.setEnabled': 'request',
  'mcpServers.retry': 'request', 'mcpServers.test': 'request', 'mcpServers.authorize': 'request',
  'skillInventory.list': 'request', 'skillInventory.get': 'request', 'skillInventory.create': 'request',
  'skillInventory.update': 'request', 'skillInventory.delete': 'request',
  'skillInventory.setInvocation': 'request', 'skillInventory.searchHub': 'request', 'skillInventory.installHub': 'request',
};

/**
 * Validate base64 string and exact decoded byte budget for non-image file uploads.
 * @param {unknown} rawData
 * @returns {string}
 */
function validateEncodedFileData(rawData) {
  if (typeof rawData !== 'string') {
    throw new Error('上传文件数据必须是 Base64 字符串');
  }
  const clean = rawData.replace(/\s+/g, '');
  if (!clean || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) {
    throw new Error('上传文件不是有效的 Base64 编码');
  }
  const bytes = Buffer.from(clean, 'base64');
  if (bytes.length <= 0 || bytes.length > MAX_FILE_UPLOAD_BYTES) {
    throw new Error('上传文件大小超出允许范围（1 B 至 10 MiB）');
  }
  return clean;
}

/**
 * @param {unknown} rawName
 * @returns {string | undefined}
 */
function sanitizeUploadFileName(rawName) {
  if (rawName === undefined || rawName === null) return undefined;
  if (typeof rawName !== 'string') {
    throw new Error('上传文件名格式无效');
  }
  const trimmed = rawName.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > MAX_UPLOAD_NAME_LENGTH || /[/\\]/.test(trimmed)) {
    throw new Error('上传文件名不能包含路径分隔符或超过 255 字符');
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed.charCodeAt(i) < 32 || trimmed.charCodeAt(i) === 127) {
      throw new Error('上传文件名包含非法控制字符');
    }
  }
  return trimmed;
}

/**
 * Normalize & validate payload for `fileUploads.upload`.
 * @param {unknown} payload
 * @returns {{ args: { agentId: string, request: { data: string, name?: string } } }}
 */
function validateFileUploadPayload(payload) {
  const root = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? /** @type {Record<string, unknown>} */ (payload) : {};
  const args = root.args && typeof root.args === 'object' && !Array.isArray(root.args)
    ? /** @type {Record<string, unknown>} */ (root.args) : root;
  const req = args.request && typeof args.request === 'object' && !Array.isArray(args.request)
    ? /** @type {Record<string, unknown>} */ (args.request) : args;
  const agentId = typeof args.agentId === 'string' && args.agentId.trim()
    ? args.agentId.trim()
    : (typeof args.sessionId === 'string' ? args.sessionId.trim() : '');
  if (!agentId) {
    throw new Error('fileUploads.upload 缺少会话 agentId');
  }
  const data = validateEncodedFileData(req.data);
  const name = sanitizeUploadFileName(req.name);
  return {
    args: {
      agentId,
      request: name ? { data, name } : { data },
    },
  };
}

/**
 * Validate a single structured answer entry from user-questions / permission-approval / plan-review.
 * @param {unknown} entry
 * @returns {{ id: string, selected: string[], custom?: string }}
 */
function sanitizeQuestionAnswerItem(entry) {
  const item = entry && typeof entry === 'object' && !Array.isArray(entry)
    ? /** @type {Record<string, unknown>} */ (entry) : null;
  const id = typeof item?.id === 'string' ? item.id.trim() : '';
  if (!item || !id || !Array.isArray(item.selected)) {
    throw new Error('问题回答条目格式无效');
  }
  /** @type {string[]} */
  const selected = [];
  for (const label of item.selected) {
    if (typeof label !== 'string') {
      throw new Error('问题选项值必须是字符串');
    }
    selected.push(label);
  }
  if (typeof item.custom === 'string') {
    return { id, selected, custom: item.custom };
  }
  return { id, selected };
}

/**
 * Build `$events/result` outcome payload for approvals, plan reviews, and interactive user questions.
 * @param {unknown} value
 * @returns {Record<string, unknown>}
 */
function buildRemoteEventOutcome(value) {
  const record = value && typeof value === 'object' && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value) : null;
  if (!record) {
    throw new Error('approval outcome 无效');
  }
  if (record.cancelled === true) {
    return {
      kind: 'rejected',
      error: { name: 'UserQuestionError', code: 'ASK_CANCELLED', message: 'the user cancelled ask_user_question' },
    };
  }
  if (Array.isArray(record.answers) && record.answers.length > 0) {
    return {
      kind: 'result',
      value: { answers: record.answers.map(sanitizeQuestionAnswerItem) },
    };
  }
  const outcome = record.outcome;
  if (typeof outcome === 'string' && ['allowed-once', 'rejected'].includes(outcome)) {
    return { kind: 'result', value: outcome };
  }
  throw new Error('approval outcome 无效');
}

module.exports = {
  HOST_RPC_METHODS,
  DSH_BOTS_RPC_METHODS,
  DSH_BOTS_RPC_WIRE_ALIAS,
  HOST_RPC_ALIAS,
  HOST_RPC_ARG_WIRE,
  validateFileUploadPayload,
  buildRemoteEventOutcome,
};
