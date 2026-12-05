#!/usr/bin/env node
// Zero-dependency structural gate keeping WhaleIsle's anti-regression system intact
// (runs in CI before `npm ci`; `.cursor/rules` YAML and renderer `knip.json` guards
// live in `scripts/check-project-guards.mjs`):
// 1. Every custom ESLint rule in scripts/eslint-rules/index.mjs has a unit test.
// 2. Retired .i18n.yaml files and internal docs/**/*.en.md duplicates stay out.
// 3. Every active docs/features/*.md card is indexed in docs/features/README.md.
// 4. Every harness-desktop-forks marker carries at least one assertion token.
// 5. Design-language & motion CSS/HTML invariants stay enforced in code.
// 6. Retired HTTP RemoteGateway stack and legacy relay URL stay removed.
// 7. Root AGENTS.md stays concise (<= 2048 B) and CLAUDE.md/GEMINI.md remain @AGENTS.md shims.
import { join } from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { repoRoot, runGate, fail, walk, rel, isMain, read } from './lib/gate.mjs';
import { resolveMarkdownTarget, splitMarkdownLink } from './verify-md-links.mjs';

const localRequire = createRequire(import.meta.url);
const MAX_AGENTS_MD_BYTES = 2048;
const LINK_RE = /!?\[[^\]]*\]\(([^)\s]+)\)/g;
const RETAINED_VENDOR_FEATURE_POINTERS = new Set([
  'dshbot.md',
  'harness-upstream-sync.md',
  'marketplace-settings.md',
  'mobile-remote.md',
  'openui.md',
  'remote-workspace.md',
  'session-cost-display.md',
  'task-protection.md',
  'transparent-theme.md',
  'update-center.md',
  'usage-stats.md',
]);
const DESIGN_SCAN_DIRS = ['src/renderer', 'src/shared', 'src/whale-ui', 'mobile/web', 'prototypes/boot-page'];
const BOOT_VAR_ALLOWED = new Set([
  'src/renderer/boot.css',
  'src/renderer/boot-tokens.css',
  'src/renderer/boot.html',
  'prototypes/boot-page/boot-prototype.css',
  'prototypes/boot-page/boot-prototype.html',
]);
const SCROLLBAR_ALLOWED = new Set(['src/shared/dsh-webui-tokens.css']);
const RETIRED_HTTP_REMOTE_FILES = [
  'src/main/remote.js',
  'src/main/remote.test.js',
  'src/shared/offer.js',
  'src/shared/relay-frames.js',
  'mobile/web/host/login.js',
  'mobile/web/host/offer.js',
  'mobile/web/host/handshake.js',
  'mobile/web/host/events.js',
];

/** @param {string} text */
function stripFencesAndCode(text) {
  return text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/`[^`\n]*`/g, ' ');
}

/**
 * @param {string} root
 * @param {string[]} violations
 */
function checkEslintRulesTested(root, violations) {
  const indexFile = join(root, 'scripts/eslint-rules/index.mjs');
  if (!existsSync(indexFile)) return;
  const source = read(indexFile);
  const block = /rules:\s*\{([\s\S]*?)\}\s*,?\s*\}/.exec(source);
  if (!block) {
    fail(violations, 'scripts/eslint-rules/index.mjs', 'cannot locate exported rules object');
    return;
  }
  const rulesDir = join(root, 'scripts/eslint-rules');
  let corpus = '';
  for (const p of walk(rulesDir)) {
    if (p.endsWith('.test.mjs')) corpus += '\n' + read(p);
  }
  for (const rawLine of block[1].split('\n')) {
    const line = rawLine.replace(/\/\/.*$/, '').trim().replace(/,$/, '');
    if (!line) continue;
    const kv = /^['"]?([a-z0-9-]+)['"]?\s*:\s*([A-Za-z0-9_$]+)$/.exec(line);
    const shorthand = /^([A-Za-z0-9_$]+)$/.exec(line);
    const key = kv ? kv[1] : (shorthand ? shorthand[1] : null);
    const ident = kv ? kv[2] : (shorthand ? shorthand[1] : null);
    if (!key || !ident) continue;
    const covered = corpus.includes(`whaleisle/${key}`)
      || corpus.includes(`'${key}'`)
      || corpus.includes(`"${key}"`)
      || new RegExp(`\\b${ident}\\b`).test(corpus);
    if (!covered) {
      fail(violations, 'scripts/eslint-rules/index.mjs', `custom ESLint rule "${key}" has no test in scripts/eslint-rules/*.test.mjs`);
    }
  }
}

/**
 * @param {string} root
 * @param {string[]} violations
 */
function checkRetiredDocBloat(root, violations) {
  for (const name of readdirSync(root).sort()) {
    if (name.endsWith('.i18n.yaml')) {
      fail(violations, name, 'retired .i18n.yaml metadata must be removed');
    }
  }
  for (const p of walk(join(root, '.github'))) {
    if (p.endsWith('.i18n.yaml')) {
      fail(violations, rel(root, p), 'retired .i18n.yaml metadata must be removed');
    }
  }
  for (const p of walk(join(root, 'docs'))) {
    const r = rel(root, p);
    if (r.endsWith('.i18n.yaml')) {
      fail(violations, r, 'retired .i18n.yaml metadata must be removed');
    } else if (r.endsWith('.en.md')) {
      fail(violations, r, 'internal docs/**/*.en.md duplicate must be removed; keep English only on external docs');
    }
  }
}

/**
 * @param {string} root
 * @param {string[]} violations
 */
function checkFeatureIndex(root, violations) {
  const featuresDir = join(root, 'docs/features');
  if (!existsSync(featuresDir)) return;
  const cards = readdirSync(featuresDir)
    .sort()
    .filter((name) => name.endsWith('.md') && !name.endsWith('.en.md') && name !== 'README.md' && name !== '_template.md');
  const indexFile = join(featuresDir, 'README.md');
  if (!existsSync(indexFile)) {
    for (const name of cards) {
      if (!RETAINED_VENDOR_FEATURE_POINTERS.has(name)) {
        fail(violations, `docs/features/${name}`, 'active feature card requires docs/features/README.md index');
      }
    }
    return;
  }
  const indexText = stripFencesAndCode(read(indexFile));
  const prefix = 'docs/features/';
  /** @type {Set<string>} */
  const linked = new Set();
  for (const m of indexText.matchAll(LINK_RE)) {
    const raw = m[1].replace(/<|>/g, '');
    if (/^[a-z]+:/i.test(raw) || raw.startsWith('//')) continue;
    const { target } = splitMarkdownLink(raw);
    if (!target) continue;
    const resolved = resolveMarkdownTarget(root, indexFile, target, false);
    if (!resolved || resolved.escapedRoot) {
      fail(violations, 'docs/features/README.md', `indexed feature card "${raw}" is invalid`);
      continue;
    }
    const resolvedRel = rel(root, resolved.dest);
    if (!resolvedRel.startsWith(prefix)) continue;
    const cardName = resolvedRel.slice(prefix.length);
    if (!cardName || cardName.includes('/') || !cardName.endsWith('.md')) continue;
    linked.add(cardName);
  }
  for (const name of cards) {
    if (!RETAINED_VENDOR_FEATURE_POINTERS.has(name) && !linked.has(name)) {
      fail(violations, `docs/features/${name}`, 'active feature card is not indexed in docs/features/README.md');
    }
  }
  for (const target of [...linked].sort()) {
    if (!existsSync(join(featuresDir, target))) {
      fail(violations, 'docs/features/README.md', `indexed feature card "${target}" does not exist`);
    }
  }
}

/**
 * @param {string} root
 * @param {any} mod
 * @param {string[]} violations
 */
function verifyVendorForks(root, mod, violations) {
  const vendorRoot = join(root, 'vendor/deepseek-harness');
  const upstreamMetaPath = join(root, 'vendor/harness-upstream.json');
  if (!existsSync(join(vendorRoot, 'package.json')) || !existsSync(upstreamMetaPath)) return;
  if (typeof mod.assertDesktopForks !== 'function') return;
  try {
    const upstreamMeta = JSON.parse(read(upstreamMetaPath));
    if (typeof upstreamMeta?.npmVersion === 'string') {
      mod.assertDesktopForks(vendorRoot, upstreamMeta.npmVersion);
    }
  } catch (error) {
    fail(violations, 'src/shared/harness-desktop-forks.js', error instanceof Error ? error.message : String(error));
  }
}

/**
 * @param {string} root
 * @param {string[]} violations
 */
function checkForkMarkers(root, violations) {
  const forksFile = join(root, 'src/shared/harness-desktop-forks.js');
  if (!existsSync(forksFile)) return;
  const mod = localRequire(forksFile);
  if (!Array.isArray(mod.DESKTOP_PACKAGES) || mod.DESKTOP_PACKAGES.length === 0) {
    fail(violations, 'src/shared/harness-desktop-forks.js', 'DESKTOP_PACKAGES must not be empty');
  }
  if (!Array.isArray(mod.COMPOSITION_ROWS) || mod.COMPOSITION_ROWS.length === 0) {
    fail(violations, 'src/shared/harness-desktop-forks.js', 'COMPOSITION_ROWS must not be empty');
  }
  if (!Array.isArray(mod.FORK_FILE_MARKERS) || mod.FORK_FILE_MARKERS.length === 0) {
    fail(violations, 'src/shared/harness-desktop-forks.js', 'FORK_FILE_MARKERS must not be empty');
    return;
  }
  for (const entry of mod.FORK_FILE_MARKERS) {
    if (!entry?.file || typeof entry.file !== 'string') {
      fail(violations, 'src/shared/harness-desktop-forks.js', 'fork marker entry is missing a valid file path');
      continue;
    }
    for (const token of [...(entry.includes ?? []), ...(entry.excludes ?? [])]) {
      if (typeof token !== 'string' || token.length === 0) {
        fail(violations, 'src/shared/harness-desktop-forks.js', `fork marker entry for "${entry.file}" contains an empty assertion string`);
      }
    }
  }
  verifyVendorForks(root, mod, violations);
}

/** @param {string} r */
function isIgnoredDesignAsset(r) {
  return r.includes('/node_modules/')
    || r.startsWith('src/renderer/openui/')
    || r.startsWith('src/renderer/pet-live2d/ort/')
    || r === 'src/renderer/welcome/welcome.js'
    || r === 'src/renderer/pet-live2d/anime4k.js';
}

/** @param {string} text */
function stripCssComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * @param {string} root
 * @param {string[]} violations
 */
function checkDesignInvariants(root, violations) {
  for (const dir of DESIGN_SCAN_DIRS) {
    for (const p of walk(join(root, dir))) {
      const r = rel(root, p);
      if (isIgnoredDesignAsset(r)) continue;
      if (!r.endsWith('.css') && !r.endsWith('.html')) continue;
      const raw = read(p);
      const text = r.endsWith('.css') ? stripCssComments(raw) : raw.replace(/<!--[\s\S]*?-->/g, '');
      if (!BOOT_VAR_ALLOWED.has(r) && /--boot-/.test(text)) {
        fail(violations, r, 'forbidden --boot-* token outside boot canvas');
      }
      if (!r.endsWith('.css')) continue;
      if (/#(?:2b5cff|6ea8ff|3964fe)\b/i.test(text)) {
        fail(violations, r, 'forbidden parallel blue palette color; use --dsw-alias-* tokens');
      }
      if (/font-weight\s*:\s*650\b/.test(text)) {
        fail(violations, r, 'forbidden font-weight: 650; use 400/500/600/700');
      }
      if (/(?:transition|animation)[^;{}]*backdrop-filter/i.test(text)) {
        fail(violations, r, 'forbidden transition/animation on backdrop-filter; animate opacity/transform only');
      }
      if (!SCROLLBAR_ALLOWED.has(r) && /::-webkit-scrollbar/.test(text)) {
        fail(violations, r, 'forbidden component ::-webkit-scrollbar; use shared src/shared/dsh-webui-tokens.css');
      }
    }
  }
}

/**
 * @param {string} root
 * @param {string[]} violations
 */
function checkRetiredHttpRemote(root, violations) {
  for (const relPath of RETIRED_HTTP_REMOTE_FILES) {
    if (existsSync(join(root, relPath))) {
      fail(violations, relPath, 'retired HTTP RemoteGateway stack file must stay removed');
    }
  }
  for (const dir of ['src', 'mobile/web']) {
    for (const p of walk(join(root, dir))) {
      const r = rel(root, p);
      if (isIgnoredDesignAsset(r) || r === 'mobile/web/chisacode/daemon-client.bundle.js') continue;
      if (!/\.(?:js|mjs|cjs)$/.test(r) || /\.test\.(?:js|mjs|cjs)$/.test(r) || r === 'src/shared/lan.js') continue;
      const text = read(p);
      if (text.includes('http://125.124.85.212:8411')) {
        fail(violations, r, 'retired legacy HTTP relay URL http://125.124.85.212:8411 must not appear in runtime code');
      }
      if (/\bnew\s+RemoteGateway\b/.test(text)) {
        fail(violations, r, 'retired RemoteGateway instantiation must not be reintroduced');
      }
    }
  }
}

/**
 * @param {string} root
 * @param {string[]} violations
 */
function checkAgentContextBudget(root, violations) {
  const agentsPath = join(root, 'AGENTS.md');
  const requiresRoot = existsSync(join(root, 'CLAUDE.md'))
    || existsSync(join(root, 'GEMINI.md'))
    || existsSync(join(root, 'package.json'));
  if (!existsSync(agentsPath)) {
    if (requiresRoot) fail(violations, 'AGENTS.md', 'root AGENTS.md must exist');
  } else {
    const bytes = Buffer.byteLength(read(agentsPath), 'utf8');
    if (bytes > MAX_AGENTS_MD_BYTES) {
      fail(violations, 'AGENTS.md', `root AGENTS.md (${bytes} B) exceeds ${MAX_AGENTS_MD_BYTES} B ratchet limit`);
    }
  }
  for (const shim of ['CLAUDE.md', 'GEMINI.md']) {
    const shimPath = join(root, shim);
    if (!existsSync(shimPath)) {
      if (requiresRoot) fail(violations, shim, 'root agent shim must exist and equal "@AGENTS.md"');
      continue;
    }
    if (read(shimPath).trim() !== '@AGENTS.md') {
      fail(violations, shim, 'root agent shim must remain "@AGENTS.md"');
    }
  }
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function collect(root) {
  /** @type {string[]} */
  const violations = [];
  checkEslintRulesTested(root, violations);
  checkRetiredDocBloat(root, violations);
  checkFeatureIndex(root, violations);
  checkForkMarkers(root, violations);
  checkDesignInvariants(root, violations);
  checkRetiredHttpRemote(root, violations);
  checkAgentContextBudget(root, violations);
  return violations;
}

if (isMain(import.meta.url)) {
  runGate('check-regression-guards', collect, repoRoot());
}
