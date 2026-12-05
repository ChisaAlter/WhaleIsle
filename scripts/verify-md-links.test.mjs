import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collect } from './verify-md-links.mjs'
import { makeFixture } from './lib/fixture.mjs'

test('resolving links and anchors pass across docs and cursor rules', (t) => {
  const root = makeFixture(t, {
    'README.md': '[Root](/docs/b.md#sec-2)\n',
    'docs/a.md': '# A\n\n[b](b.md#sec-2) and [self](#a) and [rootB](/docs/b.md#sec-2) and [notes](..notes.md)\n\n## sec 1\n',
    'docs/b.md': '# B\n\n## sec 2\n',
    'docs/..notes.md': '# Notes\n',
    '.cursor/rules/nav.mdc': '---\nalwaysApply: false\n---\n[a](../../docs/a.md#sec-1) [Guide](/docs/b.md#sec-2)\n',
  })
  assert.deepEqual(collect(root), [])
})

test('cross-drive and encoded absolute escape links fail containment check', (t) => {
  const root = makeFixture(t, {
    'docs/a.md': [
      '[drive](/D%3A/outside.md)',
      '[driveRel](/D%3Aoutside.md)',
      '[unc](/%5C%5Cserver/share/a.md)',
      '[dbl](/%2Fetc/passwd)',
    ].join('\n'),
  })
  const v = collect(root).join('\n')
  assert.match(v, /dead link \/D%3A\/outside\.md/)
  assert.match(v, /dead link \/D%3Aoutside\.md/)
  assert.match(v, /dead link \/%5C%5Cserver\/share\/a\.md/)
  assert.match(v, /dead link \/%2Fetc\/passwd/)
})

test('dead links and dead anchors fail across all doc directories', (t) => {
  const root = makeFixture(t, {
    'docs/a.md': '# A\n\n[dead](gone.md) [deadRoot](/docs/missing.md) [anchor](b.md#nope) [self](#missing)\n',
    'docs/b.md': '# B\n',
    'docs/decisions/archived.md': '# Archived\n\n[broken](missing.md)\n',
  })
  const v = collect(root).join('\n')
  assert.match(v, /dead link gone\.md/)
  assert.match(v, /dead link \/docs\/missing\.md/)
  assert.match(v, /dead anchor b\.md#nope/)
  assert.match(v, /dead same-file anchor #missing/)
  assert.match(v, /docs\/decisions\/archived\.md: dead link missing\.md/)
})

test('links inside fenced code and comments are not checked', (t) => {
  const root = makeFixture(t, {
    'docs/a.md': '# A\n\n```markdown\n[x](y.md)\n```\n\n<!-- [z](w.md) -->\n',
  })
  assert.deepEqual(collect(root), [])
})

test('github, devin, mobile, and cursor rule dead links fail', (t) => {
  const bad = makeFixture(t, {
    '.github/pull_request_template.md': '[bad](../docs/maintenance/README.md)',
    '.devin/skills/dshd-checks/SKILL.md': '[dead](../../../docs/handbook/modules/missing.md)',
    'mobile/README.md': '[dead](../docs/features/mobile-remote.md)',
    '.cursor/rules/broken.mdc': '[missing](../../docs/features/nope.md)',
  })
  const v = collect(bad).join('\n')
  assert.match(v, /\.github\/pull_request_template\.md: dead link/)
  assert.match(v, /\.devin\/skills\/dshd-checks\/SKILL\.md: dead link/)
  assert.match(v, /mobile\/README\.md: dead link/)
  assert.match(v, /\.cursor\/rules\/broken\.mdc: dead link/)
})

test('vendor-to-host links are validated while vendor-internal links are ignored', (t) => {
  const root = makeFixture(t, {
    'docs/features/ok.md': '# Ok\n\n## valid-sec\n',
    '.cursor/rules/ok.mdc': '---\nalwaysApply: false\n---\nOk rule.\n',
    'vendor/README.md': 'Ref `docs/features/ok.md#valid-sec` and `docs/features/gone.md`.\n',
    'vendor/dsh-usage-panel/docs/billing-development-plan.md': 'See `.cursor/rules/ok.mdc` and `.cursor/rules/gone.mdc`.\n',
    'vendor/dsh-remote/DESKTOP-FORK.md': [
      '[host-ok](../../docs/features/ok.md)',
      '[host-root-ok](/docs/features/ok.md)',
      '[host-dead](../../docs/features/missing.md)',
      '[host-root-dead](/docs/features/desktop-launcher.md)',
      '[host-root-bad](/docs/features/%ZZ.md)',
      '[host-enc-root-bad](%2fdocs/features/%ZZ.md)',
      '[mixed-bad](%2e%2e/%2e%2e/docs/%ZZ.md)',
      '[slash-bad](%2e%2e%2f%2e%2e%2fdocs%2f%E4.md)',
      '[vendor-bad](./%ZZ.md)',
      '[vendor-internal-dead](./does-not-exist.md)',
      '[self-anchor](#sec)',
    ].join('\n'),
    'vendor/deepseek-harness/.agents/skills/x/SKILL.md': [
      '[host-ok](../../../../../docs/features/ok.md)',
      '[upstream-typo](/dsh-session-projection/SKILLmd)',
      '[host-dead](../../../../../.devin/skills/dshd-checks/SKILL.md)',
      '[bad-host](../../../../../docs/%ZZ.md)',
      '[bad-vendor](./%ZZ.md)',
      'Historical motion notes refer to `docs/motion.md` and `docs/features/ok.md#missing-sec`.',
    ].join('\n'),
    'vendor/deepseek-harness/packages/client/ui-chat/README.md': '[host-ok](../../../../../docs/features/ok.md)\n',
  })
  const v = collect(root).join('\n')
  assert.match(v, /vendor\/dsh-remote\/DESKTOP-FORK\.md: dead link \.\.\/\.\.\/docs\/features\/missing\.md/)
  assert.match(v, /vendor\/dsh-remote\/DESKTOP-FORK\.md: dead link \/docs\/features\/desktop-launcher\.md/)
  assert.match(v, /vendor\/dsh-remote\/DESKTOP-FORK\.md: dead link \/docs\/features\/%ZZ\.md/)
  assert.match(v, /vendor\/dsh-remote\/DESKTOP-FORK\.md: dead link %2fdocs\/features\/%ZZ\.md/)
  assert.match(v, /vendor\/dsh-remote\/DESKTOP-FORK\.md: dead link %2e%2e\/%2e%2e\/docs\/%ZZ\.md/)
  assert.match(v, /vendor\/dsh-remote\/DESKTOP-FORK\.md: dead link %2e%2e%2f%2e%2e%2fdocs%2f%E4\.md/)
  assert.match(v, /vendor\/deepseek-harness\/\.agents\/skills\/x\/SKILL\.md: dead link \.\.\/\.\.\/\.\.\/\.\.\/\.\.\/\.devin\/skills\/dshd-checks\/SKILL\.md/)
  assert.match(v, /vendor\/deepseek-harness\/\.agents\/skills\/x\/SKILL\.md: dead link \.\.\/\.\.\/\.\.\/\.\.\/\.\.\/docs\/%ZZ\.md/)
  assert.match(v, /vendor\/README\.md: dead host doc reference docs\/features\/gone\.md/)
  assert.match(v, /vendor\/dsh-usage-panel\/docs\/billing-development-plan\.md: dead host doc reference \.cursor\/rules\/gone\.mdc/)
  assert.match(v, /vendor\/deepseek-harness\/\.agents\/skills\/x\/SKILL\.md: dead host doc reference docs\/motion\.md/)
  assert.match(v, /vendor\/deepseek-harness\/\.agents\/skills\/x\/SKILL\.md: dead host doc reference docs\/features\/ok\.md#missing-sec/)
  assert.doesNotMatch(v, /does-not-exist\.md/)
  assert.doesNotMatch(v, /dsh-session-projection/)
  assert.doesNotMatch(v, /rules\/ok\.mdc/)
  assert.doesNotMatch(v, /vendor-bad/)
  assert.doesNotMatch(v, /bad-vendor/)
  assert.doesNotMatch(v, /docs\/%ZZ\.md\)/)
  assert.doesNotMatch(v, /valid-sec/)
  assert.doesNotMatch(v, /dead link [^\n]*features\/ok\.md/)
  assert.doesNotMatch(v, /ui-chat\/README\.md/)
})

test('query parameters, encoded extensions, and malformed percent fragments are handled safely', (t) => {
  const valid = makeFixture(t, {
    'docs/a.md': '# A\n\n[q](b.md?raw=1#sec-2) and [enc](/docs/b%2Emd#sec-2)\n',
    'docs/b.md': '# B\n\n## sec 2\n',
  })
  assert.deepEqual(collect(valid), [])

  const invalid = makeFixture(t, {
    'README.md': '# Top\n',
    'docs/a.md': '# A\n\n[selfBad](#%ZZ) [rootBad](/README.md#%ZZ) [encMissing](/docs/b%2Emd#missing)\n',
    'docs/b.md': '# B\n',
  })
  const v = collect(invalid).join('\n')
  assert.match(v, /docs\/a\.md: dead same-file anchor #%ZZ/)
  assert.match(v, /docs\/a\.md: dead anchor \/README\.md#%ZZ/)
  assert.match(v, /docs\/a\.md: dead anchor \/docs\/b%2Emd#missing/)
})
