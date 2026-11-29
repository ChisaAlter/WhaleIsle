import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect } from './check-regression-guards.mjs';
import { makeFixture } from './lib/fixture.mjs';

test('compliant regression-guard layout passes cleanly', (t) => {
  const root = makeFixture(t, {
    'README.md': '# WhaleIsle\n',
    'README.en.md': '# WhaleIsle\n',
    '.github/release-notes.en.md': '# Release\n',
    'scripts/eslint-rules/index.mjs': "export default {\n  rules: {\n    'no-raw-html': noRawHtml,\n    complexity,\n  },\n};\n",
    'scripts/eslint-rules/rules.test.mjs': "tester.run('whaleisle/no-raw-html', rule); complexity();\n",
    '.cursor/rules/build-storage.mdc': '---\nalwaysApply: true\n---\n[agents](../../AGENTS.md)\n',
    '.cursor/rules/window-product.mdc': '---\nglobs: src/main/window*\nalwaysApply: false\n---\n[card](../../docs/features/window.md)\n',
    'AGENTS.md': '# Agents\n',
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

test('feature cursor rule with alwaysApply: true or dead link fails', (t) => {
  const root = makeFixture(t, {
    '.cursor/rules/dsh-home-product.mdc': '---\nalwaysApply: true\n---\n[missing](../../docs/features/gone.md)\n',
  });
  const out = collect(root).join('\n');
  assert.match(out, /must not set alwaysApply: true/);
  assert.match(out, /dead link \.\.\/\.\.\/docs\/features\/gone\.md/);
});

test('unindexed feature card and empty fork marker assertion fail', (t) => {
  const root = makeFixture(t, {
    'docs/features/README.md': '# Features\n\n- [missing](missing.md)\n',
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
  assert.match(out, /contains an empty assertion string/);
});
