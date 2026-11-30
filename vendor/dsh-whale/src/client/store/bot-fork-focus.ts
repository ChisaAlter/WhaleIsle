// Focus-directory resolution and ordinary-conversation fork orchestration for Whale Bots.
// When the user triggers "Branch into a new conversation" inside any bot session,
// resolves the directory the bot is currently focused on, creates a new ordinary
// conversation (default ordinary preset, attached to the corresponding workspace),
// and opens it directly.

import { findBotBySessionId } from '../../shared/bot-sidebar-logic.js';
import type { BotChatTree, BotRecord } from './rpc';

export const BOT_FORK_OWNERS = Object.freeze([
  'dsh-bots:home',
  'dsh-bots:chat',
  'dsh-bots:group-member',
  'dsh-bots:work',
  'dsh-bots:automation',
  'dsh-whale:assistant',
] as const);

export interface FocusWorkspaceView {
  readonly workspaceId: string;
  readonly path: string;
  readonly sessionIds?: readonly string[];
  readonly createdAt?: string;
}

export interface FocusSessionSummary {
  readonly id?: string;
  readonly cwd?: string;
  readonly updatedAt?: number;
  readonly presentation?: {
    readonly owner?: string;
    readonly title?: string;
    readonly workingDirectory?: string;
  };
}

export interface FocusSessionEventEntry {
  readonly event?: {
    readonly type?: string;
    readonly seq?: number;
    readonly data?: Record<string, unknown>;
  };
}

export interface BotFocusInput {
  readonly sessionId: string;
  readonly atSeq?: number;
  readonly session?: FocusSessionSummary;
  readonly sessionsById?: Readonly<Record<string, FocusSessionSummary>>;
  readonly events?: readonly FocusSessionEventEntry[];
  readonly bots: readonly BotRecord[];
  readonly chatsByBot: Readonly<Record<string, BotChatTree | undefined>>;
  readonly workspaces: readonly FocusWorkspaceView[];
  readonly scratchCwd?: string;
  readonly lastFocusedWorkspaceId?: string | null;
  readonly lastFocusedWorkspacePath?: string | null;
}

export type BotForkTarget =
  | { readonly kind: 'workspace'; readonly workspaceId: string; readonly cwd: string; readonly source: string }
  | { readonly kind: 'directory'; readonly cwd: string; readonly source: string }
  | { readonly kind: 'no-directory'; readonly cwd: string; readonly source: string };

const EXPLICIT_DIR_KEYS = ['cwd', 'repoPath', 'workingDirectory', 'directory', 'root', 'worktreePath'] as const;
const ANY_PATH_KEYS = [...EXPLICIT_DIR_KEYS, 'path', 'filePath', 'target'] as const;

export function normalizeFocusPath(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('\0')) {
    return '';
  }
  const unified = trimmed.replace(/\\/g, '/');
  if (/^[A-Za-z]:\/+$/.test(unified)) {
    return `${unified[0].toLowerCase()}:/`;
  }
  const stripped = unified.length > 1 ? unified.replace(/\/+$/, '') : unified;
  return /^[A-Za-z]:\//.test(stripped) ? stripped.toLowerCase() : stripped;
}

export function isAbsoluteFocusPath(raw: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('/') || raw.startsWith('\\\\');
}

function isSameOrInsidePath(candidateNorm: string, rootNorm: string): boolean {
  if (!candidateNorm || !rootNorm) {
    return false;
  }
  if (candidateNorm === rootNorm) {
    return true;
  }
  const prefix = rootNorm.endsWith('/') ? rootNorm : `${rootNorm}/`;
  return candidateNorm.startsWith(prefix);
}

function isInternalBotPath(rawPath: string, botHomeNorms: readonly string[]): boolean {
  const norm = normalizeFocusPath(rawPath);
  if (!norm) {
    return true;
  }
  if (botHomeNorms.some((home) => isSameOrInsidePath(norm, home))) {
    return true;
  }
  const lower = norm.toLowerCase();
  return /\/data\/bots(?:\/|$)/.test(lower) || /\/data\/whale(?:\/|$)/.test(lower);
}

function findWorkspaceByPath(
  workspaces: readonly FocusWorkspaceView[],
  rawPath: string,
): FocusWorkspaceView | undefined {
  const norm = normalizeFocusPath(rawPath);
  if (!norm) {
    return undefined;
  }
  return workspaces.find((ws) => normalizeFocusPath(ws.path) === norm);
}

function findLongestWorkspaceContaining(
  workspaces: readonly FocusWorkspaceView[],
  rawPath: string,
): FocusWorkspaceView | undefined {
  const norm = normalizeFocusPath(rawPath);
  if (!norm) {
    return undefined;
  }
  let best: FocusWorkspaceView | undefined;
  let bestLen = -1;
  for (const ws of workspaces) {
    const wsNorm = normalizeFocusPath(ws.path);
    if (wsNorm && isSameOrInsidePath(norm, wsNorm) && wsNorm.length > bestLen) {
      best = ws;
      bestLen = wsNorm.length;
    }
  }
  return best;
}

function parseToolCallArgs(data: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!data) {
    return null;
  }
  const raw = data.arguments ?? data.args ?? data.input;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== 'string' || !raw.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    // Ignore non-JSON or partial tool call arguments while scanning for paths.
    return null;
  }
}

function collectToolEventCandidates(
  events: readonly FocusSessionEventEntry[] | undefined,
  atSeq: number | undefined,
  workspaces: readonly FocusWorkspaceView[],
  pushPath: (raw: unknown, source: string) => void,
  pushWorkspace: (ws: FocusWorkspaceView | undefined, source: string) => void,
): void {
  if (!Array.isArray(events) || events.length === 0) {
    return;
  }
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const ev = events[index]?.event;
    if (!ev || ev.type !== 'tool/call') {
      continue;
    }
    if (atSeq !== undefined && typeof ev.seq === 'number' && ev.seq > atSeq) {
      continue;
    }
    const args = parseToolCallArgs(ev.data);
    if (!args) {
      continue;
    }
    for (const key of ANY_PATH_KEYS) {
      const value = args[key];
      if (typeof value !== 'string' || !isAbsoluteFocusPath(value.trim())) {
        continue;
      }
      const matchedWs = findLongestWorkspaceContaining(workspaces, value);
      if (matchedWs) {
        pushWorkspace(matchedWs, 'tool-call-workspace');
      }
    }
    for (const key of EXPLICIT_DIR_KEYS) {
      const value = args[key];
      if (typeof value === 'string' && isAbsoluteFocusPath(value.trim())) {
        pushPath(value, 'tool-call-dir');
      }
    }
  }
}

function sortWorkersNewestFirst(workers: readonly Record<string, unknown>[] | undefined): Record<string, unknown>[] {
  if (!Array.isArray(workers)) {
    return [];
  }
  return [...workers].sort((a, b) => {
    const ta = Number(a.updatedAt ?? a.settledAt ?? a.startedAt ?? 0);
    const tb = Number(b.updatedAt ?? b.settledAt ?? b.startedAt ?? 0);
    return tb - ta;
  });
}

function collectBotWorkerTargets(
  tree: BotChatTree | undefined,
  sessionId: string,
  workspaces: readonly FocusWorkspaceView[],
  pushPath: (raw: unknown, source: string) => void,
  pushWorkspace: (ws: FocusWorkspaceView | undefined, source: string) => void,
): void {
  const chats = Array.isArray(tree?.chats) ? tree.chats : [];
  const activeChat = chats.find((c) => c.sessionId === sessionId || c.chatId === sessionId);
  const orderedChats = activeChat ? [activeChat, ...chats.filter((c) => c !== activeChat)] : chats;

  for (const chat of orderedChats) {
    const workers = [
      ...sortWorkersNewestFirst(chat.running as unknown as Record<string, unknown>[] | undefined),
      ...sortWorkersNewestFirst(chat.finished as unknown as Record<string, unknown>[] | undefined),
    ];
    for (const worker of workers) {
      const workerWsId = typeof worker.workspaceId === 'string' ? worker.workspaceId : '';
      if (workerWsId) {
        pushWorkspace(workspaces.find((ws) => ws.workspaceId === workerWsId), 'bot-worker');
      }
      pushPath(worker.cwd ?? worker.workspacePath, 'bot-worker');
    }
  }

  if (tree?.workspaceChats && typeof tree.workspaceChats === 'object') {
    for (const [wsKey, mappedChatId] of Object.entries(tree.workspaceChats)) {
      if (mappedChatId !== sessionId && mappedChatId !== activeChat?.chatId) {
        continue;
      }
      const byId = workspaces.find((ws) => ws.workspaceId === wsKey);
      if (byId) {
        pushWorkspace(byId, 'bot-workspace-chat');
      } else if (isAbsoluteFocusPath(wsKey)) {
        pushPath(wsKey, 'bot-workspace-chat');
      }
    }
  }
}

function collectBotRecordTargets(
  bot: BotRecord | null,
  workspaces: readonly FocusWorkspaceView[],
  pushPath: (raw: unknown, source: string) => void,
  pushWorkspace: (ws: FocusWorkspaceView | undefined, source: string) => void,
): void {
  if (!bot) {
    return;
  }
  const extended = bot as BotRecord & {
    handedPairedWorkspaces?: Array<{ worktreeId?: string; cwd?: string }>;
    skillProjects?: string[];
  };
  const handed = Array.isArray(extended.handedPairedWorkspaces) ? extended.handedPairedWorkspaces : [];
  for (let index = handed.length - 1; index >= 0; index -= 1) {
    const entry = handed[index];
    pushPath(entry?.worktreeId ?? entry?.cwd, 'bot-handed-workspace');
  }
  const skillProjects = Array.isArray(extended.skillProjects) ? extended.skillProjects : [];
  for (const dir of skillProjects) {
    const matched = findWorkspaceByPath(workspaces, dir);
    if (matched) {
      pushWorkspace(matched, 'bot-skill-project');
    }
  }
  for (const dir of skillProjects) {
    pushPath(dir, 'bot-skill-project');
  }
}

function pickRecentWorkspace(
  workspaces: readonly FocusWorkspaceView[],
  sessionsById: Readonly<Record<string, FocusSessionSummary>> | undefined,
): FocusWorkspaceView | undefined {
  let selected: FocusWorkspaceView | undefined;
  let selectedTime = Number.NEGATIVE_INFINITY;
  for (const ws of workspaces) {
    let latest = Number.NEGATIVE_INFINITY;
    for (const sid of ws.sessionIds ?? []) {
      const session = sessionsById?.[sid];
      if (session && session.presentation === undefined && typeof session.updatedAt === 'number') {
        latest = Math.max(latest, session.updatedAt);
      }
    }
    if (latest === Number.NEGATIVE_INFINITY && ws.createdAt) {
      const parsed = Date.parse(ws.createdAt);
      if (Number.isFinite(parsed)) {
        latest = parsed;
      }
    }
    if (selected === undefined || latest > selectedTime) {
      selected = ws;
      selectedTime = latest;
    }
  }
  return selected;
}

/**
 * Resolve ordered focus targets for branching a Bot session into a new ordinary conversation.
 * Priority:
 * 1. Explicit `presentation.workingDirectory` on the session (if non-internal)
 * 2. Session `cwd` when it is already a project directory (e.g. takeover side chat / worker)
 * 3. Directory touched in conversation `tool/call` events up to `atSeq`
 * 4. Bot's bound workspaces (active chat workers, `workspaceChats`, `handedPairedWorkspaces`, `skillProjects`)
 * 5. User's last focused registered workspace -> most recently active workspace -> first workspace
 * 6. Fallback ordinary no-directory (`scratchCwd`)
 */
export function resolveBotFocusTargets(input: BotFocusInput): BotForkTarget[] {
  const workspaces = Array.isArray(input.workspaces) ? input.workspaces : [];
  const scratchNorm = normalizeFocusPath(input.scratchCwd);
  const botHomeNorms = input.bots
    .map((entry) => normalizeFocusPath(entry.homePath))
    .filter(Boolean);
  const bot = findBotBySessionId(
    input.bots as Array<{ id: string; chatSessionId?: string | null; homeSessionId?: string | null }>,
    input.chatsByBot as Record<string, { chats?: Array<{ sessionId?: string | null; chatId?: string | null }> } | undefined>,
    input.sessionId,
  ) as BotRecord | null;

  const targets: BotForkTarget[] = [];
  const seenKeys = new Set<string>();

  const pushWorkspace = (ws: FocusWorkspaceView | undefined, source: string) => {
    if (!ws || !ws.workspaceId || !ws.path || isInternalBotPath(ws.path, botHomeNorms)) {
      return;
    }
    const key = `ws:${ws.workspaceId}`;
    if (seenKeys.has(key)) {
      return;
    }
    seenKeys.add(key);
    seenKeys.add(`dir:${normalizeFocusPath(ws.path)}`);
    targets.push({ kind: 'workspace', workspaceId: ws.workspaceId, cwd: ws.path, source });
  };

  const pushPath = (raw: unknown, source: string) => {
    if (typeof raw !== 'string') {
      return;
    }
    const trimmed = raw.trim();
    if (!trimmed || !isAbsoluteFocusPath(trimmed) || isInternalBotPath(trimmed, botHomeNorms)) {
      return;
    }
    const norm = normalizeFocusPath(trimmed);
    if (!norm || (scratchNorm && norm === scratchNorm)) {
      return;
    }
    const matched = findWorkspaceByPath(workspaces, trimmed);
    if (matched) {
      pushWorkspace(matched, source);
      return;
    }
    const key = `dir:${norm}`;
    if (seenKeys.has(key)) {
      return;
    }
    seenKeys.add(key);
    targets.push({ kind: 'directory', cwd: trimmed, source });
  };

  // Tier 1 & 2: Explicit presentation workingDirectory, then session's own non-bot cwd.
  pushPath(input.session?.presentation?.workingDirectory, 'session-working-dir');
  pushPath(input.session?.cwd, 'session-cwd');

  // Tier 3: Recent directory touched by tool calls up to atSeq.
  collectToolEventCandidates(input.events, input.atSeq, workspaces, pushPath, pushWorkspace);

  // Tier 4: Bot's own workspace bindings (workers, workspaceChats, handedPairedWorkspaces, skillProjects).
  if (bot) {
    collectBotWorkerTargets(input.chatsByBot[bot.id], input.sessionId, workspaces, pushPath, pushWorkspace);
  }
  collectBotRecordTargets(bot, workspaces, pushPath, pushWorkspace);

  // Tier 5: User's last focused registered workspace (only while still registered), then recent, then first.
  if (input.lastFocusedWorkspaceId) {
    pushWorkspace(workspaces.find((ws) => ws.workspaceId === input.lastFocusedWorkspaceId), 'last-focused-workspace');
  }
  pushWorkspace(pickRecentWorkspace(workspaces, input.sessionsById), 'recent-workspace');
  if (workspaces.length > 0) {
    pushWorkspace(workspaces[0], 'first-workspace');
  }

  // Tier 6: Final fallback to Host no-directory scratch cwd so fork always lands in a visible ordinary session.
  if (typeof input.scratchCwd === 'string' && input.scratchCwd.trim()) {
    targets.push({ kind: 'no-directory', cwd: input.scratchCwd.trim(), source: 'scratch-cwd' });
  }

  return targets;
}

export interface BotForkRuntimeDeps {
  readonly forkSession: (opts: {
    sessionId: string;
    atSeq?: number;
    beforeSeq?: number;
    increaseTitle?: boolean;
    onCreated?: (childId: string) => void;
    allowMigration?: boolean;
    workspaceId?: string;
    cwd?: string;
    agentPreset?: string | null;
  }) => Promise<string>;
  readonly createWorkspace?: (input: { path: string }) => Promise<{ workspaceId: string; path: string }>;
  readonly clearPanel?: () => void;
  readonly notifyError?: (message: string) => void;
}

export interface BotForkInvokeOptions {
  readonly atSeq?: number;
  readonly beforeSeq?: number;
  readonly increaseTitle?: boolean;
  readonly onCreated?: (childId: string) => void;
  readonly allowMigration?: boolean;
}

async function resolveForkPlacement(
  targets: readonly BotForkTarget[],
  createWorkspace: BotForkRuntimeDeps['createWorkspace'],
): Promise<{ workspaceId?: string; cwd?: string } | null> {
  for (const target of targets) {
    if (target.kind === 'workspace') {
      return { workspaceId: target.workspaceId };
    }
    if (target.kind === 'no-directory') {
      return { cwd: target.cwd };
    }
    if (typeof createWorkspace === 'function') {
      try {
        const created = await createWorkspace({ path: target.cwd });
        if (created?.workspaceId) {
          return { workspaceId: created.workspaceId };
        }
      } catch {
        // Stale or inaccessible focus directory: advance to the next valid workspace candidate.
        continue;
      }
    } else {
      return { cwd: target.cwd };
    }
  }
  return null;
}

/**
 * Execute a Bot-mode "Branch into a new conversation" action:
 * resolves the bot's focused directory, ensures a Workspace attachment when applicable,
 * forks with `agentPreset: null` (default ordinary preset), and clears bot overlays.
 */
export async function forkBotSessionToFocusDirectory(
  focusInput: BotFocusInput,
  options: BotForkInvokeOptions | undefined,
  deps: BotForkRuntimeDeps,
): Promise<string> {
  const targets = resolveBotFocusTargets(focusInput);
  const placement = await resolveForkPlacement(targets, deps.createWorkspace);
  if (!placement) {
    const message = '未找到可创建新对话的目标目录，请先添加一个工作区。';
    deps.notifyError?.(message);
    throw new Error(message);
  }
  try {
    const childId = await deps.forkSession({
      sessionId: focusInput.sessionId,
      ...(options?.atSeq === undefined ? {} : { atSeq: options.atSeq }),
      ...(options?.beforeSeq === undefined ? {} : { beforeSeq: options.beforeSeq }),
      increaseTitle: options?.increaseTitle ?? true,
      ...(options?.allowMigration === undefined ? {} : { allowMigration: options.allowMigration }),
      ...(options?.onCreated === undefined ? {} : { onCreated: options.onCreated }),
      ...placement,
      agentPreset: null,
    });
    deps.clearPanel?.();
    return childId;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    deps.notifyError?.(message);
    throw err;
  }
}
