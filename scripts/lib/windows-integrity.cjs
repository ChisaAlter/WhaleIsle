'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { getKoffiPort, toWin32LongPath } = require('./windows-integrity-win32.cjs');

const INHERIT_CONTAINER_OBJECT = 0x03;
const INHERITED_ACE_FLAG = 0x10;
const CAPABILITY_SID_PREFIX_RE = /^S-1-4-/i;

const RID_UNTRUSTED = 0x0000;
const RID_LOW = 0x1000;
const RID_MEDIUM = 0x2000;
const RID_HIGH = 0x3000;
const RID_SYSTEM = 0x4000;

/** @type {Readonly<Record<number, string>>} */
const RID_LABELS = Object.freeze({
  [RID_UNTRUSTED]: 'Untrusted',
  [RID_LOW]: 'Low',
  [RID_MEDIUM]: 'Medium',
  [RID_HIGH]: 'High',
  [RID_SYSTEM]: 'System',
});

/** @type {Readonly<Record<number, { name: string, hint: string }>>} */
const NTSTATUS_DIAGNOSTICS = Object.freeze({
  0xC0000142: {
    name: 'STATUS_DLL_INIT_FAILED',
    hint: 'Windows STATUS_DLL_INIT_FAILED (0xC0000142): 子进程可能从 Low Mandatory Level 目录继承了低完整性标签或原生 DLL 初始化失败',
  },
  0x80000003: {
    name: 'STATUS_BREAKPOINT',
    hint: 'Windows STATUS_BREAKPOINT (0x80000003): 可执行文件或宿主处于 Low Mandatory Level，动态加载 USER32/Electron 初始化中止',
  },
});

/** @typedef {import('./windows-integrity-win32.cjs').MandatoryLabelInfo} MandatoryLabelInfo */
/** @typedef {import('./windows-integrity-win32.cjs').Win32IntegrityPort} Win32IntegrityPort */

/**
 * @param {number | null | undefined} rid
 * @returns {string}
 */
function formatRidLabel(rid) {
  if (rid === null || rid === undefined) return 'Medium';
  return RID_LABELS[rid] || `RID(0x${rid.toString(16).toUpperCase()})`;
}

/**
 * @param {{ platform?: string, port?: Win32IntegrityPort }} [options]
 * @returns {{ platform: string, port: Win32IntegrityPort } | null}
 */
function resolveWin32Context(options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== 'win32') return null;
  return { platform, port: options.port || getKoffiPort() };
}

/**
 * @param {string} raw
 * @returns {string}
 */
function cleanYamlScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.indexOf('"', 1) > 0) {
    return trimmed.slice(1, trimmed.indexOf('"', 1));
  }
  if (trimmed.startsWith("'") && trimmed.indexOf("'", 1) > 0) {
    return trimmed.slice(1, trimmed.indexOf("'", 1));
  }
  const commentIndex = trimmed.search(/\s+#/);
  return (commentIndex >= 0 ? trimmed.slice(0, commentIndex) : trimmed).trim();
}

/**
 * @param {string} text
 * @returns {string | null}
 */
function parseYamlOutputDir(text) {
  let inDirectories = false;
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    if (!rawLine.trim() || /^\s*#/.test(rawLine)) continue;
    if (/^directories:\s*(?:#.*)?$/.test(rawLine)) {
      inDirectories = true;
      continue;
    }
    if (!inDirectories) continue;
    if (!/^\s/.test(rawLine)) {
      inDirectories = false;
      continue;
    }
    const match = /^\s+output:\s*(.+)$/.exec(rawLine);
    if (match) {
      const value = cleanYamlScalar(match[1]);
      return value || null;
    }
  }
  return null;
}

/**
 * @param {string[]} argv
 * @returns {{ cliOutput: string | null, configPath: string | null }}
 */
function parseBuilderArgs(argv) {
  /** @type {string | null} */
  let cliOutput = null;
  /** @type {string | null} */
  let configPath = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '');
    if (arg === '-c.directories.output' || arg === '--config.directories.output') {
      if (i + 1 < argv.length) {
        cliOutput = String(argv[i + 1]);
        i += 1;
      }
    } else if (arg.startsWith('-c.directories.output=')) {
      cliOutput = arg.slice('-c.directories.output='.length);
    } else if (arg.startsWith('--config.directories.output=')) {
      cliOutput = arg.slice('--config.directories.output='.length);
    } else if (arg === '-c' || arg === '--config') {
      if (i + 1 < argv.length) {
        configPath = String(argv[i + 1]);
        i += 1;
      }
    } else if (arg.startsWith('-c=')) {
      configPath = arg.slice('-c='.length);
    } else if (arg.startsWith('--config=')) {
      configPath = arg.slice('--config='.length);
    }
  }
  return { cliOutput, configPath };
}

/**
 * Resolve electron-builder output directory from CLI flags, builder config, or package.json.
 * @param {string[]} [argv]
 * @param {string} [projectDir]
 * @returns {string}
 */
function resolveBuilderOutputDir(argv = [], projectDir = process.cwd()) {
  const { cliOutput, configPath } = parseBuilderArgs(argv || []);
  if (cliOutput) return path.resolve(projectDir, cliOutput);
  if (configPath) {
    const resolvedConfig = path.resolve(projectDir, configPath);
    if (fs.existsSync(resolvedConfig)) {
      const raw = fs.readFileSync(resolvedConfig, 'utf8');
      const fromConfig = resolvedConfig.toLowerCase().endsWith('.json')
        ? JSON.parse(raw)?.directories?.output
        : parseYamlOutputDir(raw);
      if (typeof fromConfig === 'string' && fromConfig.trim()) {
        return path.resolve(projectDir, fromConfig.trim());
      }
    }
  }
  const pkgPath = path.join(projectDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const fromPkg = pkg?.build?.directories?.output;
    if (typeof fromPkg === 'string' && fromPkg.trim()) {
      return path.resolve(projectDir, fromPkg.trim());
    }
  }
  return path.resolve(projectDir, 'dist');
}

/**
 * @param {string} fsPath
 * @returns {fs.Stats | null}
 */
function tryLstatNoFollow(fsPath) {
  try {
    return fs.lstatSync(toWin32LongPath(fsPath));
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error)?.code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * @param {string} targetPath
 * @returns {{ inspectedPath: string, exists: boolean }}
 */
function findNearestExistingPath(targetPath) {
  const resolved = path.resolve(targetPath);
  let current = resolved;
  while (tryLstatNoFollow(current) === null) {
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return { inspectedPath: current, exists: current === resolved && tryLstatNoFollow(resolved) !== null };
}

/**
 * Return the first symlink/junction encountered walking from `fsPath` up to (excluding) `stopRoot`,
 * or null if all existing segments up to `stopRoot` are real directories/files.
 * @param {string} fsPath
 * @param {string} [stopRoot]
 * @returns {string | null}
 */
function findSymlinkInChain(fsPath, stopRoot) {
  let current = path.resolve(fsPath);
  const stopNormalized = stopRoot ? path.resolve(stopRoot).toLowerCase() : null;
  while (true) {
    const lstat = tryLstatNoFollow(current);
    if (lstat && lstat.isSymbolicLink()) return current;
    if (!stopNormalized || current.toLowerCase() === stopNormalized) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

/**
 * @param {string} fsPath
 * @returns {string}
 */
function canonicalPathWithSuffix(fsPath) {
  const resolved = path.resolve(fsPath);
  const { inspectedPath } = findNearestExistingPath(resolved);
  const baseStat = tryLstatNoFollow(inspectedPath);
  if (!baseStat) return resolved;
  const realBase = fs.realpathSync.native(toWin32LongPath(inspectedPath));
  const suffix = path.relative(inspectedPath, resolved);
  return suffix ? path.resolve(realBase, suffix) : realBase;
}

/**
 * @param {string} candidate
 * @param {string} root
 * @returns {boolean}
 */
function isStrictChildPath(candidate, root) {
  const rel = path.relative(root, candidate);
  return Boolean(rel) && rel !== '.' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * @param {string} targetPath
 * @param {{ boundaryRoot?: string, forbiddenRoots?: string[] }} [options]
 */
function assertPromotionBoundary(targetPath, options = {}) {
  const resolved = path.resolve(targetPath);
  if (path.dirname(resolved) === resolved) {
    throw new Error(`Refusing to alter mandatory label on filesystem root boundary: ${resolved}`);
  }
  const directSymlink = findSymlinkInChain(resolved);
  if (directSymlink) {
    throw new Error(`Refusing symlink or junction target during assertPromotionBoundary: ${directSymlink}`);
  }
  if (options.boundaryRoot) {
    const boundary = path.resolve(options.boundaryRoot);
    const linkInsideBoundary = findSymlinkInChain(resolved, boundary);
    if (linkInsideBoundary) {
      throw new Error(`Refusing symlink or junction in path chain during assertPromotionBoundary: ${linkInsideBoundary}`);
    }
  }
  for (const forbidden of options.forbiddenRoots || []) {
    const resolvedForbidden = path.resolve(forbidden);
    if (isStrictChildPath(resolved, resolvedForbidden)) {
      const linkInsideForbidden = findSymlinkInChain(resolved, resolvedForbidden);
      if (linkInsideForbidden) {
        throw new Error(`Refusing symlink or junction in path chain during assertPromotionBoundary: ${linkInsideForbidden}`);
      }
    }
  }
  const canonical = canonicalPathWithSuffix(resolved);
  for (const forbidden of options.forbiddenRoots || []) {
    const resolvedForbidden = path.resolve(forbidden).toLowerCase();
    const canonicalForbidden = canonicalPathWithSuffix(forbidden).toLowerCase();
    if (resolved.toLowerCase() === resolvedForbidden || canonical.toLowerCase() === canonicalForbidden) {
      throw new Error(`Refusing to alter mandatory label on forbidden boundary: ${resolved}`);
    }
  }
  if (tryLstatNoFollow(path.join(resolved, '.git')) || tryLstatNoFollow(path.join(canonical, '.git'))) {
    throw new Error(`Refusing to alter mandatory label on git workspace boundary: ${resolved}`);
  }
  if (options.boundaryRoot) {
    const boundary = path.resolve(options.boundaryRoot);
    const canonicalBoundary = canonicalPathWithSuffix(boundary);
    if (!isStrictChildPath(resolved, boundary) || !isStrictChildPath(canonical, canonicalBoundary)) {
      throw new Error(`Target path ${resolved} must stay strictly inside boundaryRoot ${boundary}`);
    }
  }
}

/**
 * @param {string} fsPath
 * @param {string} operation
 * @returns {fs.Stats}
 */
function assertNotSymlink(fsPath, operation) {
  const lstat = tryLstatNoFollow(fsPath);
  if (!lstat) throw new Error(`Path does not exist during ${operation}: ${fsPath}`);
  if (lstat.isSymbolicLink()) {
    throw new Error(`Refusing symlink or junction target during ${operation}: ${fsPath}`);
  }
  return lstat;
}

/**
 * Inspect Windows Mandatory Integrity Label of a path (or nearest existing ancestor).
 * Returns null off Windows.
 * @param {string} targetPath
 * @param {{ platform?: string, port?: Win32IntegrityPort }} [options]
 */
function inspectIntegrity(targetPath, options = {}) {
  const ctx = resolveWin32Context(options);
  if (!ctx) return null;
  const resolved = path.resolve(targetPath);
  const { inspectedPath, exists } = findNearestExistingPath(resolved);
  const processRid = ctx.port.getProcessIntegrityRid();
  const labelInfo = tryLstatNoFollow(inspectedPath)
    ? ctx.port.getMandatoryLabel(inspectedPath)
    : { rid: null, aceFlags: 0 };
  const rid = labelInfo?.rid ?? null;
  const aceFlags = labelInfo?.aceFlags ?? 0;
  const effectiveRid = rid ?? RID_MEDIUM;
  const inherited = !exists || (aceFlags & INHERITED_ACE_FLAG) !== 0;
  return {
    path: resolved,
    inspectedPath,
    exists,
    rid,
    effectiveRid,
    label: formatRidLabel(effectiveRid),
    aceFlags,
    inherited,
    explicit: rid !== null && !inherited,
    processRid,
    processLabel: formatRidLabel(processRid),
  };
}

/**
 * @param {Win32IntegrityPort} port
 * @param {number} processRid
 * @param {string} targetPath
 */
function assertCallerCanPromote(port, processRid, targetPath) {
  if (processRid < RID_MEDIUM) {
    throw new Error(
      `当前进程处于 ${formatRidLabel(processRid)} (0x${processRid.toString(16).toUpperCase()}) 完整性级别，无法将 ${targetPath} 提升至 Medium 边界；请在 Medium/High 宿主进程中执行或先撤销工作区沙箱限制。`,
    );
  }
  void port;
}

/**
 * @param {MandatoryLabelInfo | null} labelInfo
 * @returns {boolean}
 */
function dirNeedsMediumFence(labelInfo) {
  if (!labelInfo || labelInfo.rid === null) return false;
  if (labelInfo.rid < RID_MEDIUM) return true;
  return labelInfo.rid === RID_MEDIUM
    && (labelInfo.aceFlags & INHERIT_CONTAINER_OBJECT) !== INHERIT_CONTAINER_OBJECT;
}

/**
 * @param {Win32IntegrityPort} port
 * @param {string} dirPath
 * @param {number} processRid
 */
function repairTreeToMedium(port, dirPath, processRid) {
  const longDir = toWin32LongPath(dirPath);
  const entries = fs.readdirSync(longDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const childPath = path.join(dirPath, entry.name);
    const lstat = fs.lstatSync(toWin32LongPath(childPath));
    if (lstat.isSymbolicLink()) continue;
    const labelInfo = port.getMandatoryLabel(childPath);
    if (lstat.isDirectory()) {
      if (dirNeedsMediumFence(labelInfo)) {
        assertCallerCanPromote(port, processRid, childPath);
        port.setMandatoryLabel(childPath, RID_MEDIUM, { inherit: true });
      }
      repairTreeToMedium(port, childPath, processRid);
    } else if (labelInfo && labelInfo.rid !== null && labelInfo.rid < RID_MEDIUM) {
      assertCallerCanPromote(port, processRid, childPath);
      port.setMandatoryLabel(childPath, RID_MEDIUM, { inherit: false });
    }
  }
}

/**
 * Create (if needed) and establish a Medium Mandatory Level (OI)(CI)(NW) boundary on `dirPath`,
 * repairing any Low-IL non-symlink descendants inside it. Returns null off Windows.
 * @param {string} dirPath
 * @param {{ platform?: string, boundaryRoot?: string, forbiddenRoots?: string[], port?: Win32IntegrityPort }} [options]
 */
function ensureMediumIntegrityDir(dirPath, options = {}) {
  const ctx = resolveWin32Context(options);
  if (!ctx) return null;
  const resolved = path.resolve(dirPath);
  assertPromotionBoundary(resolved, options);

  const existing = tryLstatNoFollow(resolved);
  if (existing) {
    const lstat = assertNotSymlink(resolved, 'ensureMediumIntegrityDir');
    if (!lstat.isDirectory()) {
      throw new Error(`Expected directory path for Medium integrity fence: ${resolved}`);
    }
  } else {
    fs.mkdirSync(toWin32LongPath(resolved), { recursive: true });
  }

  const processRid = ctx.port.getProcessIntegrityRid();
  const rootLabel = ctx.port.getMandatoryLabel(resolved);
  if (dirNeedsMediumFence(rootLabel)) {
    assertCallerCanPromote(ctx.port, processRid, resolved);
    ctx.port.setMandatoryLabel(resolved, RID_MEDIUM, { inherit: true });
  }
  repairTreeToMedium(ctx.port, resolved, processRid);
  return inspectIntegrity(resolved, options);
}

/**
 * Ensure an executable/native binary has at least Medium integrity level before launch or test.
 * Defaults to single-file promotion (`scope: 'file'`) so parent directories like `build/` are never promoted.
 * @param {string} filePath
 * @param {{ platform?: string, boundaryRoot?: string, forbiddenRoots?: string[], scope?: 'file' | 'dir', port?: Win32IntegrityPort }} [options]
 */
function ensureExecutableIntegrity(filePath, options = {}) {
  const ctx = resolveWin32Context(options);
  if (!ctx) return null;
  const resolved = path.resolve(filePath);
  assertPromotionBoundary(resolved, options);
  const targetStat = tryLstatNoFollow(resolved);
  if (!targetStat) {
    throw new Error(`Executable not found for Windows integrity check: ${resolved}`);
  }
  const lstat = assertNotSymlink(resolved, 'ensureExecutableIntegrity');
  if (!lstat.isFile()) {
    throw new Error(`Expected file path for ensureExecutableIntegrity: ${resolved}`);
  }
  if (options.scope === 'dir') {
    ensureMediumIntegrityDir(path.dirname(resolved), options);
    return inspectIntegrity(resolved, options);
  }
  const info = ctx.port.getMandatoryLabel(resolved);
  const currentRid = info?.rid ?? null;
  if (currentRid !== null && currentRid < RID_MEDIUM) {
    const processRid = ctx.port.getProcessIntegrityRid();
    assertCallerCanPromote(ctx.port, processRid, resolved);
    ctx.port.setMandatoryLabel(resolved, RID_MEDIUM, { inherit: false });
  }
  return inspectIntegrity(resolved, options);
}

/**
 * Read-only verifier for packaged or generated binaries. Throws if missing or carrying Low/Untrusted IL.
 * Never mutates ACLs. Returns null off Windows.
 * @param {string} filePath
 * @param {{ platform?: string, port?: Win32IntegrityPort }} [options]
 */
function assertExecutableIntegrity(filePath, options = {}) {
  const ctx = resolveWin32Context(options);
  if (!ctx) return null;
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(toWin32LongPath(resolved))) {
    throw new Error(`Windows 产物校验失败: 未找到可执行文件 ${resolved}`);
  }
  const info = inspectIntegrity(resolved, options);
  if (info && info.effectiveRid < RID_MEDIUM) {
    throw new Error(
      `Windows 产物完整性标签校验失败: ${resolved} 仍处于 ${info.label} Mandatory Level (0x${info.effectiveRid.toString(16).toUpperCase()})，运行时会触发 0xC0000142 (STATUS_DLL_INIT_FAILED) 或 0x80000003 (STATUS_BREAKPOINT)。`,
    );
  }
  return info;
}

/**
 * @param {{ label?: string, binary?: string, cwd?: string }} [context]
 * @returns {string}
 */
function formatProcessHeader(context = {}) {
  const parts = [context.label || 'Windows 进程执行失败'];
  if (context.binary) parts.push(`binary=${context.binary}`);
  if (context.cwd) parts.push(`cwd=${context.cwd}`);
  return parts.join(': ');
}

/**
 * @param {string[]} lines
 * @param {string} name
 * @param {string | Buffer | null | undefined} raw
 */
function appendTrimmedStream(lines, name, raw) {
  const text = raw ? String(raw).trim().slice(0, 2000) : '';
  if (text) lines.push(`${name}:\n${text}`);
}

/**
 * Format child process launch/runtime failure with decoded Windows NTSTATUS diagnostics.
 * @param {{ status?: number | null, signal?: string | null, stderr?: string | Buffer | null, stdout?: string | Buffer | null, error?: Error | null }} result
 * @param {{ label: string, binary?: string, cwd?: string, platform?: string }} context
 * @returns {string}
 */
function formatWindowsProcessFailure(result, context) {
  const platform = context?.platform || process.platform;
  const status = typeof result?.status === 'number' ? result.status : null;
  const uint32 = status === null ? null : status >>> 0;
  const hex = uint32 === null ? null : `0x${uint32.toString(16).toUpperCase().padStart(8, '0')}`;
  const lines = [
    formatProcessHeader(context),
    status === null ? 'status=null' : `status=${status} (${hex})`,
  ];
  if (result?.signal) lines.push(`signal=${result.signal}`);
  if (result?.error?.message) lines.push(`error=${result.error.message}`);
  const diagnostic = platform === 'win32' && uint32 !== null ? NTSTATUS_DIAGNOSTICS[uint32] : null;
  if (diagnostic) lines.push(`诊断: ${diagnostic.hint}`);
  appendTrimmedStream(lines, 'stderr', result?.stderr);
  appendTrimmedStream(lines, 'stdout', result?.stdout);
  return lines.join('\n');
}

/**
 * List deduplicated Windows AppContainer capability write SIDs (`S-1-4-*` with mask 0x110156) on `targetPath`.
 * Returns [] off Windows.
 * @param {string} targetPath
 * @param {{ platform?: string, port?: Win32IntegrityPort }} [options]
 * @returns {string[]}
 */
function listCapabilityGrantSids(targetPath, options = {}) {
  const ctx = resolveWin32Context(options);
  if (!ctx) return [];
  const raw = ctx.port.listCapabilityGrantSids(path.resolve(targetPath));
  return [...new Set((raw || []).filter((sid) => CAPABILITY_SID_PREFIX_RE.test(sid)))];
}

/**
 * Establish Medium Mandatory Level fences on local Electron and node-pty conpty runtime trees
 * when they live physically inside `repoRoot` (never traversing external worktree junctions).
 * @param {string} repoRoot
 * @param {{ platform?: string, port?: Win32IntegrityPort }} [options]
 */
function ensureSourceRuntimeIntegrity(repoRoot, options = {}) {
  const ctx = resolveWin32Context(options);
  if (!ctx) return [];
  const resolvedRepo = path.resolve(repoRoot);
  const candidates = [
    path.join(resolvedRepo, 'node_modules', 'electron', 'dist'),
    path.join(resolvedRepo, 'node_modules', 'node-pty', 'prebuilds', `win32-${process.arch}`, 'conpty'),
  ];
  const promoted = [];
  for (const dir of candidates) {
    if (tryLstatNoFollow(dir) === null) continue;
    if (findSymlinkInChain(dir, resolvedRepo)) {
      // Skip shared external node_modules junctions (e.g. git worktrees) instead of mutating shared caches.
      continue;
    }
    const info = ensureMediumIntegrityDir(dir, { ...options, boundaryRoot: resolvedRepo });
    if (info) promoted.push(info);
  }
  return promoted;
}

module.exports = {
  resolveBuilderOutputDir,
  inspectIntegrity,
  ensureMediumIntegrityDir,
  ensureSourceRuntimeIntegrity,
  ensureExecutableIntegrity,
  assertExecutableIntegrity,
  formatWindowsProcessFailure,
  listCapabilityGrantSids,
};
