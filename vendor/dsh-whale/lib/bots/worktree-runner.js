/**
 * Git worktree isolation, per-bot worker concurrency guard, verification command
 * runner, and safe worktree teardown for coding workers dispatched by Bots.
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { BOT_WORKER_MAX_CONCURRENCY } from '../../src/shared/bot-types.js';
import { appendDecisionTsv, resolveWorktreePath } from './fs-home.js';

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 20_000;
const VERIFY_DEFAULT_TIMEOUT_MS = 120_000;
const MAX_CAPTURE_BYTES = 64 * 1024;
const EVIDENCE_TAIL_CHARS = 1600;
const MAX_VERIFY_CMD_LENGTH = 2000;

const FORBIDDEN_VERIFY_SHELL_EXECUTABLES = new Set([
  'sh', 'bash', 'zsh', 'dash', 'fish', 'ksh', 'csh', 'tcsh',
  'cmd', 'cmd.exe', 'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe',
  'wsl', 'wsl.exe', 'wscript', 'wscript.exe', 'cscript', 'cscript.exe',
]);
const UNQUOTED_SHELL_META_RE = /[;&|`$()<>~!*?{}\r\n]/u;

export { BOT_WORKER_MAX_CONCURRENCY };

/** @param {string} root @param {string} target */
function isWithinBoundary(root, target) {
  const normRoot = process.platform === 'win32' ? root.toLowerCase() : root;
  const normTarget = process.platform === 'win32' ? target.toLowerCase() : target;
  if (normTarget === normRoot) return true;
  const prefix = normRoot.endsWith(path.sep) ? normRoot : `${normRoot}${path.sep}`;
  return normTarget.startsWith(prefix);
}

/** @param {string} a @param {string} b */
function sameNormalizedPath(a, b) {
  const normA = process.platform === 'win32' ? a.toLowerCase() : a;
  const normB = process.platform === 'win32' ? b.toLowerCase() : b;
  return normA === normB;
}

/** @param {string} rawPath */
function resolveCanonicalPath(rawPath) {
  const resolved = path.resolve(String(rawPath ?? ''));
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

/** @param {string} homeDir @param {boolean} insideTmp */
function collectSensitiveWorkerRoots(homeDir, insideTmp) {
  const roots = [
    path.join(homeDir, '.ssh'),
    path.join(homeDir, '.gnupg'),
    path.join(homeDir, '.aws'),
    path.join(homeDir, '.kube'),
    path.join(homeDir, '.docker'),
    path.join(homeDir, '.config'),
  ];
  if (process.platform === 'win32') {
    for (const envKey of ['WINDIR', 'SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'APPDATA']) {
      if (process.env[envKey]) roots.push(process.env[envKey]);
    }
    if (process.env.LOCALAPPDATA && !insideTmp) roots.push(process.env.LOCALAPPDATA);
    const sysPrefix = `${process.env.SystemDrive || 'C:'}${path.sep}`;
    roots.push(
      path.join(sysPrefix, 'Windows'),
      path.join(sysPrefix, 'Program Files'),
      path.join(sysPrefix, 'Program Files (x86)'),
      path.join(sysPrefix, 'ProgramData'),
      path.join(sysPrefix, 'Users', 'Default'),
      path.join(sysPrefix, 'Recovery'),
      path.join(sysPrefix, 'System Volume Information'),
    );
    return roots;
  }
  roots.push(
    '/bin', '/boot', '/dev', '/etc', '/lib', '/lib64',
    '/proc', '/root', '/run', '/sbin', '/sys', '/usr',
    '/System', '/Library', '/Applications',
  );
  if (!insideTmp) roots.push('/var');
  return roots;
}

/**
 * Validate that a worker `cwd` is an existing directory outside sensitive system
 * and credential locations (and never `_meta` itself).
 * @param {string} cwd
 * @param {{ metaRoot?: string }} [options]
 */
export function validateWorkerCwd(cwd, { metaRoot = '' } = {}) {
  const raw = String(cwd ?? '').trim();
  if (!raw) throw Object.assign(new Error('Worker cwd is required.'), { code: 'unsafe_worker_cwd' });
  const resolved = path.resolve(raw);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw Object.assign(new Error(`Worker cwd must be an existing directory: ${resolved}`), { code: 'unsafe_worker_cwd' });
  }
  const realCwd = resolveCanonicalPath(resolved);
  const tmpDir = resolveCanonicalPath(os.tmpdir());
  const homeDir = resolveCanonicalPath(os.homedir());
  if (sameNormalizedPath(realCwd, path.parse(realCwd).root)
    || sameNormalizedPath(realCwd, homeDir)
    || sameNormalizedPath(realCwd, tmpDir)) {
    throw Object.assign(new Error(`Refusing broad base directory as worker cwd: ${realCwd}`), { code: 'unsafe_worker_cwd' });
  }
  if (metaRoot && isWithinBoundary(resolveCanonicalPath(metaRoot), realCwd)) {
    throw Object.assign(new Error(`Refusing bots internal metadata directory as worker cwd: ${realCwd}`), { code: 'unsafe_worker_cwd' });
  }
  for (const sensitive of collectSensitiveWorkerRoots(homeDir, isWithinBoundary(tmpDir, realCwd))) {
    if (isWithinBoundary(resolveCanonicalPath(sensitive), realCwd)) {
      throw Object.assign(new Error(`Refusing sensitive system/config directory as worker cwd: ${realCwd}`), { code: 'unsafe_worker_cwd' });
    }
  }
  return realCwd;
}

/**
 * @param {string} cmd
 * @returns {{ ok: true, tokens: string[] } | { ok: false, error: string }}
 */
function scanVerifyCommandTokens(cmd) {
  /** @type {string[]} */
  const tokens = [];
  let current = '';
  let hasToken = false;
  /** @type {'' | "'" | '"'} */
  let quote = '';
  for (let i = 0; i < cmd.length; i += 1) {
    const ch = cmd[i];
    if (quote === "'") {
      if (ch === "'") quote = '';
      else current += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '\\' && (cmd[i + 1] === '"' || cmd[i + 1] === '\\')) {
        current += cmd[i + 1];
        i += 1;
      } else if (ch === '"') quote = '';
      else current += ch;
      continue;
    }
    if (/\s/u.test(ch)) {
      if (hasToken) { tokens.push(current); current = ''; hasToken = false; }
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; hasToken = true; continue; }
    if (UNQUOTED_SHELL_META_RE.test(ch)) {
      return {
        ok: false,
        error: `Verification command contains forbidden shell operator "${ch}". Use a single direct executable command without shell chaining or redirection.`,
      };
    }
    current += ch;
    hasToken = true;
  }
  if (quote !== '') return { ok: false, error: 'Verification command has an unclosed quote.' };
  if (hasToken) tokens.push(current);
  return { ok: true, tokens };
}

/**
 * Parse and validate `verifyCmd` into executable + argv without shell metacharacter injection.
 * @param {string} verifyCmd
 * @returns {{ ok: true, file: string, args: string[] } | { ok: false, error: string }}
 */
export function parseAndValidateVerifyCommand(verifyCmd) {
  const cmd = String(verifyCmd ?? '').trim();
  if (!cmd) return { ok: false, error: 'Verification command cannot be empty.' };
  if (cmd.length > MAX_VERIFY_CMD_LENGTH) return { ok: false, error: `Verification command exceeds ${MAX_VERIFY_CMD_LENGTH} characters.` };
  if (/[\0\r\n]/u.test(cmd)) return { ok: false, error: 'Verification command must not contain control or newline characters.' };
  const scanned = scanVerifyCommandTokens(cmd);
  if (!scanned.ok) return { ok: false, error: scanned.error };
  const tokens = scanned.tokens;
  if (tokens.length === 0 || !tokens[0]) return { ok: false, error: 'Verification command executable is missing.' };
  const exeBase = path.basename(tokens[0]).toLowerCase();
  if (FORBIDDEN_VERIFY_SHELL_EXECUTABLES.has(exeBase)) {
    return { ok: false, error: `Direct shell interpreter "${exeBase}" is not allowed as verifyCmd.` };
  }
  return { ok: true, file: tokens[0], args: tokens.slice(1) };
}

/** @param {string[]} args @param {{ cwd: string, timeoutMs?: number }} opts */
async function defaultExecGit(args, { cwd, timeoutMs = GIT_TIMEOUT_MS }) {
  const { stdout, stderr } = await execFileAsync('git', args, {
    cwd,
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
  });
  return { stdout: String(stdout ?? ''), stderr: String(stderr ?? '') };
}

/**
 * Detect whether `cwd` resides inside a Git repository and resolve its root & HEAD.
 * @param {string} cwd
 * @param {{ execGit?: typeof defaultExecGit }} [options]
 */
export async function detectGitRepository(cwd, options = {}) {
  const resolved = path.resolve(String(cwd ?? ''));
  if (!resolved || !fs.existsSync(resolved)) {
    return { isGitRepo: false, repoRoot: null, branch: null, headSha: null };
  }
  const execGit = typeof options.execGit === 'function' ? options.execGit : defaultExecGit;
  try {
    const top = await execGit(['rev-parse', '--show-toplevel'], { cwd: resolved });
    const repoRoot = top.stdout.trim();
    if (!repoRoot) return { isGitRepo: false, repoRoot: null, branch: null, headSha: null };
    let headSha = null;
    let branch = null;
    try {
      const sha = await execGit(['rev-parse', 'HEAD'], { cwd: repoRoot });
      headSha = sha.stdout.trim() || null;
    } catch {
      // Unborn repository (no commits yet) cannot create a worktree from HEAD.
      headSha = null;
    }
    try {
      const br = await execGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoRoot });
      branch = br.stdout.trim() || null;
    } catch {
      branch = null;
    }
    return { isGitRepo: true, repoRoot: path.resolve(repoRoot), branch, headSha };
  } catch {
    return { isGitRepo: false, repoRoot: null, branch: null, headSha: null };
  }
}

/**
 * Check whether `botId` is within its concurrent active worker limit.
 * @param {any} workStore
 * @param {string} botId
 * @param {{ maxConcurrency?: number }} [options]
 */
export function checkWorkerConcurrency(workStore, botId, options = {}) {
  const maxConcurrency = Math.max(1, Number(options.maxConcurrency) || BOT_WORKER_MAX_CONCURRENCY);
  /** @type {Array<any>} */
  const openRows = workStore?.listWork?.({ botId, openOnly: true, limit: 100 }) ?? [];
  const activeDispatches = openRows.map((/** @type {any} */ row) => row.dispatchId);
  return {
    allowed: openRows.length < maxConcurrency,
    activeCount: openRows.length,
    maxConcurrency,
    activeDispatches,
  };
}

/**
 * Create a detached Git worktree under `<metaRoot>/worktrees/<dispatchId>`.
 * @param {{
 *   repoRoot: string,
 *   metaRoot: string,
 *   dispatchId: string,
 *   baseRef?: string,
 *   execGit?: typeof defaultExecGit,
 * }} params
 */
export async function createIsolatedWorktree(params) {
  const { repoRoot, metaRoot, dispatchId, baseRef = 'HEAD' } = params;
  const execGit = typeof params.execGit === 'function' ? params.execGit : defaultExecGit;
  const worktreePath = resolveWorktreePath(metaRoot, dispatchId);
  fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
  await execGit(['worktree', 'add', '--detach', worktreePath, baseRef], { cwd: repoRoot });
  return { worktreePath, repoRoot, dispatchId, baseRef, created: true };
}

/**
 * Safely remove an isolated worktree strictly inside `<metaRoot>/worktrees/`.
 * Unlinks symlinks without following them outside the boundary.
 * @param {{
 *   repoRoot?: string | null,
 *   metaRoot: string,
 *   dispatchId: string,
 *   worktreePath?: string | null,
 *   execGit?: typeof defaultExecGit,
 * }} params
 */
export async function removeIsolatedWorktree(params) {
  const { repoRoot = null, metaRoot, dispatchId } = params;
  const execGit = typeof params.execGit === 'function' ? params.execGit : defaultExecGit;
  const expectedPath = resolveWorktreePath(metaRoot, dispatchId);
  const targetPath = params.worktreePath ? path.resolve(params.worktreePath) : expectedPath;
  const worktreesRoot = path.resolve(metaRoot, 'worktrees');

  if (!isWithinBoundary(worktreesRoot, targetPath) || targetPath === worktreesRoot) {
    throw Object.assign(new Error(`Refusing to remove worktree outside boundary: ${targetPath}`), {
      code: 'path_traversal',
    });
  }

  let gitRemoved = false;
  if (repoRoot && fs.existsSync(repoRoot)) {
    try {
      await execGit(['worktree', 'remove', '--force', targetPath], { cwd: repoRoot });
      gitRemoved = true;
    } catch {
      // Fall back to direct boundary-checked removal + prune below.
    }
    try {
      await execGit(['worktree', 'prune'], { cwd: repoRoot });
    } catch {
      // Best-effort prune when repo metadata is already clean.
    }
  }

  if (fs.existsSync(targetPath)) {
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink()) {
      fs.unlinkSync(targetPath);
    } else {
      fs.rmSync(targetPath, { recursive: true, force: true });
    }
  }

  return { removed: !fs.existsSync(targetPath), gitRemoved, worktreePath: targetPath };
}

/** @param {string[]} chunks @param {Buffer} chunk @param {{ bytes: number }} state */
function pushCappedChunk(chunks, chunk, state) {
  if (state.bytes >= MAX_CAPTURE_BYTES) return;
  const remaining = MAX_CAPTURE_BYTES - state.bytes;
  const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
  chunks.push(slice.toString('utf8'));
  state.bytes += slice.length;
}

/** @param {any} custom @param {number} startedAt */
function normalizeCustomVerify(custom, startedAt) {
  const exitCode = Number.isInteger(custom?.exitCode) ? custom.exitCode : (custom?.ok ? 0 : 1);
  const stdout = String(custom?.stdout ?? '');
  const stderr = String(custom?.stderr ?? '');
  const combined = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
  return {
    ok: Boolean(custom?.ok ?? exitCode === 0),
    exitCode,
    stdout,
    stderr,
    tail: combined.slice(-EVIDENCE_TAIL_CHARS),
    timedOut: Boolean(custom?.timedOut),
    durationMs: Number.isFinite(custom?.durationMs) ? custom.durationMs : Date.now() - startedAt,
  };
}

/**
 * Execute an empirical verification shell command inside `cwd` with timeout and capped output.
 * @param {string} verifyCmd
 * @param {{ cwd: string, timeoutMs?: number, execCommand?: (cmd: string, opts: { cwd: string, timeoutMs: number, file: string, args: string[] }) => Promise<any> }} options
 */
export async function runVerifyCommand(verifyCmd, options) {
  const cmd = String(verifyCmd ?? '').trim();
  const parsed = parseAndValidateVerifyCommand(cmd);
  if (!parsed.ok) {
    throw Object.assign(new Error(parsed.error || 'Invalid verification command.'), { code: 'invalid_verify_command' });
  }
  const cwd = path.resolve(String(options?.cwd ?? ''));
  const timeoutMs = Math.max(1000, Number(options?.timeoutMs) || VERIFY_DEFAULT_TIMEOUT_MS);
  const startedAt = Date.now();

  if (typeof options?.execCommand === 'function') {
    return normalizeCustomVerify(await options.execCommand(cmd, { cwd, timeoutMs, file: parsed.file, args: parsed.args }), startedAt);
  }

  return new Promise((resolve) => {
    const child = spawn(parsed.file, parsed.args, { cwd, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    /** @type {string[]} */
    const outChunks = [];
    /** @type {string[]} */
    const errChunks = [];
    const outState = { bytes: 0 };
    const errState = { bytes: 0 };
    let timedOut = false;
    let settled = false;

    /** @param {number | null} exitCode @param {unknown} [spawnError] */
    const finish = (exitCode, spawnError = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stdout = outChunks.join('');
      const errRaw = errChunks.join('');
      const stderr = spawnError ? `${errRaw}\n${String(/** @type {any} */ (spawnError)?.message ?? spawnError)}`.trim() : errRaw;
      const combined = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
      resolve({
        ok: !timedOut && !spawnError && exitCode === 0,
        exitCode: Number.isInteger(exitCode) ? exitCode : 1,
        stdout,
        stderr,
        tail: combined.slice(-EVIDENCE_TAIL_CHARS),
        timedOut,
        durationMs: Date.now() - startedAt,
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch { /* Best-effort kill on verify timeout. */ }
      finish(124);
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on('data', (chunk) => pushCappedChunk(outChunks, chunk, outState));
    child.stderr?.on('data', (chunk) => pushCappedChunk(errChunks, chunk, errState));
    child.on('error', (err) => finish(1, err));
    child.on('close', (code) => finish(code ?? 1));
  });
}

/** @param {any} args @param {string} effectiveCwd */
function formatWorkerPrompt(args, effectiveCwd) {
  const sections = [String(args.prompt ?? '').trim()];
  if (args.doneMeans) sections.push(`## Done Means\n${String(args.doneMeans).trim()}`);
  if (args.verifyCmd) sections.push(`## Verification Command\n\`${String(args.verifyCmd).trim()}\``);
  sections.push(`## Working Directory\n\`${effectiveCwd}\``);
  return sections.join('\n\n');
}

const MAX_REPORTED_DIRTY_FILES = 30;

/**
 * Format a compact human-readable summary of unmerged commits and dirty files in a worktree.
 * @param {{ commitCount: number, hasNewCommits: boolean, dirtyFiles: string[], branch: string | null }} info
 */
function formatWorktreeChangeSummary({ commitCount, hasNewCommits, dirtyFiles, branch }) {
  const parts = [];
  if (branch) parts.push(`branch=${branch}`);
  if (hasNewCommits) {
    parts.push(commitCount > 0 ? `${commitCount} new commit(s)` : 'HEAD moved from base');
  }
  if (dirtyFiles.length > 0) {
    const preview = dirtyFiles.slice(0, 8).join(', ');
    const more = dirtyFiles.length > 8 ? ` (+${dirtyFiles.length - 8} more)` : '';
    parts.push(`${dirtyFiles.length} uncommitted file(s): ${preview}${more}`);
  }
  return parts.length > 0 ? parts.join('; ') : 'clean (no commits or file edits)';
}

/** @param {{ worktreePath: string, baseSha: string | null, exists: boolean, summary: string, inspectionError: string | null }} base */
function emptyWorktreeInspection({ worktreePath, baseSha, exists, summary, inspectionError }) {
  return {
    exists, worktreePath, baseSha, headSha: null, branch: null, commitCount: 0,
    dirtyFiles: [], hasUncommittedChanges: false, hasNewCommits: false, hasChanges: false, summary, inspectionError,
  };
}

/** @param {typeof defaultExecGit} execGit @param {string} worktreePath @param {string | null} baseSha */
async function readWorktreeHeadState(execGit, worktreePath, baseSha) {
  const headRes = await execGit(['rev-parse', 'HEAD'], { cwd: worktreePath });
  const headSha = headRes.stdout.trim() || null;
  let branch = null;
  try {
    const rawBr = (await execGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: worktreePath })).stdout.trim();
    branch = rawBr && rawBr !== 'HEAD' ? rawBr : null;
  } catch {
    // Detached HEAD or unborn branch has no symbolic branch name.
    branch = null;
  }
  const hasNewCommits = Boolean(baseSha && headSha && headSha !== baseSha);
  let commitCount = 0;
  if (hasNewCommits && baseSha && headSha) {
    try {
      const parsed = Number.parseInt((await execGit(['rev-list', '--count', `${baseSha}..${headSha}`], { cwd: worktreePath })).stdout.trim(), 10);
      commitCount = Number.isFinite(parsed) && parsed >= 0 ? parsed : 1;
    } catch {
      // Fallback when baseSha is not an ancestor (e.g. worker amended/rebased commits).
      commitCount = 1;
    }
  }
  return { headSha, branch, hasNewCommits, commitCount };
}

/** @param {{ worktreePath: string, baseSha?: string | null, execGit?: typeof defaultExecGit }} params */
export async function inspectWorktreeDirectory(params) {
  const worktreePath = path.resolve(String(params.worktreePath ?? ''));
  const baseSha = params.baseSha ? String(params.baseSha).trim() : null;
  const execGit = typeof params.execGit === 'function' ? params.execGit : defaultExecGit;
  if (!worktreePath || !fs.existsSync(worktreePath)) {
    return emptyWorktreeInspection({ worktreePath, baseSha, exists: false, summary: 'worktree directory not found', inspectionError: null });
  }
  try {
    const statusOut = await execGit(['status', '--porcelain'], { cwd: worktreePath });
    const dirtyFiles = statusOut.stdout.split(/\r?\n/u).map((line) => line.trimEnd()).filter(Boolean);
    const { headSha, branch, hasNewCommits, commitCount } = await readWorktreeHeadState(execGit, worktreePath, baseSha);
    const hasUncommittedChanges = dirtyFiles.length > 0;
    const hasChanges = hasUncommittedChanges || hasNewCommits;
    return {
      exists: true, worktreePath, baseSha, headSha, branch, commitCount,
      dirtyFiles: dirtyFiles.slice(0, MAX_REPORTED_DIRTY_FILES),
      hasUncommittedChanges, hasNewCommits, hasChanges,
      summary: formatWorktreeChangeSummary({ commitCount, hasNewCommits, dirtyFiles, branch }),
      inspectionError: null,
    };
  } catch (error) {
    const msg = String(/** @type {any} */ (error)?.message ?? error);
    return emptyWorktreeInspection({ worktreePath, baseSha, exists: true, summary: `git inspection failed: ${msg}`, inspectionError: msg });
  }
}

/** @param {any} worktree */
function formatRetainedWorktreeNote(worktree) {
  if (!worktree?.retained || !worktree.worktreePath) return '';
  return `\n已保留隔离 Worktree：\`${worktree.worktreePath}\`${worktree.summary ? `（${worktree.summary}）` : ''}`;
}

/** @param {{ passed: boolean, verify: any, verifyCmd: string, turn: any, dispatchId: string, worktree: any }} info */
function formatWorkerOutcomeComment({ passed, verify, verifyCmd, turn, dispatchId, worktree }) {
  const worktreeNote = formatRetainedWorktreeNote(worktree);
  if (!passed) {
    const base = verify
      ? `Worker 实证校验失败（exitCode=${verify.exitCode}，命令：\`${verifyCmd}\`）：\n${verify.tail || '(无输出)'}`
      : `Worker 执行失败：${turn?.error || 'worker_turn_failed'}`;
    return `${base}${worktreeNote}`;
  }
  const base = verify
    ? `Worker 实证校验通过（exitCode=0，命令：\`${verifyCmd}\`）。`
    : `Worker 已完成执行（dispatchId=${dispatchId}）。`;
  return `${base}${worktreeNote}`;
}

/** @param {any} params */
function recordWorkerItemOutcome(params) {
  const { runtime, caller, homeDir, itemUid, dispatchId, verifyCmd, verify, turn, passed, doneMeans, worktree } = params;
  if (!itemUid) return null;
  const turnOk = turn?.ok !== false;
  const evidence = verify
    ? `cmd=${verifyCmd} exit=${verify.exitCode} ${verify.tail || '(no output)'}`
    : (turnOk ? String(turn?.reply || 'worker turn completed').slice(0, 400) : `turn_error=${turn?.error || 'worker_turn_failed'}`);
  const notesParts = [doneMeans ? String(doneMeans).slice(0, 220) : ''];
  if (worktree?.retained && worktree.worktreePath) notesParts.push(`worktree=${worktree.worktreePath}`);
  const entry = appendDecisionTsv(homeDir, itemUid, {
    actor: `worker:${dispatchId}`, phase: verifyCmd ? 'verify' : 'execute',
    decision: passed ? 'verified' : 'failed', evidence: evidence.slice(0, 500),
    notes: notesParts.filter(Boolean).join(' | ').slice(0, 300),
  }, { botId: caller.bot.id }).entry;

  const actor = { kind: 'bot', botId: caller.bot.id, chatId: caller.sessionId };
  const comment = formatWorkerOutcomeComment({ passed, verify, verifyCmd, turn, dispatchId, worktree });
  if (!passed) runtime.itemsStore.set(itemUid, { status: 'needs_you', comment }, actor);
  else runtime.itemsStore.comment(itemUid, { text: comment }, actor);
  return entry;
}

/** @param {any} params @param {string} msg */
function escalateWorkerException(params, msg) {
  const { runtime, caller, homeDir, itemUid, dispatchId, verifyCmd, worktree, onError } = params;
  if (!itemUid) return;
  try {
    const worktreeNote = formatRetainedWorktreeNote(worktree);
    appendDecisionTsv(homeDir, itemUid, {
      actor: `worker:${dispatchId}`,
      phase: verifyCmd ? 'verify' : 'execute',
      decision: 'failed',
      evidence: `exception=${msg.slice(0, 400)}`,
      notes: worktree?.retained && worktree.worktreePath ? `worktree=${worktree.worktreePath}` : '',
    }, { botId: caller.bot.id });
    runtime.itemsStore.set(itemUid, {
      status: 'needs_you',
      comment: `Worker 异常中止（dispatchId=${dispatchId}）：${msg}${worktreeNote}`,
    }, { kind: 'bot', botId: caller.bot.id, chatId: caller.sessionId });
  } catch (innerErr) {
    onError?.('bot_work_start:escalate', innerErr, { dispatchId, itemUid });
  }
}

/**
 * Decide whether to keep or reclaim an isolated worktree after worker completion.
 * By default (`keepWorktree` omitted), retains any worktree with unmerged edits or
 * commits so worker output is never silently destroyed, while reclaiming clean ones.
 * @param {{
 *   isolatedWorktree: boolean,
 *   keepWorktree: unknown,
 *   worktreeRunner: any,
 *   dispatchId: string,
 *   effectiveCwd: string,
 *   onError?: (tag: string, err: unknown, meta?: Record<string, any>) => void,
 * }} params
 */
async function settleWorkerWorktree({ isolatedWorktree, keepWorktree, worktreeRunner, dispatchId, effectiveCwd, onError }) {
  if (!isolatedWorktree) {
    return { isolated: false, retained: false, cleaned: false, reason: 'direct_cwd', worktreePath: effectiveCwd };
  }
  const inspection = typeof worktreeRunner.inspectWorktreeChanges === 'function'
    ? await worktreeRunner.inspectWorktreeChanges(dispatchId)
    : await inspectWorktreeDirectory({ worktreePath: effectiveCwd });

  let retain = false;
  let reason = 'clean_worktree';
  if (keepWorktree === true) {
    retain = true;
    reason = 'explicit_keep';
  } else if (keepWorktree === false) {
    retain = false;
    reason = 'explicit_discard';
  } else if (inspection.hasChanges) {
    retain = true;
    reason = 'unmerged_changes';
  } else if (inspection.inspectionError && inspection.exists) {
    retain = true;
    reason = 'inspection_failed_safe_keep';
  }

  let cleaned = false;
  if (!retain) {
    try {
      const cleanRes = await worktreeRunner.cleanupWorktree(dispatchId);
      cleaned = Boolean(cleanRes?.removed);
    } catch (cleanupErr) {
      onError?.('bot_work_start:cleanup', cleanupErr, { dispatchId });
    }
  } else {
    worktreeRunner.markWorktreeRetained?.(dispatchId);
  }

  return {
    isolated: true, retained: retain || !cleaned, cleaned, reason,
    worktreePath: inspection.worktreePath || effectiveCwd,
    branch: inspection.branch, baseSha: inspection.baseSha, headSha: inspection.headSha,
    commitCount: inspection.commitCount, dirtyFiles: inspection.dirtyFiles,
    hasUncommittedChanges: inspection.hasUncommittedChanges, hasNewCommits: inspection.hasNewCommits,
    hasChanges: inspection.hasChanges, summary: inspection.summary,
  };
}

/** @param {any} params */
export async function executeDispatchedWorker(params) {
  const { runtime, caller, homeDir, worktreeRunner, dispatchId, sessionId, effectiveCwd, isolatedWorktree, itemUid, args, onError } = params;
  const verifyCmd = args.verifyCmd ? String(args.verifyCmd).trim() : '';
  const workerPrompt = formatWorkerPrompt(args, effectiveCwd);
  /** @type {any} */ let worktree = null;
  let worktreeSettled = false;

  const settleOnce = async () => {
    if (worktreeSettled) return worktree;
    worktreeSettled = true;
    worktree = await settleWorkerWorktree({
      isolatedWorktree, keepWorktree: args.keepWorktree, worktreeRunner, dispatchId, effectiveCwd, onError,
    });
    return worktree;
  };

  try {
    const turn = await runtime.sessionRuntime.runSingleTurn(sessionId, workerPrompt, {
      botId: caller.bot.id, sourceKind: 'dsh-bots:worker', source: { kind: 'dsh-bots:worker', dispatchId },
    });
    const turnOk = turn?.ok !== false;
    const verify = turnOk && verifyCmd ? await worktreeRunner.verifyWorkerResult(verifyCmd, { cwd: effectiveCwd }) : null;
    const passed = turnOk && (!verify || verify.ok);
    const exitCode = verify ? verify.exitCode : (turnOk ? 0 : 1);
    const settledWorktree = await settleOnce();
    const decisionEntry = recordWorkerItemOutcome({
      runtime, caller, homeDir, itemUid, dispatchId, verifyCmd, verify, turn, passed, doneMeans: args.doneMeans, worktree: settledWorktree,
    });
    runtime.workStore.closeWorkByDispatch?.(dispatchId, { reason: passed ? 'task_gone' : 'start_failed' });
    return { ok: passed, exitCode, turn, verify, decisionEntry, worktree: settledWorktree, dispatchId, sessionId };
  } catch (error) {
    const msg = String(/** @type {any} */ (error)?.message ?? error);
    onError?.('bot_work_start', error, { dispatchId, sessionId, itemUid });
    const settledWorktree = await settleOnce();
    runtime.workStore.closeWorkByDispatch?.(dispatchId, { reason: 'start_failed' });
    escalateWorkerException({ runtime, caller, homeDir, itemUid, dispatchId, verifyCmd, worktree: settledWorktree, onError }, msg);
    return { ok: false, exitCode: 1, error: msg, worktree: settledWorktree, dispatchId, sessionId };
  } finally {
    if (!worktreeSettled && isolatedWorktree) {
      await settleOnce().catch((cleanupErr) => { onError?.('bot_work_start:cleanup', cleanupErr, { dispatchId }); });
    }
    runtime.eventBus.emit({ botIds: [caller.bot.id], kinds: ['workers', 'items', 'chats'] });
  }
}

/**
 * Create a stateful worktree & verification runner bound to `_meta` and `workStore`.
 * @param {{ metaRoot: string, workStore?: any, maxConcurrency?: number, execGit?: typeof defaultExecGit, execCommand?: (cmd: string, opts: { cwd: string, timeoutMs: number }) => Promise<any> }} deps
 */
export function createWorktreeRunner(deps) {
  const { metaRoot, workStore = null, maxConcurrency = BOT_WORKER_MAX_CONCURRENCY, execGit, execCommand } = deps ?? {};
  if (!metaRoot) throw new Error('createWorktreeRunner requires metaRoot');
  /** @type {Map<string, { repoRoot: string | null, worktreePath: string, baseSha: string | null, retained?: boolean }>} */
  const activeWorktrees = new Map();
  /** @param {string} botId */
  const checkConcurrency = (botId) => checkWorkerConcurrency(workStore, botId, { maxConcurrency });

  /** @param {{ botId: string, cwd: string, dispatchId: string, useWorktree?: boolean }} params */
  async function prepareWorkerCwd({ botId, cwd, dispatchId, useWorktree = true }) {
    const quota = checkConcurrency(botId);
    if (!quota.allowed) {
      throw Object.assign(
        new Error(`Worker concurrency limit reached (${quota.activeCount}/${quota.maxConcurrency}) for bot ${botId}`),
        { code: 'worker_concurrency_exceeded', data: quota },
      );
    }
    const resolvedCwd = validateWorkerCwd(cwd, { metaRoot });
    const repo = await detectGitRepository(resolvedCwd, { execGit });
    const shouldIsolate = useWorktree !== false && repo.isGitRepo && Boolean(repo.repoRoot) && Boolean(repo.headSha);
    if (!shouldIsolate || !repo.repoRoot || !repo.headSha) {
      return {
        cwd: resolvedCwd, originalCwd: resolvedCwd, isolatedWorktree: false,
        isGitRepo: repo.isGitRepo, repoRoot: repo.repoRoot, worktreePath: null, baseSha: repo.headSha ?? null,
      };
    }
    const created = await createIsolatedWorktree({
      repoRoot: repo.repoRoot, metaRoot, dispatchId, baseRef: repo.headSha, execGit,
    });
    activeWorktrees.set(dispatchId, { repoRoot: repo.repoRoot, worktreePath: created.worktreePath, baseSha: repo.headSha });
    return {
      cwd: created.worktreePath, originalCwd: resolvedCwd, isolatedWorktree: true,
      isGitRepo: true, repoRoot: repo.repoRoot, worktreePath: created.worktreePath, baseSha: repo.headSha,
    };
  }

  /** @param {string} dispatchId */
  function inspectWorktreeChanges(dispatchId) {
    const tracked = activeWorktrees.get(dispatchId);
    return inspectWorktreeDirectory({
      worktreePath: tracked?.worktreePath ?? resolveWorktreePath(metaRoot, dispatchId),
      baseSha: tracked?.baseSha ?? null,
      execGit,
    });
  }

  /** @param {string} dispatchId */
  function markWorktreeRetained(dispatchId) {
    const tracked = activeWorktrees.get(dispatchId);
    if (tracked) activeWorktrees.set(dispatchId, { ...tracked, retained: true });
  }

  /** @param {string} dispatchId */
  async function cleanupWorktree(dispatchId) {
    const tracked = activeWorktrees.get(dispatchId);
    activeWorktrees.delete(dispatchId);
    if (!tracked) return { removed: false, reason: 'not_tracked' };
    return removeIsolatedWorktree({ repoRoot: tracked.repoRoot, metaRoot, dispatchId, worktreePath: tracked.worktreePath, execGit });
  }

  /** @param {{ includeRetained?: boolean }} [options] */
  async function cleanupAll({ includeRetained = false } = {}) {
    const results = [];
    for (const [id, tracked] of [...activeWorktrees.entries()]) {
      if (!includeRetained && tracked?.retained === true) continue;
      results.push({ dispatchId: id, ...(await cleanupWorktree(id)) });
    }
    return results;
  }

  /** @param {string} verifyCmd @param {{ cwd: string, timeoutMs?: number }} opts */
  const verifyWorkerResult = (verifyCmd, opts) => runVerifyCommand(verifyCmd, { ...opts, execCommand });

  return {
    /** @param {string} cwd */
    detectGitRepository: (cwd) => detectGitRepository(cwd, { execGit }),
    /** @param {string} cwd */
    validateWorkerCwd: (cwd) => validateWorkerCwd(cwd, { metaRoot }),
    checkConcurrency, prepareWorkerCwd, inspectWorktreeChanges, markWorktreeRetained,
    verifyWorkerResult, cleanupWorktree, cleanupAll,
    listActiveWorktrees: () => [...activeWorktrees.entries()].map(([dispatchId, info]) => ({ dispatchId, ...info })),
  };
}
