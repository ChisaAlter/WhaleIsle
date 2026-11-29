import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collect } from './verify-md-links.mjs'
import { makeFixture } from './lib/fixture.mjs'

test('resolving links and anchors pass across docs, skills and cursor rules', (t) => {
  const root = makeFixture(t, {
    'docs/a.md': '# A\n\n[b](b.md#sec-2) and [self](#a)\n\n## sec 1\n',
    'docs/b.md': '# B\n\n## sec 2\n',
    '.cursor/rules/nav.mdc': '---\nalwaysApply: false\n---\n[a](../../docs/a.md#sec-1)\n',
    '.devin/skills/dshd-maintenance/SKILL.md': '[b](../../../docs/b.md#sec-2)\n',
  })
  assert.deepEqual(collect(root), [])
})

test('dead links and dead anchors fail across all doc directories', (t) => {
  const root = makeFixture(t, {
    'docs/a.md': '# A\n\n[dead](gone.md) [anchor](b.md#nope) [self](#missing)\n',
    'docs/b.md': '# B\n',
    'docs/decisions/archived.md': '# Archived\n\n[broken](missing.md)\n',
  })
  const v = collect(root).join('\n')
  assert.match(v, /dead link gone\.md/)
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

test('maintenance skill and cursor rule dead links fail', (t) => {
  const bad = makeFixture(t, {
    '.devin/skills/dshd-checks/SKILL.md': '[bad](../../docs/maintenance/README.md)',
    '.cursor/rules/broken.mdc': '[missing](../../docs/features/nope.md)',
  })
  const v = collect(bad).join('\n')
  assert.match(v, /\.devin\/skills\/dshd-checks\/SKILL\.md: dead link/)
  assert.match(v, /\.cursor\/rules\/broken\.mdc: dead link/)
})
