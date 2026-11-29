#!/usr/bin/env node
// Structural gate keeping WhaleIsle's anti-regression system intact:
// 1. Every custom ESLint rule in scripts/eslint-rules/index.mjs has a unit test.
// 2. Retired .i18n.yaml files and internal docs/**/*.en.md duplicates stay out.
// 3. Only global .cursor/rules allow alwaysApply: true; rule links resolve.
// 4. Every active docs/features/*.md card is indexed in docs/features/README.md.
// 5. Every harness-desktop-forks marker carries at least one assertion token.
import { dirname, join } from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { repoRoot, runGate, fail, walk, rel, isMain, read } from './lib/gate.mjs';

const localRequire = createRequire(import.meta.url);
const GLOBAL_CURSOR_RULES = new Set(['.cursor/rules/build-storage.mdc']);
const LINK_RE = /!?\[[^\]]*\]\(([^)\s]+)\)/g;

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
      fail(violations, name, 'retired .i18n.yaml metadata must be removed (see docs/i18n/README.md)');
    }
  }
  for (const p of walk(join(root, '.github'))) {
    if (p.endsWith('.i18n.yaml')) {
      fail(violations, rel(root, p), 'retired .i18n.yaml metadata must be removed (see docs/i18n/README.md)');
    }
  }
  for (const p of walk(join(root, 'docs'))) {
    const r = rel(root, p);
    if (r.endsWith('.i18n.yaml')) {
      fail(violations, r, 'retired .i18n.yaml metadata must be removed (see docs/i18n/README.md)');
    } else if (r.endsWith('.en.md')) {
      fail(violations, r, 'internal docs/**/*.en.md duplicate must be removed; keep English only on external docs');
    }
  }
}

/**
 * @param {string} root
 * @param {string[]} violations
 */
function checkCursorRules(root, violations) {
  for (const p of walk(join(root, '.cursor/rules'))) {
    if (!p.endsWith('.mdc')) continue;
    const r = rel(root, p);
    const rawText = read(p);
    if (/^alwaysApply:\s*true\s*$/m.test(rawText) && !GLOBAL_CURSOR_RULES.has(r)) {
      fail(violations, r, 'feature cursor rule must not set alwaysApply: true; scope it with globs instead');
    }
    const clean = stripFencesAndCode(rawText);
    for (const m of clean.matchAll(LINK_RE)) {
      const target = m[1].replace(/<|>/g, '').split('#')[0];
      if (!target || /^[a-z]+:/i.test(target) || target.startsWith('//')) continue;
      if (!existsSync(join(dirname(p), decodeURIComponent(target)))) {
        fail(violations, r, `dead link ${m[1]}`);
      }
    }
  }
}

/**
 * @param {string} root
 * @param {string[]} violations
 */
function checkFeatureIndex(root, violations) {
  const featuresDir = join(root, 'docs/features');
  const indexFile = join(featuresDir, 'README.md');
  if (!existsSync(indexFile)) return;
  const indexText = stripFencesAndCode(read(indexFile));
  /** @type {Set<string>} */
  const linked = new Set();
  for (const m of indexText.matchAll(LINK_RE)) {
    const target = m[1].replace(/<|>/g, '').split('#')[0];
    if (!target || target.includes('/') || !target.endsWith('.md')) continue;
    linked.add(decodeURIComponent(target));
  }
  for (const name of readdirSync(featuresDir).sort()) {
    if (!name.endsWith('.md') || name.endsWith('.en.md')) continue;
    if (name === 'README.md' || name === '_template.md') continue;
    if (!linked.has(name)) {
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

/**
 * @param {string} root
 * @returns {string[]}
 */
export function collect(root) {
  /** @type {string[]} */
  const violations = [];
  checkEslintRulesTested(root, violations);
  checkRetiredDocBloat(root, violations);
  checkCursorRules(root, violations);
  checkFeatureIndex(root, violations);
  checkForkMarkers(root, violations);
  return violations;
}

if (isMain(import.meta.url)) {
  runGate('check-regression-guards', collect, repoRoot());
}
