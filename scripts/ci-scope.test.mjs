import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parse as load } from 'yaml'
import { applyReleaseScope, selectChecks, versionChanged } from './ci-scope.mjs'

test('desktop IPC changes select product and tools checks', () => {
  assert.equal(selectChecks(['src/main/ipc-components.js']).product, true)
  assert.equal(selectChecks(['src/main/ipc-components.js']).tools, true)
})

test('documentation and retired governance records do not build the product', () => {
  assert.deepEqual(selectChecks(['docs/features/remote.md', 'AGENTS.md', 'README.i18n.yaml', 'vendor/deepseek-harness/docs/testing.md', '.github/pull_request_template.md']),
    { product: false, harness: false, vendor_plugins: false, whale_web: false, tools: false, motion: false })
})
test('desktop code gets product and typecheck checks without the upstream matrix', () => {
  assert.deepEqual(selectChecks(['src/main/update.js']),
    { product: true, harness: false, vendor_plugins: false, whale_web: false, tools: true, motion: false })
  assert.deepEqual(selectChecks(['src/launcher/components/index.js', 'src/main/update.test.js']),
    { product: true, harness: false, vendor_plugins: false, whale_web: false, tools: true, motion: false })
})
test('desktop CI scheduling changes run Windows and tools without rebuilding the upstream matrix', () => {
  assert.deepEqual(selectChecks(['.github/workflows/test.yml', 'scripts/ci-scope.mjs']),
    { product: true, harness: false, vendor_plugins: false, whale_web: false, tools: true, motion: false })
  assert.equal(selectChecks(['.github/workflows/test.yml', 'vendor/deepseek-harness/apps/web/src/index.ts']).harness, true)
})
test('setup-whale composite action edits run product, tools, harness, and whale_web while Markdown and *.test.(js|mjs) files keep their routing', () => {
  assert.deepEqual(selectChecks(['.github/actions/setup-whale/action.yml']),
    { product: true, harness: true, vendor_plugins: false, whale_web: true, tools: true, motion: false })
  assert.deepEqual(selectChecks(['.github/actions/setup-whale/README.md']),
    { product: false, harness: false, vendor_plugins: false, whale_web: false, tools: false, motion: false })
  for (const testFile of ['.github/actions/setup-whale/helper.test.js', '.github/actions/setup-whale/helper.test.mjs']) {
    assert.deepEqual(selectChecks([testFile]),
      { product: true, harness: false, vendor_plugins: false, whale_web: false, tools: false, motion: false })
  }
  assert.deepEqual(selectChecks(['.nvmrc.bak', 'package.json.template', 'package-lock.json.backup']),
    { product: false, harness: false, vendor_plugins: false, whale_web: false, tools: false, motion: false })
})
test('relocated ACP source and tests retain plugin checks while its docs stay lightweight', () => {
  for (const file of ['dsh-acp/lib/index.js', 'dsh-acp/tests/plugin.test.mjs']) {
    assert.deepEqual(selectChecks([file]), { product: true, harness: false, vendor_plugins: true, whale_web: false, tools: false, motion: false })
  }
  assert.deepEqual(selectChecks(['dsh-acp/README.md']),
    { product: false, harness: false, vendor_plugins: false, whale_web: false, tools: false, motion: false })
})
test('upstream runtime, lock and native window changes select their actual consumers', () => {
  assert.equal(selectChecks(['vendor/deepseek-harness/packages/core/session/src/index.ts']).harness, true)
  assert.equal(selectChecks(['package-lock.json']).tools, true)
  assert.equal(selectChecks(['package-lock.json']).product, true)
  assert.equal(selectChecks(['src/main/native-window-motion.js']).motion, true)
  assert.equal(selectChecks(['src/main/update.test.js']).product, true)
})
test('18-row truth table routes harness, vendor_plugins, whale_web, native motion and root manifests accurately', () => {
  const cases = [
    ['docs/** markdown', ['docs/features/remote.md'], { product: false, harness: false, vendor_plugins: false, whale_web: false, tools: false, motion: false }],
    ['AGENTS.md', ['AGENTS.md'], { product: false, harness: false, vendor_plugins: false, whale_web: false, tools: false, motion: false }],
    ['plugin README.md', ['vendor/dsh-whale/README.md'], { product: false, harness: false, vendor_plugins: false, whale_web: false, tools: false, motion: false }],
    ['src/main/update.js', ['src/main/update.js'], { product: true, harness: false, vendor_plugins: false, whale_web: false, tools: true, motion: false }],
    ['src/native/window-acrylic.cpp', ['src/native/window-acrylic.cpp'], { product: true, harness: false, vendor_plugins: false, whale_web: false, tools: false, motion: true }],
    ['scripts/build-window-acrylic.cjs', ['scripts/build-window-acrylic.cjs'], { product: true, harness: false, vendor_plugins: false, whale_web: false, tools: true, motion: true }],
    ['root package.json', ['package.json'], { product: true, harness: false, vendor_plugins: false, whale_web: false, tools: true, motion: true }],
    ['root package-lock.json', ['package-lock.json'], { product: true, harness: false, vendor_plugins: false, whale_web: false, tools: true, motion: true }],
    ['.nvmrc', ['.nvmrc'], { product: true, harness: true, vendor_plugins: false, whale_web: true, tools: true, motion: false }],
    ['deepseek-harness source', ['vendor/deepseek-harness/packages/core/session/src/index.ts'], { product: true, harness: true, vendor_plugins: false, whale_web: true, tools: true, motion: true }],
    ['vendor/harness-upstream.json', ['vendor/harness-upstream.json'], { product: true, harness: true, vendor_plugins: false, whale_web: true, tools: true, motion: false }],
    ['src/shared/harness-desktop-forks.js', ['src/shared/harness-desktop-forks.js'], { product: true, harness: true, vendor_plugins: false, whale_web: true, tools: true, motion: false }],
    ['vendor/dsh-whale client tsx', ['vendor/dsh-whale/src/client/BotSidebarCard.tsx'], { product: true, harness: false, vendor_plugins: true, whale_web: true, tools: true, motion: false }],
    ['vendor/dsh-project/lib/runner.js', ['vendor/dsh-project/lib/runner.js'], { product: true, harness: false, vendor_plugins: true, whale_web: false, tools: true, motion: false }],
    ['vendor/dsh-im/src/index.js', ['vendor/dsh-im/src/index.js'], { product: true, harness: false, vendor_plugins: true, whale_web: false, tools: true, motion: false }],
    ['vendor/chisacode-remote server ts', ['vendor/chisacode-remote/packages/server/src/index.ts'], { product: true, harness: false, vendor_plugins: true, whale_web: false, tools: true, motion: false }],
    ['dsh-acp/lib/index.js', ['dsh-acp/lib/index.js'], { product: true, harness: false, vendor_plugins: true, whale_web: false, tools: false, motion: false }],
    ['scripts/setup-harness.js', ['scripts/setup-harness.js'], { product: true, harness: true, vendor_plugins: false, whale_web: true, tools: true, motion: false }],
  ]
  for (const [label, files, expected] of cases) {
    assert.deepEqual(selectChecks(files), expected, label)
  }
  assert.ok(Object.values(selectChecks([], { manual: true })).every(Boolean))
  const rel = applyReleaseScope(selectChecks(['src/main/update.js']), true)
  assert.deepEqual({ harness: rel.harness, whale_web: rel.whale_web, motion: rel.motion, release: rel.release },
    { harness: true, whale_web: true, motion: true, release: true })
})
test('vendor content changes gate the tools job that runs the provenance check', () => {
  assert.equal(selectChecks(['vendor/dsh-pad/lib/index.js']).tools, true)
  assert.equal(selectChecks(['vendor/provenance.json']).tools, true)
  const ci = load(readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8'))
  assert.ok(ci.jobs.tools.steps.some(s => s.run === 'npm run check:vendor'))
})
test('registered generated artifacts and their inputs gate the tools job', () => {
  for (const file of [
    'mobile/web/chisacode/entry.mjs',
    'mobile/web/chisacode/daemon-client.bundle.js',
    'src/renderer/welcome/welcome.js',
    'assets/icon.svg',
    'dsh-acp/tools/runtime-build/entry.ts',
    'dsh-acp/client-src/index.js',
    'dsh-acp/client/client.js',
  ]) {
    assert.equal(selectChecks([file]).tools, true, file)
  }
  const ci = load(readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8'))
  assert.ok(ci.jobs.tools.steps.some(s => s.run === 'npm run check:generated'))
})
test('lint config and its suppression ledger select product and tools checks', () => {
  assert.deepEqual(selectChecks(['eslint.config.mjs']),
    { product: true, harness: false, vendor_plugins: false, whale_web: false, tools: true, motion: false })
  assert.deepEqual(selectChecks(['eslint-suppressions.json']),
    { product: true, harness: false, vendor_plugins: false, whale_web: false, tools: true, motion: false })
})
test('tool test edits run independently and manual builds have full scope', () => {
  assert.deepEqual(selectChecks(['scripts/release-download.test.mjs', 'scripts/verify-md-links.mjs', 'scripts/check-regression-guards.mjs', 'scripts/lib/cnb-client.mjs', 'scripts/publish-release.mjs', 'scripts/publish-macos-supplement.mjs', 'scripts/sync-magpie-cnb.mjs', '.github/workflows/cnb-mirror.yml', '.github/workflows/magpie-cnb-mirror.yml']),
    { product: false, harness: false, vendor_plugins: false, whale_web: false, tools: true, motion: false })
  assert.ok(Object.values(selectChecks([], { manual: true })).every(Boolean))
  const ci = load(readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8'))
  assert.ok(ci.jobs.scope.steps.some(s => s.run === 'node scripts/verify-md-links.mjs'))
  assert.ok(ci.jobs.scope.steps.some(s => s.run === 'node scripts/check-regression-guards.mjs'))
  assert.ok(ci.jobs.tools.steps.some(s => s.run === 'npm run lint'))
})
test('the main push that bumps the version also builds the macOS installer', () => {
  assert.equal(versionChanged('{"version":"0.3.14"}', '{"version":"0.3.15"}'), true)
  assert.equal(versionChanged('{"version":"0.3.14","a":1}', '{"version":"0.3.14","a":2}'), false)
  const raw = readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8')
  const ci = load(raw)
  assert.equal(/needs\.scope\.outputs\.vendor\b/.test(raw), false, 'stale scope.outputs.vendor must be removed')
  assert.deepEqual(Object.keys(ci.jobs.scope.outputs).sort(), [...Object.keys(selectChecks([])), 'release'].sort())
  assert.equal(ci.jobs.scope.outputs.release, '${{ steps.changes.outputs.release }}')
  assert.equal(ci.jobs.macos.needs, 'scope')
  assert.match(ci.jobs.macos.if, /needs\.scope\.outputs\.release == 'true'/)
  assert.match(ci.jobs.macos.if, /github\.event_name == 'workflow_dispatch' && inputs\.include_macos/)
  assert.equal(ci.jobs.result.name, 'CI')
  assert.equal(ci.jobs.result.if, 'always()')
  for (const [jobName, job] of Object.entries(ci.jobs)) {
    assert.ok(!job['continue-on-error'], `${jobName} must not swallow failures with continue-on-error`)
    if (jobName === 'result') continue
    assert.ok(ci.jobs.result.needs.includes(jobName), `result.needs missing ${jobName}`)
  }
  assert.equal(ci.jobs.result.steps.length, 1, 'result job must keep a single aggregation step')
  const resultStep = ci.jobs.result.steps[0]
  assertActiveStep(resultStep)
  assert.equal(resultStep.env?.RESULTS, '${{ toJSON(needs) }}', 'result step must consume needs outcomes')
  const match = /node --input-type=module -e '([\s\S]+)'/.exec(resultStep.run || '')
  assert.ok(match, 'result job must run inline status aggregation script')
  const runResultScript = (results) => spawnSync(process.execPath, ['--input-type=module', '-e', match[1]], {
    env: { ...process.env, RESULTS: JSON.stringify(results) },
    encoding: 'utf8',
  })
  const baseResults = Object.fromEntries(ci.jobs.result.needs.map(name => [name, { result: 'success' }]))
  assert.equal(runResultScript({ ...baseResults, 'windows-harness': { result: 'skipped' } }).status, 0)
  assert.equal(runResultScript({ ...baseResults, 'windows-harness': { result: 'failure' } }).status, 1)
  assert.equal(runResultScript({ ...baseResults, 'windows-harness': { result: 'cancelled' } }).status, 1)
})
test('only Windows desktop checks run automatically on development changes', () => {
  const ci = load(readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8'))
  assert.equal(ci.jobs.windows.if, "needs.scope.outputs.product == 'true'")
  for (const [name, runner, input, extra] of [
    ['linux-tests', 'ubuntu-latest', 'include_linux_tests', ''],
    ['macos-tests', 'macos-latest', 'include_macos_tests', ' && !inputs.include_macos'],
  ]) {
    const job = ci.jobs[name]
    assert.equal(job['runs-on'], runner)
    assert.equal(job.needs, 'scope')
    assert.equal(ci.on.workflow_dispatch.inputs[input].type, 'boolean')
    assert.equal(ci.on.workflow_dispatch.inputs[input].default, false)
    assert.equal(job.if, `github.event_name == 'workflow_dispatch' && inputs.${input}${extra}`)
    assert.ok(job.steps.some(s => /npm test$/.test(s.run || '')))
    assert.ok(ci.jobs.result.needs.includes(name))
  }
})
test('development CI produces assets; release has no rebuild and no PR trigger', () => {
  const ci = load(readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8'))
  const release = load(readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8'))
  assert.ok(Object.hasOwn(ci.on, 'pull_request'))
  assert.deepEqual(ci.on.push.branches, ['main'])
  const commands = ci.jobs.windows.steps.map(s => s.run)
  assert.ok(commands.indexOf('npm run dist') < commands.indexOf('npm run smoke:packaged'))
  const upload = ci.jobs.windows.steps.find(s => s.with?.name === 'Wisle-windows-x64')
  assert.equal(upload.with['if-no-files-found'], 'error')
  assert.ok(release.on.workflow_run.workflows.includes(ci.name))
  assert.deepEqual(release.on.workflow_run.branches, ['main'])
  assert.equal(release.on.pull_request, undefined)
  assert.ok(release.jobs.publish.steps.some(s => s.run === 'node scripts/publish-release.mjs'))
  assert.ok(!release.jobs.publish.steps.some(s => /npm (test|run (dist|setup:harness))/.test(s.run || '')))
})
function assertActiveStep(step, expectedIf = undefined) {
  assert.ok(step, 'expected workflow step to exist')
  assert.equal(step.if, expectedIf, `unexpected step.if on: ${step.run || step.uses}`)
  assert.ok(!step['continue-on-error'], `step must stay blocking: ${step.run || step.uses}`)
}

function splitLogicalShellCommands(run) {
  return String(run || '')
    .replace(/[`\\]\r?\n\s*/g, ' ')
    .split(/\r?\n/)
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

test('windows-harness runs the four Harness suites in parallel while windows keeps desktop checks', () => {
  const ci = load(readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8'))
  const guiCmd = 'node node_modules/pnpm/bin/pnpm.mjs --dir vendor/deepseek-harness run test:gui'
  const coreCmd = 'node node_modules/pnpm/bin/pnpm.mjs --dir vendor/deepseek-harness exec vitest run packages/core/agent-loop packages/core/session packages/core/tools packages/llm packages/api/session-controller packages/api/workspace-controller packages/fs/tool-fs packages/workspace packages/session/session-projection-cache packages/subagent/subagent packages/boot/app-boot/tests/desktop-market.spec.ts packages/boot/app-boot/tests/desktop-pad.spec.ts --maxWorkers 2'
  const malformedCmd = 'node node_modules/pnpm/bin/pnpm.mjs --dir vendor/deepseek-harness exec vitest run --config vitest.snapshot.config.ts snapshots/session/headless.snapshot.ts -t "replays malformed-tool-call-retry"'
  const hardeningCmd = 'node node_modules/pnpm/bin/pnpm.mjs --dir vendor/deepseek-harness exec vitest run packages/compaction/compaction-basic packages/compaction/compaction-image-offload packages/compaction/compaction-tool-result-pruner packages/spill/spill-policy packages/fs/fs-observation-policy packages/fs/tool-fs-search packages/fs/tool-str-replace-editor packages/plan/plan-mode packages/todo/tool-todo packages/mcp/mcp-client packages/lsp/lsp packages/lsp/lsp-stdio packages/lsp/tool-lsp packages/subagent/tool-subagent packages/subagent/tool-subagent-control packages/subagent/subagent-dsh-sdk packages/team/tool-agent-team packages/context/time-context packages/skill/skill-filesystem packages/subprocess/subprocess-local/tests/native-windows.spec.ts packages/subprocess/subprocess-local/tests/windows-inspector.spec.ts packages/sandbox/sandbox-windows-acl/tests/acl-failure-paths.spec.ts packages/sandbox/sandbox-windows-acl/tests/acl-skill.spec.ts packages/sandbox/sandbox-windows-acl/tests/ffi.spec.ts packages/sandbox/sandbox-windows-acl/tests/grant-failure-paths.spec.ts packages/sandbox/sandbox-windows-acl/tests/index-failure-paths.spec.ts packages/sandbox/sandbox-windows-acl/tests/path-boundary.spec.ts packages/sandbox/sandbox-windows-acl/tests/provider-chain.spec.ts packages/sandbox/sandbox-windows-acl/tests/workspace-sid.spec.ts --maxWorkers 2'
  const harnessCommands = [guiCmd, coreCmd, malformedCmd, hardeningCmd]

  const wh = ci.jobs['windows-harness']
  assert.equal(wh.needs, 'scope')
  assert.equal(wh['runs-on'], 'windows-latest')
  assert.equal(wh.if, "needs.scope.outputs.harness == 'true'")
  const whRuns = wh.steps.map(s => String(s.run || '').trim())
  const npmCiIdx = whRuns.indexOf('npm ci')
  const setupHarnessIdx = whRuns.indexOf('npm run setup:harness')
  const prepareWhaleUiIdx = whRuns.indexOf('npm run prepare:whale-ui')
  assert.ok(npmCiIdx >= 0 && setupHarnessIdx > npmCiIdx, 'windows-harness must run npm ci before setup:harness')
  assert.ok(prepareWhaleUiIdx > setupHarnessIdx, 'windows-harness must run prepare:whale-ui after setup:harness')
  for (const idx of [npmCiIdx, setupHarnessIdx, prepareWhaleUiIdx]) assertActiveStep(wh.steps[idx])
  for (const cmd of harnessCommands) {
    const stepIdx = whRuns.indexOf(cmd)
    assert.ok(stepIdx > prepareWhaleUiIdx, `windows-harness missing or misordered command: ${cmd}`)
    assertActiveStep(wh.steps[stepIdx])
  }
  const hardeningStep = wh.steps.find(s => String(s.run || '').trim() === hardeningCmd)
  assert.equal(hardeningStep.env?.DSH_COVERAGE_TEST_TIMEOUT_MS, '15000')

  assert.ok(
    splitLogicalShellCommands('echo pre\nnode node_modules/pnpm/bin/pnpm.mjs `\r\n  --dir vendor/deepseek-harness run test:gui').some(line => line.includes(guiCmd)),
    'multiline backtick continuation must still detect duplicate moved suite'
  )
  const winSteps = ci.jobs.windows.steps
  const winCommandLines = winSteps.flatMap(s => splitLogicalShellCommands(s.run))
  for (const cmd of harnessCommands) {
    assert.equal(winCommandLines.some(line => line.includes(cmd)), false, `windows should no longer run moved Harness suite: ${cmd}`)
  }
  const retainedWinChecks = [
    ['npm test', undefined],
    ['node scripts/eval-harness.mjs --mode offline', undefined],
    ['node scripts/check-skip-compose-contract.js vendor/deepseek-harness', "needs.scope.outputs.harness == 'true' || needs.scope.outputs.vendor_plugins == 'true'"],
    ['node scripts/check-built-shell.mjs', "needs.scope.outputs.harness == 'true' || needs.scope.outputs.vendor_plugins == 'true'"],
    ['node scripts/run-window-motion-qa.mjs', "needs.scope.outputs.motion == 'true'"],
    ['npm run dist', undefined],
    ['npm run smoke:packaged', undefined],
  ]
  for (const [expected, expectedIf] of retainedWinChecks) {
    const step = winSteps.find(s => splitLogicalShellCommands(s.run).includes(expected))
    assert.ok(step, `windows missing ${expected}`)
    assertActiveStep(step, expectedIf)
  }
})
test('CSS static gates run before heavy installs in windows and web jobs', () => {
  const ci = load(readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8'))

  const winSteps = ci.jobs.windows.steps
  const setupWhaleIdx = winSteps.findIndex(s => s.uses === './.github/actions/setup-whale')
  const cssInvalidationIdx = winSteps.findIndex(s => String(s.run || '').trim() === 'node --test src/shared/harness-css-invalidation.test.js')
  const winNpmCiIdx = winSteps.findIndex(s => String(s.run || '').trim() === 'npm ci')
  assert.ok(setupWhaleIdx >= 0 && cssInvalidationIdx > setupWhaleIdx && cssInvalidationIdx < winNpmCiIdx)
  assert.equal(winSteps[cssInvalidationIdx].if, undefined)
  assert.ok(!winSteps[cssInvalidationIdx]['continue-on-error'])

  const webSteps = ci.jobs.web.steps
  const webRuns = webSteps.map(s => String(s.run || '').trim())
  const webSetupHarnessIdx = webRuns.indexOf('npm run setup:harness')
  const cornerShapeIdx = webRuns.indexOf('node node_modules/pnpm/bin/pnpm.mjs --dir vendor/deepseek-harness exec vitest run packages/client/ui-theme/tests/corner-shape-styles.client.spec.ts')
  const firstPlaywrightIdx = webRuns.findIndex(r => r.includes('playwright install'))
  assert.ok(webSetupHarnessIdx >= 0 && cornerShapeIdx > webSetupHarnessIdx && cornerShapeIdx < firstPlaywrightIdx)
  assert.equal(webSteps[cornerShapeIdx].if, undefined)
  assert.ok(!webSteps[cornerShapeIdx]['continue-on-error'])
})
test('guard helper modules, cursor rules, and knip config stay in the tooling CI lane', () => {
  for (const file of ['knip.json', '.cursor/rules/example.mdc', 'scripts/check-project-guards.mjs']) {
    assert.deepEqual(selectChecks([file]),
      { product: false, harness: false, vendor_plugins: false, whale_web: false, tools: true, motion: false }, file)
  }
  const ci = load(readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8'))
  assert.ok(ci.jobs.tools.steps.some(s => String(s.run || '').includes('npm run check:guards')))
  assert.ok(ci.jobs.tools.steps.some(s => s.run === 'npm run check:unused'))
})
