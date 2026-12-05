'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..', '..');

const TOKEN_SOURCE_FILES = [
  'src/shared/dsh-webui-tokens.css',
  'src/renderer/assets/window-material.css',
  'vendor/deepseek-harness/packages/client/ui-theme/src/client/index.ts',
];

const UI_THEME_STYLES_DIR = path.join(ROOT, 'vendor', 'deepseek-harness', 'packages', 'client', 'ui-theme', 'src', 'styles');

const DYNAMIC_THEME_TOKENS = [
  '--dsw-alias-terminal-pane',
  '--dsw-font-family-composer',
  '--dsw-font-family-terminal',
  '--dsw-specific-wallpaper-overlay',
];

const FORBIDDEN_UNTRACKED_SET = new Set([
  'dsh-acp/client-src/option-control.js',
  'dsh-acp/client-src/styles-delegation.js',
  'dsh-acp/lib/http-transport.js',
  'dsh-acp/lib/shared-patterns.js',
  'dsh-acp/tools/runtime-build/antigravity.ts',
  'dsh-acp/tools/runtime-build/effect-bridge.ts',
  'dsh-acp/tools/runtime-build/notices-check.mjs',
]);

function toPosixRel(absPath) {
  return path.relative(ROOT, absPath).split(path.sep).join('/');
}

function stripCssComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * Collect all defined `--dsw-*` CSS custom property names from authoritative token sources.
 * @returns {Set<string>}
 */
function collectDefinedDswTokens() {
  const tokens = new Set(DYNAMIC_THEME_TOKENS);
  const sources = [];
  for (const rel of TOKEN_SOURCE_FILES) {
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs)) sources.push(fs.readFileSync(abs, 'utf8'));
  }
  if (fs.existsSync(UI_THEME_STYLES_DIR)) {
    for (const entry of fs.readdirSync(UI_THEME_STYLES_DIR)) {
      if (entry.endsWith('.css')) {
        sources.push(fs.readFileSync(path.join(UI_THEME_STYLES_DIR, entry), 'utf8'));
      }
    }
  }
  const declRe = /(--dsw-[a-z0-9-]+)\s*[:'"]/gi;
  for (const text of sources) {
    for (const match of text.matchAll(declRe)) {
      tokens.add(match[1]);
    }
  }
  return tokens;
}

/**
 * Scan one stylesheet or embedded CSS string for undefined `--dsw-*` var() lookups.
 * Skips `--dsw-*` variables locally declared within the same stylesheet.
 * @param {string} source
 * @param {Set<string>} definedTokens
 * @returns {string[]}
 */
function scanUndefinedDswTokens(source, definedTokens) {
  const clean = stripCssComments(source);
  const localDefined = new Set();
  for (const m of clean.matchAll(/(--dsw-[a-z0-9-]+)\s*:/gi)) {
    localDefined.add(m[1]);
  }
  const violations = [];
  // Require direct var(--dsw-*) without an explicit fallback comma to resolve
  // cleanly; fallback values inside var(--dsw-missing, fallback) still check
  // any nested var(--dsw-*) token via this loop.
  const varRe = /var\(\s*(--dsw-[a-z0-9-]+)\s*([,)])/gi;
  for (const m of clean.matchAll(varRe)) {
    const token = m[1];
    const delim = m[2];
    if (delim === ',' && (token === '--dsw-font' || token === '--dsw-font-mono')) {
      continue;
    }
    if (!definedTokens.has(token) && !localDefined.has(token)) {
      const line = clean.slice(0, m.index).split('\n').length;
      violations.push(`line ${line}: undefined token ${token}${delim === ',' ? ' (with fallback)' : ''}`);
    }
  }
  return violations;
}

/**
 * Scan CSS text for forbidden intermediate font weights 550 / 650.
 * @param {string} source
 * @returns {string[]}
 */
function scanForbiddenFontWeights(source) {
  const clean = stripCssComments(source);
  const violations = [];
  const weightRe = /font-weight\s*:\s*(550|650)\b/gi;
  for (const m of clean.matchAll(weightRe)) {
    const line = clean.slice(0, m.index).split('\n').length;
    violations.push(`line ${line}: forbidden font-weight ${m[1]}`);
  }
  return violations;
}

/**
 * Scan switch checked styling rules so checked tracks never revert to blue accent colors.
 * @param {string} source
 * @returns {string[]}
 */
function scanBlueSwitches(source) {
  const clean = stripCssComments(source);
  const violations = [];
  const blockRe = /([^{}]*(?:\.toggle|\.switch|\.dshc-switch|role=["']switch["']|:checked\s*\+\s*\.track)[^}]*)\{([^}]*)\}/gi;
  for (const m of clean.matchAll(blockRe)) {
    const selector = m[1].trim();
    const body = m[2];
    if (!/checked|\[aria-checked=['"]?true|data-checked|is-on/i.test(selector)) continue;
    if (/(--dsw-alias-state-business-primary|#3b82f6|rgb\(\s*59\s*,\s*130\s*,\s*246\s*\))/i.test(body)) {
      const line = clean.slice(0, m.index).split('\n').length;
      violations.push(`line ${line}: blue checked switch in "${selector}"`);
    }
  }
  return violations;
}

function collectFilesRecursive(startDir, predicate, out = []) {
  if (!fs.existsSync(startDir)) return out;
  for (const entry of fs.readdirSync(startDir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'lib' || entry.name === 'dist' || entry.name === 'tests') continue;
    const full = path.join(startDir, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursive(full, predicate, out);
    } else {
      const rel = toPosixRel(full);
      if (!FORBIDDEN_UNTRACKED_SET.has(rel) && predicate(rel, full)) {
        out.push({ rel, full });
      }
    }
  }
  return out;
}

test('CSS hygiene scanners reject planted violations (negative controls)', () => {
  const tokens = new Set(['--dsw-alias-bg-base']);
  assert.equal(scanUndefinedDswTokens('.x { color: var(--dsw-alias-missing-xyz); }', tokens).length, 1);
  assert.equal(scanUndefinedDswTokens('.x { --dsw-local-foo: 1px; gap: var(--dsw-local-foo); }', tokens).length, 0);
  assert.equal(scanForbiddenFontWeights('.x { font-weight: 550; } .y { font-weight: 650; }').length, 2);
  assert.equal(scanForbiddenFontWeights('.x { font-weight: 500; } .y { font-weight: 600; }').length, 0);
  assert.equal(scanBlueSwitches('.toggle input:checked + .track { background: var(--dsw-alias-state-business-primary); }').length, 1);
  assert.equal(scanBlueSwitches('.toggle input:checked + .track { background: #3b82f6; }').length, 1);
  assert.equal(scanBlueSwitches('.toggle input:checked + .track { background: var(--dsw-alias-brand-primary); }').length, 0);
});

test('all --dsw-* tokens referenced by renderer, client package, and plugin stylesheets are defined', () => {
  const defined = collectDefinedDswTokens();
  assert.ok(defined.has('--dsw-alias-bg-base'));
  assert.ok(defined.has('--dsw-alias-brand-primary'));
  assert.ok(defined.has('--dsw-radius-md'));

  const targets = [
    ...collectFilesRecursive(path.join(ROOT, 'src', 'renderer'), (rel) =>
      rel.endsWith('.css') && !rel.startsWith('src/renderer/openui/') && !rel.startsWith('src/renderer/whale-ui/')),
    ...collectFilesRecursive(path.join(ROOT, 'vendor', 'deepseek-harness', 'packages', 'client'), (rel) =>
      rel.includes('/src/') && rel.endsWith('.css')),
    ...collectFilesRecursive(path.join(ROOT, 'vendor', 'dsh-usage-panel', 'src'), (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx') || rel.endsWith('.css')),
    ...collectFilesRecursive(path.join(ROOT, 'vendor', 'dsh-im', 'plugin-src', 'client'), (rel) => rel.endsWith('.js') || rel.endsWith('.css')),
    ...collectFilesRecursive(path.join(ROOT, 'vendor', 'dsh-remote', 'plugin-src', 'client'), (rel) => rel.endsWith('.js') || rel.endsWith('.jsx') || rel.endsWith('.css')),
    ...collectFilesRecursive(path.join(ROOT, 'vendor', 'dsh-cloud', 'client-src'), (rel) => rel.endsWith('.js') || rel.endsWith('.css')),
    ...collectFilesRecursive(path.join(ROOT, 'vendor', 'dsh-whale', 'src', 'client'), (rel) => rel.endsWith('.css')),
    ...collectFilesRecursive(path.join(ROOT, 'dsh-acp', 'client-src'), (rel) => rel.endsWith('.js') || rel.endsWith('.css')),
  ];

  const allViolations = [];
  for (const { rel, full } of targets) {
    const content = fs.readFileSync(full, 'utf8');
    for (const msg of scanUndefinedDswTokens(content, defined)) {
      allViolations.push(`${rel}: ${msg}`);
    }
    for (const msg of scanForbiddenFontWeights(content)) {
      allViolations.push(`${rel}: ${msg}`);
    }
  }
  assert.deepEqual(allViolations, []);
});

test('all canonical switch stylesheets keep monochrome checked tracks (no blue regression)', () => {
  const switchFiles = [
    'src/renderer/launcher.css',
    'src/renderer/update-center.css',
    'src/renderer/bg-desktop-panel.css',
    'vendor/deepseek-harness/packages/client/ui-primitives/src/Switch.module.css',
    'vendor/deepseek-harness/packages/client/ui-trajectory/src/client/TrajectoryToolbar.module.css',
    'vendor/dsh-project/client/client.js',
  ];
  const violations = [];
  for (const rel of switchFiles) {
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) continue;
    const content = fs.readFileSync(full, 'utf8');
    for (const msg of scanBlueSwitches(content)) {
      violations.push(`${rel}: ${msg}`);
    }
  }
  assert.deepEqual(violations, []);
});
