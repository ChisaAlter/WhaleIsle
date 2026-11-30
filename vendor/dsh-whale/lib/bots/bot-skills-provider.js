/**
 * Dynamic per-bot `ctx.skills` provider for Wisle Bots.
 *
 * Discovers a bot's own skills (`<botHome>/skills/<name>/SKILL.md`) and linked
 * project skills (`_meta/bot-linked-skills/<botId>/skills/<name>/SKILL.md`)
 * strictly isolated per-`cwd`. Returns `{ candidates, complete: false }` for bot
 * home directories so Harness `SkillRegistry.collectCache` never freezes stale
 * pre-boot `[]` or misses newly authored/linked skills, while returning
 * `{ candidates: [], complete: true }` for non-bot workspaces so ordinary
 * sessions keep full caching and never trigger lazy `bots.db` initialization.
 */
import fs from 'node:fs';
import path from 'node:path';
import { botMetaDir, botsRootDir } from './fs-home.js';

const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const BOT_OWN_SKILL_RANK = 210;
const BOT_LINKED_SKILL_RANK = 220;
export const BOT_SKILLS_PROVIDER_NAME = 'dsh-whale-bot-skills';

/** @param {string} value */
function normPath(value) {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** @param {string} a @param {string} b */
function samePath(a, b) {
  return normPath(a) === normPath(b);
}

/** @param {string | undefined} cwd @param {string | undefined} home */
function isUnderBotsRoot(cwd, home) {
  if (!cwd || !home) return false;
  const root = normPath(botsRootDir(home));
  const target = normPath(cwd);
  if (target === root) return true;
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return target.startsWith(prefix);
}

/** @param {string} raw */
function parseSkillMarkdown(raw) {
  const text = String(raw ?? '').replace(/\r\n/gu, '\n');
  if (!text.startsWith('---\n')) {
    return { meta: {}, content: text.trim() };
  }
  const end = text.indexOf('\n---', 4);
  if (end < 0) return { meta: {}, content: text.trim() };
  const header = text.slice(4, end);
  const body = text.slice(end + 4).replace(/^\n+/u, '');
  /** @type {Record<string, string>} */
  const meta = {};
  for (const line of header.split('\n')) {
    const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/u.exec(line);
    if (!match) continue;
    const key = match[1].trim().toLowerCase();
    const val = match[2].trim().replace(/^(['"])(.*)\1$/u, '$2').trim();
    meta[key] = val;
  }
  return { meta, content: body.trim() };
}

/** @param {string} rootDir @param {number} rank @param {string} source */
function scanSkillRoot(rootDir, rank, source) {
  if (!rootDir || !fs.existsSync(rootDir)) return [];
  let entries;
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const candidates = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const dirPath = path.join(rootDir, entry.name);
    const skillPath = path.join(dirPath, 'SKILL.md');
    if (!fs.existsSync(skillPath)) continue;
    let raw;
    try {
      raw = fs.readFileSync(skillPath, 'utf8');
    } catch {
      continue;
    }
    const { meta } = parseSkillMarkdown(raw);
    const name = String(meta.name || entry.name).trim().toLowerCase();
    if (!SKILL_NAME_RE.test(name)) continue;
    const description = String(meta.description || `Bot skill ${name}`).trim();
    const whenToUse = meta['when-to-use'] || meta.whentouse || undefined;
    const modelInvocable = meta['disable-model-invocation'] !== 'true';
    const userInvocable = meta['user-invocable'] !== 'false';
    candidates.push({
      name,
      description,
      ...(whenToUse ? { whenToUse } : {}),
      invocation: { modelInvocable, userInvocable },
      provider: BOT_SKILLS_PROVIDER_NAME,
      source,
      rank,
      locator: { path: skillPath, directory: dirPath },
      resourceBase: { kind: 'directory', path: dirPath },
      path: skillPath,
    });
  }
  return candidates;
}

/** @param {any} runtime @param {string | undefined} cwd */
function resolveBotForCwd(runtime, cwd) {
  if (!runtime?.dshHome || !cwd || !runtime?.botsStore?.listBots) return null;
  const root = botsRootDir(runtime.dshHome);
  return runtime.botsStore.listBots().find((/** @type {any} */ b) => samePath(cwd, path.join(root, b.folder))) ?? null;
}

/**
 * Create a Harness `SkillProvider` backed by a Bot's own `skills/` and linked project skills.
 * @param {(hint?: { forceForBotPreset?: boolean }) => any} getRuntime
 * @param {{ home?: string, control?: { signal?: AbortSignal, invalidate?: () => void } }} [options]
 */
export function createBotSkillsProvider(getRuntime, options = {}) {
  const configuredHome = options?.home || '';
  return {
    name: BOT_SKILLS_PROVIDER_NAME,
    /** @param {{ cwd?: string }} [lookup] */
    async list(lookup = {}) {
      const cwd = lookup?.cwd;
      if (!cwd) return { candidates: [], complete: true };
      if (configuredHome && !isUnderBotsRoot(cwd, configuredHome)) {
        return { candidates: [], complete: true };
      }
      const inBotsDir = configuredHome ? isUnderBotsRoot(cwd, configuredHome) : false;
      const runtime = getRuntime(inBotsDir ? { forceForBotPreset: true } : undefined);
      if (!runtime?.dshHome) {
        return { candidates: [], complete: false };
      }
      if (!configuredHome && !isUnderBotsRoot(cwd, runtime.dshHome)) {
        return { candidates: [], complete: true };
      }
      const bot = resolveBotForCwd(runtime, cwd);
      if (!bot) {
        return { candidates: [], complete: false };
      }
      const ownDir = path.join(botsRootDir(runtime.dshHome), bot.folder, 'skills');
      const linkedDir = path.join(botMetaDir(runtime.dshHome), 'bot-linked-skills', encodeURIComponent(String(bot.id).trim()), 'skills');
      return {
        candidates: [
          ...scanSkillRoot(ownDir, BOT_OWN_SKILL_RANK, 'bot-own'),
          ...scanSkillRoot(linkedDir, BOT_LINKED_SKILL_RANK, 'bot-linked'),
        ],
        complete: false,
      };
    },
    /** @param {any} candidate */
    async get(candidate) {
      const skillPath = candidate?.locator?.path ?? candidate?.path;
      if (!skillPath || !fs.existsSync(skillPath)) return undefined;
      try {
        const raw = fs.readFileSync(skillPath, 'utf8');
        const { content } = parseSkillMarkdown(raw);
        return {
          path: candidate.path,
          name: candidate.name,
          description: candidate.description,
          ...(candidate.whenToUse ? { whenToUse: candidate.whenToUse } : {}),
          invocation: candidate.invocation,
          source: candidate.source,
          provider: candidate.provider,
          resourceBase: candidate.resourceBase,
          content,
        };
      } catch {
        return undefined;
      }
    },
  };
}

/**
 * Register the dynamic per-bot skill provider onto `ctx.skills` when available.
 * @param {any} ctx
 * @param {(hint?: { forceForBotPreset?: boolean }) => any} getRuntime
 * @param {{ home?: string }} [options]
 * @returns {() => void}
 */
export function installBotSkillsProvider(ctx, getRuntime, options = {}) {
  const skills = ctx?.get?.('skills') ?? ctx?.skills ?? null;
  if (typeof skills?.registerProvider !== 'function') return () => {};
  const off = skills.registerProvider((/** @type {any} */ control) => createBotSkillsProvider(getRuntime, {
    ...options,
    control,
  }));
  return typeof off === 'function' ? off : () => {};
}
