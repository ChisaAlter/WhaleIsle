/**
 * Unified monotonic `ctx.tools.guard()` policy for Wisle Bot (`dsh-bot`) and
 * Bot Worker (`dsh-bot-worker`) sessions.
 *
 * Covers ALL registered tools (generic Harness tools such as `pwsh`, `bash`,
 * `write`, `edit`, `apply_patch`, `job_kill`, `schedule_create`, `web_fetch`,
 * plugin tools such as `pad_test_source`, MCP tools, and native `bot_*` tools)
 * with fail-closed allowlists under:
 * - Look Around sweeps (`evaluateLookAroundToolPolicy`)
 * - Bot `permissionMode === 'read-only'`
 * - Non-owner IM turns (`isNonOwnerImTurn`)
 */
import { isNonOwnerImTurn } from '../call-origin.js';
import { NON_OWNER_IM_REFUSAL_TEXT } from '../desktop-confirm.js';
import { BOT_PRESET_ID, BOT_WORKER_PRESET_ID } from '../preset.js';
import { evaluateLookAroundToolPolicy } from './look-around-service.js';
import { resolveBotForSession } from './prompt-engine.js';

export const BOT_READ_ONLY_REFUSAL_TEXT = '当前 Bot 处于 read-only 权限模式，禁止执行写入、派发或外发操作。';

/** Read-only non-sensitive tools safe across read-only and non-owner IM turns. */
const BASE_READ_ONLY_TOOLS = Object.freeze([
  // Filesystem reads & search
  'read', 'read_image', 'read_file', 'view_file', 'view_file_outline', 'view_code_item', 'stat_file',
  'glob', 'grep', 'list_dir', 'list_directory', 'ls', 'find_files', 'find_by_name',
  'grep_search', 'ripgrep', 'search_files', 'file_search',
  // Read-only git inspection
  'git_status', 'git_log', 'git_diff', 'git_show',
  // Harness read-only inspection & knowledge tools
  'job_list', 'job_output', 'schedule_list', 'schedule_view', 'skill', 'web_search',
  // Read-only dsh-pad metadata inspection (never `pad_test_source` or mutations)
  'pad_list', 'pad_get', 'pad_guide', 'pad_models',
  // Native read-only non-memory bot tools
  'bot_list', 'bot_chats', 'bot_work_list', 'bot_item_list', 'bot_item_show',
]);

/** Explicit fail-closed allowlist for Bot `permissionMode === 'read-only'`. */
export const BOT_READ_ONLY_ALLOWED_TOOLS = Object.freeze(new Set([
  ...BASE_READ_ONLY_TOOLS,
  'ask_user_question',
  'web_fetch',
  'bot_memory_search',
]));

/** Explicit fail-closed allowlist for non-owner IM turns (no memory search, no web_fetch, no MCP list). */
export const BOT_NON_OWNER_IM_ALLOWED_TOOLS = Object.freeze(new Set(BASE_READ_ONLY_TOOLS));

/** @param {any} exec */
function extractGuardArgs(exec) {
  const raw = exec?.arguments ?? exec?.args ?? exec?.input;
  return raw && typeof raw === 'object' ? raw : {};
}

/** @param {any} exec */
function isBotPresetExecution(exec) {
  const preset = exec?.agent?.session?.header?.agentPreset ?? exec?.session?.header?.agentPreset;
  return preset === BOT_PRESET_ID || preset === BOT_WORKER_PRESET_ID;
}

/** @param {any} runtime @param {any} exec */
function resolveGuardContext(runtime, exec) {
  const resolved = runtime ? resolveBotForSession(runtime, exec) : null;
  const chat = resolved?.chat
    ?? (resolved?.sessionId ? runtime?.botsStore?.getChat?.(resolved.sessionId) : null)
    ?? null;
  const isLookAround = (
    chat?.kind === 'look-around'
    || exec?.caller?.kind === 'look-around'
    || exec?.sessionKind === 'look-around'
  );
  return { bot: resolved?.bot ?? null, chat, isLookAround };
}

/** @param {string} normalizedName @param {any} args @param {boolean} isLookAround */
function isReadOnlyAllowedTool(normalizedName, args, isLookAround) {
  if (BOT_READ_ONLY_ALLOWED_TOOLS.has(normalizedName)) return true;
  if (isLookAround && normalizedName === 'bot_suggest') return true;
  if (normalizedName === 'bot_tools_manage' && String(args?.action ?? '').trim() === 'list') return true;
  if (normalizedName === 'bot_crew_adopt' && String(args?.action ?? '').trim() === 'list') return true;
  return false;
}

/**
 * Synchronous Harness `ToolGuard` evaluator for Bot & Bot Worker sessions.
 * Returns `undefined` to abstain, or a structured `ToolGuardDenial` to block.
 * @param {any} runtime
 * @param {any} exec
 * @param {{ presetScoped?: boolean }} [options]
 * @returns {{ reason: string, info: { name: string, code: string } } | undefined}
 */
export function evaluateBotToolGuard(runtime, exec, { presetScoped = false } = {}) {
  const toolName = String(exec?.name ?? '').trim();
  if (!toolName) return undefined;

  const { bot, isLookAround } = resolveGuardContext(runtime, exec);
  const isBotSession = presetScoped || Boolean(bot) || isBotPresetExecution(exec) || isLookAround;
  if (!isBotSession) return undefined;

  const normalized = toolName.toLowerCase();
  const args = extractGuardArgs(exec);

  if (isLookAround) {
    const policy = evaluateLookAroundToolPolicy(toolName, args);
    if (!policy.allowed) {
      return {
        reason: `Look Around read-only policy blocked ${toolName}: ${policy.reason}`,
        info: { name: 'BotToolGuardError', code: 'BOT_LOOK_AROUND_BLOCKED' },
      };
    }
  }

  if (bot?.permissionMode === 'read-only' && !isReadOnlyAllowedTool(normalized, args, isLookAround)) {
    return {
      reason: `${BOT_READ_ONLY_REFUSAL_TEXT}（已拦截工具：${toolName}）`,
      info: { name: 'BotToolGuardError', code: 'BOT_READ_ONLY_BLOCKED' },
    };
  }

  if (isNonOwnerImTurn(exec) && !BOT_NON_OWNER_IM_ALLOWED_TOOLS.has(normalized)) {
    return {
      reason: `${NON_OWNER_IM_REFUSAL_TEXT}（已拦截工具：${toolName}）`,
      info: { name: 'BotToolGuardError', code: 'BOT_NON_OWNER_IM_BLOCKED' },
    };
  }

  return undefined;
}

/**
 * Install the unified Bot tool guard onto a Harness `ctx.tools` registry.
 * @param {any} ctx
 * @param {() => any} getRuntime
 * @param {{ presetScoped?: boolean }} [options]
 * @returns {() => void}
 */
export function installBotToolGuard(ctx, getRuntime, options = {}) {
  if (typeof ctx?.tools?.guard !== 'function') return () => {};
  const off = ctx.tools.guard((/** @type {any} */ exec) => evaluateBotToolGuard(getRuntime(), exec, options));
  return typeof off === 'function' ? off : () => {};
}
