const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { logicalRealpathSync } = require('./logical-realpath');
const { getDesktopDshHome, tryGetDesktopDshHome } = require('../shared/dsh-home');

/** @type {WeakMap<Function, (cwd: unknown, relativePath: unknown) => { base: string, target: string } | null>} */
const defaultResolveInsideWithBase = new WeakMap();

/**
 * Workspace authority: the trust roots for desktop capabilities that touch
 * the filesystem (git, PTY, file browse/read). Every renderer-supplied cwd
 * must resolve inside the configured boot workspace, an explicit extra root
 * (for example the Host-owned no-workspace scratch cwd), or a workspace the
 * running harness has persisted under `$DSH_HOME/storages/workspace.json`.
 * Those registered roots may be siblings of the boot folder (a user-opened
 * project). A plugin that writes a filesystem root (`C:\`, `/`) into that
 * file does not expand the allowlist to the whole volume.
 * @param {{
 *   workspace?: string,
 *   extraWorkspaces?: unknown,
 *   listRegisteredWorkspaces?: () => unknown,
 * }} options - boot workspace plus optional extra roots.
 */
function createWorkspaceAuthority({
  workspace = '',
  extraWorkspaces = [],
  listRegisteredWorkspaces,
} = {}) {
  function bootRoot() {
    return typeof workspace === 'string' && workspace.trim() !== ''
      ? path.resolve(workspace)
      : null;
  }

  /**
   * The configured boot filesystem root (null when none is configured).
   * Extra harness-registered roots are not this value; use
   * {@link authorizedRoots} for the live allowlist.
   */
  function authorizedRoot() {
    return bootRoot();
  }

  /** Live allowlist: boot workspace plus every extra / registered root. */
  function authorizedRoots() {
    return collectRoots([bootRoot(), ...listExtras()]);
  }

  function listExtras() {
    const extras = Array.isArray(extraWorkspaces) ? extraWorkspaces : [];
    const listed = typeof listRegisteredWorkspaces === 'function'
      ? safeListedWorkspaces(listRegisteredWorkspaces)
      : [];
    return [...extras, ...listed];
  }

  /**
   * Accept a renderer-supplied cwd only when its real path is an authorized
   * root or one of that root's real subdirectories. Rejects nonexistent
   * paths, files, `..`/absolute escapes, and symlinks that resolve outside
   * every root.
   * @param {unknown} candidate - the renderer-supplied cwd.
   * @returns {string | null} the canonical real authorized cwd, or null.
   */
  function resolveAuthorizedCwd(candidate) {
    if (typeof candidate !== 'string' || candidate.trim() === '' || /[\0\r\n]/.test(candidate)) {
      return null;
    }
    const resolved = path.resolve(candidate);
    // Resolve symlinks without switching Windows package-virtualized files
    // from their logical workspace path to a separate LocalCache path.
    let real;
    try {
      if (!fs.statSync(resolved).isDirectory()) return null;
      real = logicalRealpathSync(resolved);
    } catch {
      return null;
    }
    if (hasGitMetadataTarget(real)) return null;
    for (const root of authorizedRoots()) {
      if (!containedIn(root, real)) continue;
      // The `.git` rule is anchored to the trusted root, never to the caller's
      // chosen base. Without this, `writeFile(cwd, 'hooks/pre-commit')` with
      // cwd = <root>/.git produces a relative path that no longer contains the
      // segment, and the metadata directory becomes writable again.
      if (hasGitDirSegment(path.relative(root, real))) continue;
      return real;
    }
    return null;
  }

  /**
   * @param {unknown} cwd
   * @param {unknown} relativePath
   * @returns {{ base: string, target: string } | null}
   */
  function resolveInsidePair(cwd, relativePath) {
    const base = resolveAuthorizedCwd(cwd);
    if (base === null) return null;
    const rel = typeof relativePath === 'string' ? relativePath : '';
    if (/[\0\r\n]/.test(rel)) return null;
    const target = path.resolve(base, rel);
    const fromBase = path.relative(base, target);
    if (escapesBase(fromBase)) return null;
    if (hasUnsafeRelativeChars(fromBase)) return null;
    if (hasGitDirSegment(fromBase)) return null;
    let node = target;
    while (true) {
      const nodeReal = realPathOrNull(node);
      if (nodeReal !== null) {
        if (!containedIn(base, nodeReal)) return null;
        // Canonical form: catches `.git` reached through a link whose own name
        // is innocuous, and `.GIT` on case-insensitive filesystems.
        if (hasGitDirSegment(path.relative(base, nodeReal)) || hasGitMetadataTarget(nodeReal)) return null;
        return { base, target };
      }
      // realpath failed. Only a genuinely absent node may be folded into a
      // not-yet-existing path: an existing link whose destination cannot be
      // resolved is a dangling link, and a later write would follow it to a
      // destination this check never authorized.
      if (!isAbsentNode(node)) return null;
      const parent = path.dirname(node);
      if (parent === node) return null;
      node = parent;
    }
  }

  /**
   * Resolve a relative path inside an authorized cwd, refusing traversal and
   * symlink escapes: the deepest existing node on the target chain must stay
   * inside the base after realpath normalization. Symlinks that stay inside
   * the workspace (pnpm store links) keep working.
   *
   * Paths that spell or *land in* a `.git` directory are refused here so every
   * caller (files, git, editors, preview) shares one rule. The spelled form is
   * not enough: a link with an innocent name (`notes` -> `.git`) resolves into
   * the repository metadata, and a save there escalates to code execution
   * through hooks. See `hasGitDirSegment`.
   * @param {unknown} cwd - the renderer-supplied cwd (authorized first).
   * @param {unknown} relativePath - path relative to the cwd.
   * @returns {string | null} the canonical target, or null.
   */
  function resolveInside(cwd, relativePath) {
    const resolved = resolveInsidePair(cwd, relativePath);
    return resolved ? resolved.target : null;
  }

  defaultResolveInsideWithBase.set(resolveInside, resolveInsidePair);

  return { authorizedRoot, authorizedRoots, resolveAuthorizedCwd, resolveInside };
}

/**
 * Resolve both the authorized canonical base and lexical target in one
 * authorization pass for an unwrapped authority, falling back to
 * `auth.resolveInside` when a caller or test replaced `resolveInside`.
 * @param {{ resolveInside: (cwd: unknown, relativePath: unknown) => string | null }} auth
 * @param {unknown} cwd
 * @param {unknown} relativePath
 * @returns {{ base: string | null, target: string } | null}
 */
function resolveInsideWithBase(auth, cwd, relativePath) {
  const fast = defaultResolveInsideWithBase.get(auth.resolveInside);
  if (fast) return fast(cwd, relativePath);
  const target = auth.resolveInside(cwd, relativePath);
  return target === null ? null : { base: null, target };
}

function safeListedWorkspaces(listRegisteredWorkspaces) {
  try {
    const listed = listRegisteredWorkspaces();
    return Array.isArray(listed) ? listed : [];
  } catch {
    return [];
  }
}

function collectRoots(candidates) {
  const seen = new Set();
  const roots = [];
  for (const raw of candidates) {
    if (typeof raw !== 'string' || raw.trim() === '') continue;
    const resolved = path.resolve(raw);
    try {
      if (!fs.statSync(resolved).isDirectory()) continue;
    } catch {
      continue;
    }
    // Roots and checked cwds must live on the same path plane: a lexical root
    // (e.g. macOS /var/...) never contains the realpathSync'd candidate
    // (/private/var/...), so every accepted root is canonicalized here.
    let real;
    try {
      real = logicalRealpathSync(resolved);
    } catch {
      continue;
    }
    const key = identityKey(real);
    if (seen.has(key)) continue;
    seen.add(key);
    roots.push(real);
  }
  return roots;
}

function identityKey(resolved) {
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Canonical real path of a maybe-missing node, or null when it does not
 * exist (ENOENT and friends).
 * @param {string} target - the node to resolve.
 * @returns {string | null} the realpath, or null.
 */
function realPathOrNull(target) {
  try {
    return logicalRealpathSync(target);
  } catch {
    return null;
  }
}

/**
 * True when `node` genuinely does not exist. `realpath` also fails for a
 * dangling link (and for unreadable nodes), which must not be mistaken for an
 * absent path component.
 * @param {string} node
 * @returns {boolean}
 */
function isAbsentNode(node) {
  try {
    fs.lstatSync(node);
    return false;
  } catch (error) {
    return error.code === 'ENOENT' || error.code === 'ENOTDIR';
  }
}

function containedIn(root, candidate) {
  const fromRoot = path.relative(root, candidate);
  return !escapesBase(fromRoot);
}

/**
 * `path.relative()` reports a path outside the base either as absolute (other
 * drive/UNC) or as a string starting with `..`. A bare `startsWith('..')`
 * over-rejects real names: a child literally called `..notes` (or `..cache`
 * under a subdirectory) yields exactly that relative form. Only `..` itself and
 * a `..<separator>` prefix are actual traversal.
 */
function escapesBase(fromBase) {
  if (path.isAbsolute(fromBase)) return true;
  return fromBase === '..' || fromBase.startsWith(`..${path.sep}`);
}

/**
 * Reject control characters on all platforms and illegal NTFS filename
 * characters (notably `"`, which breaks out of cmd.exe quoted wrapper args)
 * inside workspace-relative paths on Windows.
 * @param {string} fromBase
 * @param {NodeJS.Platform} [platform]
 * @returns {boolean}
 */
function hasUnsafeRelativeChars(fromBase, platform = process.platform) {
  if (/[\0\r\n]/.test(fromBase)) return true;
  if (platform === 'win32' && /["<>|*?:]/.test(fromBase)) return true;
  return false;
}

/**
 * True when `candidate` is `root` itself or one of its descendants. Both are
 * resolved first, so this is a lexical containment test; callers that accept
 * untrusted input must realpath first (see {@link createWorkspaceAuthority}).
 *
 * Use this instead of `relative(root, candidate).startsWith('..')`, which
 * over-rejects real names such as `..notes`.
 * @param {string} root
 * @param {string} candidate
 * @returns {boolean}
 */
function isPathInside(root, candidate) {
  const fromRoot = path.relative(path.resolve(root), path.resolve(candidate));
  return !escapesBase(fromRoot);
}

/**
 * True when any segment of a relative path is `.git` (case-insensitive, both
 * separator styles). A `.git` directory holds hooks, config, and refs: writing
 * there runs attacker-chosen code on the next git invocation, so the desktop
 * surface never addresses it. Names that merely start with `.git` (`.gitignore`,
 * `.github`, `git.txt`) are ordinary files and stay reachable.
 * @param {string} relativePath
 * @returns {boolean}
 */
function hasGitDirSegment(relativePath) {
  return String(relativePath)
    .split(/[\\/]+/)
    .some((segment) => segment.toLowerCase() === '.git');
}

/** Native identity detects DOS short names such as GIT~1 without using the
 * physical LocalCache location for workspace containment. */
function hasGitMetadataTarget(target) {
  try {
    return hasGitDirSegment(fs.realpathSync.native(target));
  } catch {
    return true;
  }
}

function dshHome() {
  return getDesktopDshHome();
}

/**
 * Host-owned cwd used by sessions that are not attached to a Workspace.
 * @param {string} [homeDir] - harness home; defaults to the desktop DSH home.
 * @returns {string} the no-workspace scratch directory.
 */
function scratchWorkspacePath(homeDir = dshHome()) {
  return path.join(homeDir, 'no-workspace');
}

/**
 * Paths persisted by `dsh-workspace` under `$DSH_HOME/storages/workspace.json`.
 * Missing, unreadable, or malformed files yield an empty list rather than
 * disabling the boot workspace.
 * @param {string} [homeDir] - harness home; defaults to the desktop DSH home.
 * @returns {string[]} registered workspace paths.
 */
function readHarnessRegisteredWorkspacePaths(homeDir = dshHome()) {
  const file = path.join(homeDir, 'storages', 'workspace.json');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  let document;
  try {
    document = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof document !== 'object' || document === null) return [];
  const unit = document.unit;
  if (typeof unit !== 'object' || unit === null || unit.name !== 'workspace') {
    return [];
  }
  const tables = document.tables;
  if (typeof tables !== 'object' || tables === null) return [];
  const records = tables.workspaces;
  if (typeof records !== 'object' || records === null || Array.isArray(records)) {
    return [];
  }
  const paths = [];
  for (const record of Object.values(records)) {
    if (typeof record !== 'object' || record === null) continue;
    if (typeof record.path === 'string' && record.path.trim() !== '') {
      paths.push(record.path);
    }
  }
  return paths;
}

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/;

function createSafeHomeResolver(realHome) {
  return (...parts) => {
    let current = realHome;
    for (const part of parts) {
      current = path.join(current, part);
      try {
        if (fs.lstatSync(current).isSymbolicLink()
          || identityKey(fs.realpathSync.native(current)) !== identityKey(current)) return null;
      } catch { return null; }
    }
    return current;
  };
}

function collectV2ProjectExecutionPaths(safePath, projectId, pushUnique) {
  const projectFile = safePath('projects', projectId, 'project.json');
  if (!projectFile) return;
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
  } catch { return; }
  const tasks = Array.isArray(doc?.tasks) ? doc.tasks : [];
  for (const task of tasks) {
    const taskId = typeof task?.id === 'string' ? task.id : '';
    if (!SAFE_ID_RE.test(taskId)) continue;
    if (typeof task?.worktreePath !== 'string' || !task.worktreePath.trim()) continue;
    const cwd = safePath('project-worktrees', projectId, taskId);
    if (!cwd) continue;
    try {
      const declaredReal = fs.realpathSync.native(path.resolve(task.worktreePath));
      if (identityKey(declaredReal) === identityKey(cwd) && fs.statSync(cwd).isDirectory()) {
        pushUnique(cwd);
      }
    } catch { /* Missing or moved worktree grants no authority. */ }
  }
}

function isValidLegacyReceipt(record, projectId, workstreamId, cwd) {
  return record.projectId === projectId
    && record.workstreamId === workstreamId
    && record.ownership === 'project'
    && record.mode === 'worktree'
    && record.state === 'ready'
    && typeof record.receipt === 'string'
    && Boolean(record.receipt)
    && typeof record.canonicalPath === 'string'
    && identityKey(record.canonicalPath) === identityKey(cwd)
    && record.directoryIdentity === identityKey(cwd);
}

function collectLegacyProjectExecutionPaths(safePath, projectId, pushUnique) {
  const bindings = safePath('projects', projectId, 'internal', 'desktop-workspaces');
  if (!bindings) return;
  let files;
  try { files = fs.readdirSync(bindings); } catch { return; }
  for (const filename of files) {
    const workstreamId = filename.replace(/\.json$/, '');
    if (filename !== `${workstreamId}.json` || !SAFE_ID_RE.test(workstreamId)) continue;
    const file = safePath('projects', projectId, 'internal', 'desktop-workspaces', filename);
    const cwd = safePath('project-worktrees', projectId, workstreamId);
    if (!file || !cwd) continue;
    try {
      const record = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!isValidLegacyReceipt(record, projectId, workstreamId, cwd)) continue;
      if (!fs.statSync(cwd).isDirectory()) continue;
      pushUnique(cwd);
    } catch { /* An unavailable or invalid receipt grants no authority. */ }
  }
}

/**
 * App-created worktrees are execution directories, not user Workspace rows.
 * Only exact ready receipts beneath the desktop home add a root; neither the
 * Project store nor a receipt-supplied arbitrary path becomes authorized.
 */
function readProjectExecutionPaths(homeDir = dshHome()) {
  const paths = [];
  let realHome;
  try { realHome = fs.realpathSync.native(homeDir); } catch { return paths; }
  const safePath = createSafeHomeResolver(realHome);
  const projects = safePath('projects');
  if (!projects) return paths;
  let projectIds;
  try { projectIds = fs.readdirSync(projects); } catch { return paths; }
  const seen = new Set();
  const pushUnique = (candidate) => {
    const key = identityKey(candidate);
    if (!seen.has(key)) {
      seen.add(key);
      paths.push(candidate);
    }
  };
  for (const projectId of projectIds) {
    if (!SAFE_ID_RE.test(projectId)) continue;
    collectV2ProjectExecutionPaths(safePath, projectId, pushUnique);
    collectLegacyProjectExecutionPaths(safePath, projectId, pushUnique);
  }
  return paths;
}

function readV2ProjectPaths(homeDir) {
  const paths = [];
  let realHome;
  try { realHome = fs.realpathSync.native(homeDir); } catch { return paths; }
  const projectsDir = path.join(realHome, 'projects');
  try {
    if (fs.lstatSync(projectsDir).isSymbolicLink()
      || identityKey(fs.realpathSync.native(projectsDir)) !== identityKey(projectsDir)) return paths;
  } catch { return paths; }
  let projectIds;
  try { projectIds = fs.readdirSync(projectsDir); } catch { return paths; }
  for (const projectId of projectIds) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/.test(projectId)) continue;
    const projectDir = path.join(projectsDir, projectId);
    const projectFile = path.join(projectDir, 'project.json');
    try {
      if (fs.lstatSync(projectDir).isSymbolicLink()
        || identityKey(fs.realpathSync.native(projectDir)) !== identityKey(projectDir)) continue;
      if (fs.lstatSync(projectFile).isSymbolicLink()
        || identityKey(fs.realpathSync.native(projectFile)) !== identityKey(projectFile)) continue;
      const doc = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
      if (typeof doc?.workspace !== 'string' || !doc.workspace.trim()) continue;
      const real = fs.realpathSync.native(path.resolve(doc.workspace));
      if (fs.statSync(real).isDirectory()) paths.push(real);
    } catch { /* Missing or malformed v2 project record never disables other projects. */ }
  }
  return paths;
}

function verifiedProjectPaths(projects) {
  if (!Array.isArray(projects)) return [];
  return projects.flatMap(project => {
    if (!project || !['ready', 'archived'].includes(project.lifecycle) || typeof project.canonicalWorkingDirectory !== 'string') return [];
    try {
      const real = fs.realpathSync.native(project.canonicalWorkingDirectory);
      return identityKey(real) === project.directoryIdentity && identityKey(real) === identityKey(project.canonicalWorkingDirectory) ? [real] : [];
    } catch { return []; }
  });
}

function readPerRecordProjects(homeDir) {
  const dir = path.join(homeDir, 'storages', 'whale_project_local', 'projects');
  let names;
  try { names = fs.readdirSync(dir); } catch { return null; }
  const projects = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const doc = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      if (doc?.version === 1 && doc.record && typeof doc.record === 'object') projects.push(doc.record);
    } catch { /* One malformed record file never disables other registered projects. */ }
  }
  return projects;
}

/** Project selections are registered roots without creating ordinary Workspace rows. */
function readProjectRegisteredPaths(homeDir = dshHome()) {
  const roots = [...readV2ProjectPaths(homeDir)];
  const perRecord = readPerRecordProjects(homeDir);
  if (perRecord !== null) {
    roots.push(...verifiedProjectPaths(perRecord));
  } else {
    try {
      const file = path.join(homeDir, 'storages', 'whale_project_local.json');
      const document = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (document.unit?.name === 'whale_project_local') {
        roots.push(...verifiedProjectPaths(document.tables?.state?.catalog?.projects));
      }
    } catch { /* No legacy single-file project catalog. */ }
  }
  const seen = new Set();
  return roots.filter(root => {
    const key = identityKey(root);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * True when `dir` is a volume root (`C:\`, `/`). Registering that path would
 * authorize every file on the volume for Git/FS/PTY.
 * @param {string} dir
 * @returns {boolean}
 */
function isFilesystemRoot(dir) {
  const resolved = path.resolve(dir);
  return path.parse(resolved).root === resolved;
}

/** @type {{ key: string, realpath: typeof fs.realpathSync.native, anchors: string[], missingCandidates: string[] } | null} */
let highRiskAnchorCache = null;

/**
 * Sensitive anchors that a plugin-writable trust root must never equal or
 * contain: the user home (SSH keys, credentials), the per-user config trees
 * (`%APPDATA%`, `Application Support`, `~/.config`), and the desktop
 * userData/dsh-home (this app's own config, tokens, sessions).
 * @returns {string[]} canonical anchor paths that exist on this machine.
 */
function highRiskAnchorPaths() {
  const home = os.homedir();
  const desktopHome = tryGetDesktopDshHome();
  const key = [
    process.platform,
    home || '',
    process.env.APPDATA || '',
    process.env.LOCALAPPDATA || '',
    process.env.XDG_CONFIG_HOME || '',
    process.env.XDG_DATA_HOME || '',
    desktopHome || '',
  ].join('\0');
  if (
    highRiskAnchorCache
    && highRiskAnchorCache.key === key
    && highRiskAnchorCache.realpath === fs.realpathSync.native
    && !highRiskAnchorCache.missingCandidates.some((candidate) => fs.existsSync(candidate))
  ) {
    return highRiskAnchorCache.anchors.slice();
  }
  const candidates = [];
  if (home) {
    candidates.push(home);
    if (process.platform === 'darwin') {
      candidates.push(path.join(home, 'Library'), path.join(home, 'Library', 'Application Support'));
    }
    candidates.push(path.join(home, '.config'), path.join(home, '.ssh'));
  }
  for (const envKey of ['APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME']) {
    const value = process.env[envKey];
    if (typeof value === 'string' && value.trim() !== '') candidates.push(value);
  }
  if (desktopHome) {
    candidates.push(desktopHome, path.dirname(desktopHome));
  }
  const anchors = [];
  const missingCandidates = [];
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    try {
      anchors.push(fs.realpathSync.native(resolved));
    } catch {
      missingCandidates.push(resolved);
    }
  }
  highRiskAnchorCache = { key, realpath: fs.realpathSync.native, anchors, missingCandidates };
  return anchors.slice();
}

/**
 * True when trusting `real` as a workspace root would expose a high-risk
 * anchor: the root equals an anchor or is one of its ancestors (the anchor
 * lives inside the root). Ordinary project folders — including siblings of
 * the boot workspace under Documents or any dev directory — contain none of
 * the anchors and stay accepted.
 * @param {string} real - canonical registered root.
 * @param {string[]} [anchors] - injectable for tests.
 * @returns {boolean}
 */
function isHighRiskWorkspaceRoot(real, anchors = highRiskAnchorPaths()) {
  return anchors.some((anchor) => containedIn(real, anchor));
}

/**
 * Why `dir` cannot be a trusted workspace root, or '' when it can. The
 * reasons follow the same anchors as `isHighRiskWorkspaceRoot`, most
 * specific first, so a refusal can name what the folder would expose:
 * 'missing' (unresolvable), 'not-directory', 'root' (volume root), 'home'
 * (the user home or an ancestor), 'system-data' (another per-user config
 * tree or an ancestor) and 'app-data' (this app's userData/dsh-home or an
 * ancestor).
 * @param {string} dir
 * @returns {'' | 'missing' | 'not-directory' | 'root' | 'home' | 'system-data' | 'app-data'}
 */
function workspaceRootRefusal(dir) {
  let real;
  try {
    real = fs.realpathSync.native(path.resolve(dir));
    if (!fs.statSync(real).isDirectory()) return 'not-directory';
  } catch {
    return 'missing';
  }
  if (isFilesystemRoot(real)) return 'root';
  const canonical = (candidate) => {
    try { return fs.realpathSync.native(path.resolve(candidate)); } catch { return ''; }
  };
  const home = os.homedir() ? canonical(os.homedir()) : '';
  if (home && containedIn(real, home)) return 'home';
  const desktopHome = tryGetDesktopDshHome();
  const appData = desktopHome ? [desktopHome, path.dirname(desktopHome)].map(canonical).filter(Boolean) : [];
  const systemData = highRiskAnchorPaths().filter((anchor) => anchor !== home && !appData.includes(anchor));
  if (systemData.some((anchor) => containedIn(real, anchor))) return 'system-data';
  if (appData.some((anchor) => containedIn(real, anchor))) return 'app-data';
  return '';
}

/**
 * Harness `workspace.json` is plugin-writable. Keep user-opened project
 * folders (including siblings of the boot workspace); drop volume roots and
 * high-risk ancestors (user home, `%APPDATA%` / Application Support,
 * userData / desktop dsh-home).
 * @param {unknown[]} listed
 * @returns {string[]}
 */
function filterRegisteredWorkspaceRoots(listed) {
  const rows = Array.isArray(listed) ? listed : [];
  const anchors = highRiskAnchorPaths();
  return rows.filter((raw) => {
    if (typeof raw !== 'string' || raw.trim() === '') return false;
    try {
      const real = fs.realpathSync.native(path.resolve(raw));
      return !isFilesystemRoot(real) && !isHighRiskWorkspaceRoot(real, anchors);
    } catch {
      return false;
    }
  });
}

let authorityEpoch = 0;

/**
 * Invalidate cached production workspace authorities after workspace changes
 * or registration updates so main-process modules reload from live config.
 */
function invalidateWorkspaceAuthorities() {
  authorityEpoch += 1;
  highRiskAnchorCache = null;
}

function readConfigRevision() {
  try {
    const config = require('./config');
    return typeof config.configRevision === 'function' ? config.configRevision() : undefined;
  } catch {
    return undefined;
  }
}

/** @param {{ allowScratchCwd?: boolean }} [options] */
function buildProductionWorkspaceAuthority(options = {}) {
  const { loadConfig } = require('./config');
  return createWorkspaceAuthority({
    workspace: loadConfig().workspace,
    extraWorkspaces: options.allowScratchCwd ? [scratchWorkspacePath()] : [],
    listRegisteredWorkspaces: () => [
      ...filterRegisteredWorkspaceRoots(readHarnessRegisteredWorkspacePaths()),
      ...filterRegisteredWorkspaceRoots(readProjectRegisteredPaths()),
      ...readProjectExecutionPaths(),
    ],
  });
}

/**
 * Lazy production authority bound to the configured boot workspace plus the
 * harness-registered workspace paths. PTY callers may also opt into the
 * Host-owned no-workspace scratch directory; filesystem and Git callers keep
 * the stricter default. Outside Electron (node:test) without an injected
 * authority this yields a null root, which disables the capability rather
 * than crashing the test process.
 * @param {{ allowScratchCwd?: boolean }} [options]
 */
function loadWorkspaceAuthority(options = {}) {
  try {
    return buildProductionWorkspaceAuthority(options);
  } catch {
    return createWorkspaceAuthority({ workspace: '' });
  }
}

/**
 * Cached production authority wrapper that respects test overrides (`set`)
 * and invalidates automatically on config revisions or explicit workspace
 * refreshes without permanently caching a transient `loadConfig()` error.
 * @param {{ allowScratchCwd?: boolean }} [options]
 */
function createCachedWorkspaceAuthority(options = {}) {
  /** @type {ReturnType<typeof createWorkspaceAuthority> | null} */
  let override = null;
  /** @type {{ epoch: number, revision: number | undefined, authority: ReturnType<typeof createWorkspaceAuthority> } | null} */
  let cached = null;

  return {
    set(/** @type {ReturnType<typeof createWorkspaceAuthority> | null} */ authority) {
      override = authority;
      if (authority === null) cached = null;
    },
    get() {
      if (override !== null) return override;
      const revision = readConfigRevision();
      if (cached && cached.epoch === authorityEpoch && cached.revision === revision) {
        return cached.authority;
      }
      try {
        const authority = buildProductionWorkspaceAuthority(options);
        cached = { epoch: authorityEpoch, revision, authority };
        return authority;
      } catch {
        // Never poison the cache with an empty workspace on transient load errors.
        return createWorkspaceAuthority({ workspace: '' });
      }
    },
  };
}

module.exports = {
  createWorkspaceAuthority,
  createCachedWorkspaceAuthority,
  invalidateWorkspaceAuthorities,
  loadWorkspaceAuthority,
  readHarnessRegisteredWorkspacePaths,
  readProjectExecutionPaths,
  readProjectRegisteredPaths,
  filterRegisteredWorkspaceRoots,
  isHighRiskWorkspaceRoot,
  workspaceRootRefusal,
  highRiskAnchorPaths,
  scratchWorkspacePath,
  hasGitDirSegment,
  hasGitMetadataTarget,
  isPathInside,
  resolveInsideWithBase,
};
