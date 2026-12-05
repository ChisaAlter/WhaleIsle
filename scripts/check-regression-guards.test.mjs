import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect } from './check-regression-guards.mjs';
import { makeFixture } from './lib/fixture.mjs';

test('compliant regression-guard layout passes cleanly', (t) => {
  const root = makeFixture(t, {
    'README.md': '# WhaleIsle\n',
    'README.en.md': '# WhaleIsle\n',
    '.github/release-notes.en.md': '# Release\n',
    'scripts/eslint-rules/index.mjs': "export default {\n  rules: {\n    'no-raw-html': noRawHtml,\n    complexity,\n  },\n};\n",
    'scripts/eslint-rules/rules.test.mjs': "tester.run('whaleisle/no-raw-html', rule); complexity();\n",
    'AGENTS.md': '# Agents\n',
    'CLAUDE.md': '@AGENTS.md\n',
    'GEMINI.md': '@AGENTS.md\n',
    'docs/features/README.md': '# Features\n\n- [window](window.md)\n',
    'docs/features/window.md': '# Window\n',
    'docs/features/_template.md': '# Template\n',
    'src/shared/harness-desktop-forks.js': [
      'module.exports = {',
      "  DESKTOP_PACKAGES: [{ dir: 'packages/a', name: 'a' }],",
      "  COMPOSITION_ROWS: [{ file: 'cordis.patch.yml', id: 'a', name: 'a' }],",
      "  FORK_FILE_MARKERS: [{ file: 'packages/a/index.ts', includes: ['marker'] }],",
      '};',
    ].join('\n'),
  });
  assert.deepEqual(collect(root), []);
});

test('untested custom ESLint rule fails', (t) => {
  const root = makeFixture(t, {
    'scripts/eslint-rules/index.mjs': "export default {\n  rules: {\n    'untested-guard': untestedGuard,\n  },\n};\n",
    'scripts/eslint-rules/rules.test.mjs': '// empty\n',
  });
  assert.match(collect(root).join('\n'), /custom ESLint rule "untested-guard" has no test/);
});

test('retired .i18n.yaml and internal docs .en.md fail while external .en.md pass', (t) => {
  const root = makeFixture(t, {
    'README.en.md': '# Keep\n',
    'README.i18n.yaml': 'retired: true\n',
    'docs/guide.en.md': '# Duplicate\n',
    'docs/guide.i18n.yaml': 'retired: true\n',
  });
  const out = collect(root).join('\n');
  assert.match(out, /README\.i18n\.yaml: retired/);
  assert.match(out, /docs\/guide\.en\.md: internal docs/);
  assert.match(out, /docs\/guide\.i18n\.yaml: retired/);
  assert.doesNotMatch(out, /README\.en\.md/);
});

test('unindexed feature card, invalid feature index target, and empty fork marker assertion fail', (t) => {
  const root = makeFixture(t, {
    'docs/features/README.md': '# Features\n\n- [missing](missing.md)\n- [bad](broken%ZZ.md)\n- [enc](window%2Emd?raw=1#sec)\n',
    'docs/features/window.md': '# Window\n',
    'docs/features/orphan.md': '# Orphan\n',
    'src/shared/harness-desktop-forks.js': [
      'module.exports = {',
      "  DESKTOP_PACKAGES: [{ dir: 'a', name: 'a' }],",
      "  COMPOSITION_ROWS: [{ file: 'a', id: 'a', name: 'a' }],",
      "  FORK_FILE_MARKERS: [{ file: 'packages/a/index.ts', includes: [''] }],",
      '};',
    ].join('\n'),
  });
  const out = collect(root).join('\n');
  assert.match(out, /docs\/features\/orphan\.md: active feature card is not indexed/);
  assert.match(out, /indexed feature card "missing\.md" does not exist/);
  assert.match(out, /indexed feature card "broken%ZZ\.md" is invalid/);
  assert.doesNotMatch(out, /window\.md/);
  assert.match(out, /contains an empty assertion string/);

  const noIndexWithPointersOnly = makeFixture(t, {
    'docs/features/openui.md': '# Pointer\n',
  });
  assert.deepEqual(collect(noIndexWithPointersOnly), []);

  const noIndexWithActiveCard = makeFixture(t, {
    'docs/features/openui.md': '# Pointer\n',
    'docs/features/new-unindexed.md': '# Unindexed\n',
  });
  const noIndexOut = collect(noIndexWithActiveCard).join('\n');
  assert.match(noIndexOut, /docs\/features\/new-unindexed\.md: active feature card requires docs\/features\/README\.md index/);
  assert.doesNotMatch(noIndexOut, /openui\.md/);
});

test('design invariants guard blocks boot token leaks, parallel palette, fw 650, backdrop animation, and custom scrollbars', (t) => {
  const clean = makeFixture(t, {
    'src/renderer/boot.css': '.x { color: var(--boot-fg); }\n',
    'src/shared/dsh-webui-tokens.css': '::-webkit-scrollbar { width: 6px; }\n',
    'src/renderer/launcher.css': '/* --boot-ok comment */\n.btn { font-weight: 500; transition: opacity 100ms; }\n',
  });
  assert.deepEqual(collect(clean), []);

  const bad = makeFixture(t, {
    'src/renderer/launcher.css': [
      '.bad1 { color: var(--boot-accent); }',
      '.bad2 { background: #2B5CFF; }',
      '.bad3 { font-weight: 650; }',
      '.bad4 { transition: backdrop-filter 200ms; }',
      '.bad5::-webkit-scrollbar { width: 8px; }',
    ].join('\n'),
    'mobile/web/index.html': '<div style="color:var(--boot-bg)"></div>\n',
  });
  const out = collect(bad).join('\n');
  assert.match(out, /launcher\.css: forbidden --boot-\* token/);
  assert.match(out, /launcher\.css: forbidden parallel blue palette/);
  assert.match(out, /launcher\.css: forbidden font-weight: 650/);
  assert.match(out, /launcher\.css: forbidden transition\/animation on backdrop-filter/);
  assert.match(out, /launcher\.css: forbidden component ::-webkit-scrollbar/);
  assert.match(out, /mobile\/web\/index\.html: forbidden --boot-\* token/);
});

test('retired HTTP RemoteGateway guard rejects resurrected files, legacy URL, and RemoteGateway instantiation', (t) => {
  const bad = makeFixture(t, {
    'src/main/remote.js': 'module.exports = {};\n',
    'src/main/index.js': 'const gw = new RemoteGateway(); const url = "http://125.124.85.212:8411";\n',
    'src/shared/lan.js': 'const LEGACY = "http://125.124.85.212:8411";\n',
  });
  const out = collect(bad).join('\n');
  assert.match(out, /src\/main\/remote\.js: retired HTTP RemoteGateway stack file/);
  assert.match(out, /src\/main\/index\.js: retired legacy HTTP relay URL/);
  assert.match(out, /src\/main\/index\.js: retired RemoteGateway instantiation/);
  assert.doesNotMatch(out, /src\/shared\/lan\.js/);
});

test('AGENTS.md ratchet and root shims reject bloat, missing root AGENTS.md, missing shims, and non-pointer overrides', (t) => {
  const root = makeFixture(t, {
    'AGENTS.md': 'x'.repeat(2050),
    'CLAUDE.md': '# Custom extra prose\n',
    'GEMINI.md': '@AGENTS.md\n',
  });
  const out = collect(root).join('\n');
  assert.match(out, /AGENTS\.md: root AGENTS\.md \(\d+ B\) exceeds 2048 B ratchet limit/);
  assert.match(out, /CLAUDE\.md: root agent shim must remain "@AGENTS\.md"/);
  assert.doesNotMatch(out, /GEMINI\.md/);

  const missingRoot = makeFixture(t, {
    'CLAUDE.md': '@AGENTS.md\n',
    'GEMINI.md': '@AGENTS.md\n',
  });
  assert.match(collect(missingRoot).join('\n'), /AGENTS\.md: root AGENTS\.md must exist/);

  const missingShim = makeFixture(t, {
    'package.json': '{}\n',
    'AGENTS.md': '# Wisle\n',
    'CLAUDE.md': '@AGENTS.md\n',
  });
  assert.match(collect(missingShim).join('\n'), /GEMINI\.md: root agent shim must exist/);
});

test('check-regression-guards runs standalone on a clean checkout without node_modules', (t) => {
  const scriptsDir = dirname(fileURLToPath(import.meta.url));
  const root = makeFixture(t, {
    'scripts/check-regression-guards.mjs': readFileSync(join(scriptsDir, 'check-regression-guards.mjs'), 'utf8'),
    'scripts/verify-md-links.mjs': readFileSync(join(scriptsDir, 'verify-md-links.mjs'), 'utf8'),
    'scripts/lib/gate.mjs': readFileSync(join(scriptsDir, 'lib/gate.mjs'), 'utf8'),
    'package.json': '{}\n',
    'AGENTS.md': '# Wisle\n',
    'CLAUDE.md': '@AGENTS.md\n',
    'GEMINI.md': '@AGENTS.md\n',
  });
  const out = execFileSync(process.execPath, [join(root, 'scripts/check-regression-guards.mjs')], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.match(out, /check-regression-guards: ok/);
});
