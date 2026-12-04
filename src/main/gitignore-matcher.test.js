const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { matchGitIgnoredInProcess } = require('./gitignore-matcher');
const { listDir, setWorkspaceAuthority } = require('./workspace-fs');
const { createWorkspaceAuthority, highRiskAnchorPaths } = require('./workspace-authority');

function makeTempDir(prefix = 'dsh-gi-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runGit(cwd, args, env) {
  const res = spawnSync('git', ['-C', cwd, ...args], {
    env,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(res.error, undefined, `git failed to spawn: ${res.error?.message}`);
  return res;
}

function isolatedGitEnv(dir, extra = {}) {
  return {
    ...process.env,
    GIT_CONFIG_GLOBAL: path.join(dir, '__nonexistent_gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
    ...extra,
  };
}

function initRepo(dir, env) {
  const res = runGit(dir, ['init', '-q'], env);
  assert.equal(res.status, 0, res.stderr);
}

function entryRelPath(relativePath, name) {
  const base = relativePath.replace(/\\/g, '/').replace(/\/+$/, '');
  return base ? `${base}/${name}` : name;
}

function realGitCheckIgnore(cwd, relPaths, env) {
  if (relPaths.length === 0) return new Set();
  const res = spawnSync('git', ['-C', cwd, 'check-ignore', '--no-index', '--stdin', '-z'], {
    input: `${relPaths.join('\0')}\0`,
    env: {
      ...env,
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'core.quotepath',
      GIT_CONFIG_VALUE_0: 'false',
    },
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(res.error, undefined, `git check-ignore failed to spawn: ${res.error?.message}`);
  if (res.status !== 0 && res.status !== 1) return new Set();
  return new Set(res.stdout.split('\0').filter((part) => part.length > 0));
}

async function assertParityWithGit(cwd, relativePath, env, label) {
  const realCwd = fs.realpathSync(cwd);
  const realTarget = relativePath ? fs.realpathSync(path.join(realCwd, relativePath)) : realCwd;
  const dirents = fs.readdirSync(realTarget, { withFileTypes: true }).filter((entry) => entry.name !== '.git');
  const relPaths = dirents.map((entry) => entryRelPath(relativePath, entry.name));

  const actual = await matchGitIgnoredInProcess({
    cwd,
    relativePath,
    target: realTarget,
    realTarget,
    candidates: dirents,
    relPaths,
    env,
  });
  assert.equal(actual.handled, true, `${label}: expected in-process matcher to handle`);
  const expected = realGitCheckIgnore(cwd, relPaths, env);
  assert.deepEqual([...actual.ignored].sort(), [...expected].sort(), `${label}: mismatch vs real git check-ignore`);
  return actual.ignored;
}

function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
}

test('parity: globs (*, ?), character classes ([a-z], [!0-9], [^a], []a]), and trailing spaces', async () => {
  const root = makeTempDir();
  const env = isolatedGitEnv(root);
  try {
    initRepo(root, env);
    writeFiles(root, {
      '.gitignore': [
        '# comment line',
        '*.log   ',
        'temp-?.txt',
        'a**b.js',
        '[a-c].dat',
        '[!0-9].num',
        '[^x].caret',
        '[]z].brk',
        '[a-].dash',
        '[-k].ldash',
      ].join('\n'),
      'app.log': '',
      '.hidden.log': '',
      'temp-1.txt': '',
      'temp-12.txt': '',
      'axxxb.js': '',
      'ab.js': '',
      'a.dat': '',
      'd.dat': '',
      '5.num': '',
      'q.num': '',
      'x.caret': '',
      'y.caret': '',
      '^.caret': '',
      '].brk': '',
      'z.brk': '',
      'm.brk': '',
      'a.dash': '',
      '-.dash': '',
      'b.dash': '',
      '-.ldash': '',
      'k.ldash': '',
      'm.ldash': '',
      'keep.ts': '',
    });
    const ignored = await assertParityWithGit(root, '', env, 'globs-and-char-classes');
    assert.equal(ignored.has('app.log'), true);
    assert.equal(ignored.has('.hidden.log'), true);
    assert.equal(ignored.has('temp-1.txt'), true);
    assert.equal(ignored.has('temp-12.txt'), false);
    assert.equal(ignored.has('keep.ts'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parity: double-star patterns (**/, /**, /**/, **) across root and nested directories', async () => {
  const root = makeTempDir();
  const env = isolatedGitEnv(root);
  try {
    initRepo(root, env);
    writeFiles(root, {
      '.gitignore': [
        '**/cache',
        'docs/**',
        'src/**/gen/*.js',
        'deep/**/end',
      ].join('\n'),
      'cache/x.txt': '',
      'pkg/cache/y.txt': '',
      'pkg/keep.txt': '',
      'docs/a.md': '',
      'docs/sub/b.md': '',
      'src/gen/a.js': '',
      'src/gen/a.ts': '',
      'src/a/b/gen/c.js': '',
      'src/a/b/gen/c.ts': '',
      'deep/end': '',
      'deep/m1/m2/end': '',
      'deep/m1/m2/stay': '',
    });
    await assertParityWithGit(root, '', env, 'double-star-root');
    await assertParityWithGit(root, 'pkg', env, 'double-star-pkg');
    await assertParityWithGit(root, 'docs', env, 'double-star-docs');
    await assertParityWithGit(root, 'docs/sub', env, 'double-star-docs-sub');
    await assertParityWithGit(root, 'src/gen', env, 'double-star-src-gen');
    await assertParityWithGit(root, 'src/a/b/gen', env, 'double-star-src-nested-gen');
    await assertParityWithGit(root, 'deep', env, 'double-star-deep');
    await assertParityWithGit(root, 'deep/m1/m2', env, 'double-star-deep-m2');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parity: negation (!), trailing slash dir-only, anchored /foo vs unanchored foo', async () => {
  const root = makeTempDir();
  const env = isolatedGitEnv(root);
  try {
    initRepo(root, env);
    writeFiles(root, {
      '.gitignore': [
        '*.tmp',
        '!keep.tmp',
        'reignore.tmp',
        '!reignore.tmp',
        'reignore.tmp',
        'onlydir/',
        'notfile',
        '!notfile/',
        'unign-dir/',
        '!unign-dir',
        '/anchored.txt',
        'sub/rel.txt',
        'unanchored.txt',
      ].join('\n'),
      'drop.tmp': '',
      'keep.tmp': '',
      'reignore.tmp': '',
      'onlydir': '',
      'notfile': '',
      'anchored.txt': '',
      'unanchored.txt': '',
      'sub/anchored.txt': '',
      'sub/rel.txt': '',
      'sub/unanchored.txt': '',
      'sub/onlydir/inside.txt': '',
      'other/sub/rel.txt': '',
    });
    fs.mkdirSync(path.join(root, 'unign-dir'), { recursive: true });
    const rootIgn = await assertParityWithGit(root, '', env, 'negation-dir-anchor-root');
    assert.equal(rootIgn.has('onlydir'), false);
    assert.equal(rootIgn.has('notfile'), true);
    assert.equal(rootIgn.has('unign-dir'), false);
    assert.equal(rootIgn.has('anchored.txt'), true);
    const subIgn = await assertParityWithGit(root, 'sub', env, 'negation-dir-anchor-sub');
    assert.equal(subIgn.has('sub/anchored.txt'), false);
    assert.equal(subIgn.has('sub/onlydir'), true);
    assert.equal(subIgn.has('sub/rel.txt'), true);
    await assertParityWithGit(root, 'other/sub', env, 'negation-dir-anchor-other-sub');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parity: nested .gitignore, .git/info/exclude, and global core.excludesfile precedence', async () => {
  const base = makeTempDir();
  const repo = path.join(base, 'repo');
  const globalExclude = path.join(base, 'global-ignore');
  const globalConfig = path.join(base, 'gitconfig');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(globalExclude, '*.glob\n*.override\n', 'utf8');
  fs.writeFileSync(globalConfig, `[core]\n\texcludesfile = "${globalExclude.replace(/\\/g, '\\\\')}"\n`, 'utf8');
  const env = isolatedGitEnv(base, { GIT_CONFIG_GLOBAL: globalConfig });
  try {
    initRepo(repo, env);
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '*.exc\n!info-keep.override\n', 'utf8');
    writeFiles(repo, {
      '.gitignore': '*.root\n!repo-keep.glob\n!repo-keep.exc\n',
      'a.glob': '',
      'repo-keep.glob': '',
      'a.exc': '',
      'repo-keep.exc': '',
      'info-keep.override': '',
      'drop.override': '',
      'pkg/.gitignore': '!nested-keep.root\n*.local\n',
      'pkg/nested-keep.root': '',
      'pkg/nested-drop.root': '',
      'pkg/a.local': '',
      'pkg/b.txt': '',
    });
    await assertParityWithGit(repo, '', env, 'precedence-root');
    const pkgIgn = await assertParityWithGit(repo, 'pkg', env, 'precedence-pkg');
    assert.equal(pkgIgn.has('pkg/nested-keep.root'), false);
    assert.equal(pkgIgn.has('pkg/nested-drop.root'), true);
    assert.equal(pkgIgn.has('pkg/a.local'), true);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('parity: escaped # and !, spaces in filenames, BOM, and core.ignorecase toggle', async () => {
  const root = makeTempDir();
  const env = isolatedGitEnv(root);
  try {
    initRepo(root, env);
    writeFiles(root, {
      '.gitignore': '\uFEFF\\#hash.txt\n\\!bang.txt\nbuild dir/\n*.log\nFOO.txt\n',
      '#hash.txt': '',
      '!bang.txt': '',
      'my trace.log': '',
      'with space.ts': '',
      'foo.txt': '',
    });
    fs.mkdirSync(path.join(root, 'build dir'), { recursive: true });

    runGit(root, ['config', 'core.ignorecase', 'true'], env);
    const ignCi = await assertParityWithGit(root, '', env, 'escaped-bom-ignorecase-true');
    assert.equal(ignCi.has('#hash.txt'), true);
    assert.equal(ignCi.has('!bang.txt'), true);
    assert.equal(ignCi.has('build dir'), true);
    assert.equal(ignCi.has('my trace.log'), true);
    assert.equal(ignCi.has('with space.ts'), false);
    assert.equal(ignCi.has('foo.txt'), true);

    runGit(root, ['config', 'core.ignorecase', 'false'], env);
    const ignCs = await assertParityWithGit(root, '', env, 'escaped-bom-ignorecase-false');
    assert.equal(ignCs.has('foo.txt'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parity: escaped trailing space in pattern matches synthetic candidate', async () => {
  const root = makeTempDir();
  const env = isolatedGitEnv(root);
  try {
    initRepo(root, env);
    writeFiles(root, { '.gitignore': 'spaced\\ \nplain   \n' });
    const candidates = [
      { name: 'spaced ', isDirectory: false },
      { name: 'spaced', isDirectory: false },
      { name: 'plain', isDirectory: false },
      { name: 'plain   ', isDirectory: false },
    ];
    const relPaths = candidates.map((c) => c.name);
    const realTarget = fs.realpathSync(root);
    const actual = await matchGitIgnoredInProcess({
      cwd: root,
      relativePath: '',
      target: realTarget,
      realTarget,
      candidates,
      relPaths,
      env,
    });
    assert.equal(actual.handled, true);
    const expected = realGitCheckIgnore(root, relPaths, env);
    assert.deepEqual([...actual.ignored].sort(), [...expected].sort());
    assert.equal(actual.ignored.has('spaced '), true);
    assert.equal(actual.ignored.has('plain'), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parity: ignored parent directory blocks re-inclusion while dir/* allows negation', async () => {
  const root = makeTempDir();
  const env = isolatedGitEnv(root);
  try {
    initRepo(root, env);
    writeFiles(root, {
      '.gitignore': 'ignored-dir/\n!ignored-dir/keep.txt\npartial/*\n!partial/keep.txt\n',
      'ignored-dir/.gitignore': '!nested.txt\n',
      'ignored-dir/keep.txt': '',
      'ignored-dir/nested.txt': '',
      'ignored-dir/sub/deep.txt': '',
      'partial/keep.txt': '',
      'partial/drop.txt': '',
    });
    const ignDir = await assertParityWithGit(root, 'ignored-dir', env, 'ignored-parent-direct');
    assert.equal(ignDir.has('ignored-dir/keep.txt'), true);
    assert.equal(ignDir.has('ignored-dir/nested.txt'), true);
    const ignDeep = await assertParityWithGit(root, 'ignored-dir/sub', env, 'ignored-parent-deep');
    assert.equal(ignDeep.has('ignored-dir/sub/deep.txt'), true);
    const partial = await assertParityWithGit(root, 'partial', env, 'partial-star-negate');
    assert.equal(partial.has('partial/keep.txt'), false);
    assert.equal(partial.has('partial/drop.txt'), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parity: real git worktree (.git gitdir pointer + commondir) and subdirectory cwd', async () => {
  const base = makeTempDir();
  const mainRepo = path.join(base, 'main');
  const worktree = path.join(base, 'wt');
  fs.mkdirSync(mainRepo, { recursive: true });
  const env = isolatedGitEnv(base);
  try {
    initRepo(mainRepo, env);
    runGit(mainRepo, ['config', 'user.email', 'test@example.com'], env);
    runGit(mainRepo, ['config', 'user.name', 'Test'], env);
    writeFiles(mainRepo, { 'README.md': 'hi\n' });
    runGit(mainRepo, ['add', 'README.md'], env);
    assert.equal(runGit(mainRepo, ['commit', '-q', '-m', 'init'], env).status, 0);
    assert.equal(runGit(mainRepo, ['worktree', 'add', '-q', '-b', 'wt-branch', worktree], env).status, 0);

    fs.writeFileSync(path.join(mainRepo, '.git', 'info', 'exclude'), '*.exc\n', 'utf8');
    writeFiles(worktree, {
      '.gitignore': '*.wt\n',
      'a.exc': '',
      'b.wt': '',
      'c.txt': '',
      'sub/d.exc': '',
      'sub/e.wt': '',
      'sub/f.txt': '',
    });
    await assertParityWithGit(worktree, '', env, 'worktree-root');
    await assertParityWithGit(path.join(worktree, 'sub'), '', env, 'worktree-sub-cwd');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('parity: GIT_DIR and GIT_WORK_TREE environment overrides', async () => {
  const base = makeTempDir();
  const repo = path.join(base, 'repo');
  const fixture = path.join(base, 'fixture');
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(fixture, { recursive: true });
  const baseEnv = isolatedGitEnv(base);
  try {
    initRepo(repo, baseEnv);
    fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '*.exc\n', 'utf8');
    writeFiles(fixture, {
      '.gitignore': '*.tmp\nignored/\n',
      'a.tmp': '',
      'b.exc': '',
      'c.js': '',
      'ignored/x.js': '',
      'sub/y.tmp': '',
      'sub/z.js': '',
    });
    const env = isolatedGitEnv(base, {
      GIT_DIR: path.join(repo, '.git'),
      GIT_WORK_TREE: fixture,
    });
    const rootIgn = await assertParityWithGit(fixture, '', env, 'git-dir-work-tree-root');
    assert.equal(rootIgn.has('a.tmp'), true);
    assert.equal(rootIgn.has('b.exc'), true);
    assert.equal(rootIgn.has('c.js'), false);
    await assertParityWithGit(fixture, 'sub', env, 'git-dir-work-tree-sub');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('non-git directory and empty .git directory return empty ignored set in-process', async () => {
  const nonGit = makeTempDir();
  const emptyDotGit = makeTempDir();
  const env = isolatedGitEnv(nonGit);
  try {
    writeFiles(nonGit, { '.gitignore': '*.log\n', 'a.log': '', 'b.txt': '' });
    const res1 = await assertParityWithGit(nonGit, '', env, 'non-git-dir');
    assert.equal(res1.size, 0);

    fs.mkdirSync(path.join(emptyDotGit, '.git'));
    writeFiles(emptyDotGit, { '.gitignore': '*.log\n', 'a.log': '' });
    const res2 = await assertParityWithGit(emptyDotGit, '', env, 'empty-dotgit-dir');
    assert.equal(res2.size, 0);
  } finally {
    fs.rmSync(nonGit, { recursive: true, force: true });
    fs.rmSync(emptyDotGit, { recursive: true, force: true });
  }
});

test('unsupported POSIX class, unclosed bracket, and [include]/[includeIf] fall back cleanly', async () => {
  const root = makeTempDir();
  const env = isolatedGitEnv(root);
  try {
    initRepo(root, env);
    writeFiles(root, { '.gitignore': '[[:alpha:]].txt\n', 'a.txt': '', '1.txt': '' });
    const realTarget = fs.realpathSync(root);
    const candidates = [
      { name: 'a.txt', isDirectory: false },
      { name: '1.txt', isDirectory: false },
    ];
    const posixRes = await matchGitIgnoredInProcess({
      cwd: root, relativePath: '', target: realTarget, realTarget, candidates, relPaths: ['a.txt', '1.txt'], env,
    });
    assert.equal(posixRes.handled, false);

    setWorkspaceAuthority(createWorkspaceAuthority({ workspace: root }));
    const listed = await listDir(root, '');
    assert.equal(listed.ok, true);
    const names = listed.entries.map((entry) => entry.name);
    assert.equal(names.includes('a.txt'), false, 'listDir falls back to git check-ignore for POSIX classes');
    assert.equal(names.includes('1.txt'), true);

    fs.writeFileSync(path.join(root, '.gitignore'), '[unclosed.txt\n', 'utf8');
    const unclosedRes = await matchGitIgnoredInProcess({
      cwd: root, relativePath: '', target: realTarget, realTarget, candidates, relPaths: ['a.txt', '1.txt'], env,
    });
    assert.equal(unclosedRes.handled, false);

    fs.writeFileSync(path.join(root, '.gitignore'), '*.log\n', 'utf8');
    const incConfig = path.join(root, 'inc-gitconfig');
    fs.writeFileSync(incConfig, '[includeIf "gitdir:/tmp/"]\n\tpath = extra\n', 'utf8');
    const incRes = await matchGitIgnoredInProcess({
      cwd: root,
      relativePath: '',
      target: realTarget,
      realTarget,
      candidates,
      relPaths: ['a.txt', '1.txt'],
      env: isolatedGitEnv(root, { GIT_CONFIG_GLOBAL: incConfig }),
    });
    assert.equal(incRes.handled, false);
  } finally {
    setWorkspaceAuthority(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('stat-validated cache invalidates immediately when .gitignore is modified or removed', async () => {
  const root = makeTempDir();
  const env = isolatedGitEnv(root);
  try {
    initRepo(root, env);
    writeFiles(root, { '.gitignore': '*.log\n', 'a.log': '', 'b.tmp': '' });
    const first = await assertParityWithGit(root, '', env, 'cache-initial');
    assert.equal(first.has('a.log'), true);
    assert.equal(first.has('b.tmp'), false);

    fs.writeFileSync(path.join(root, '.gitignore'), '*.tmp\n# bump size\n', 'utf8');
    const second = await assertParityWithGit(root, '', env, 'cache-after-edit');
    assert.equal(second.has('a.log'), false);
    assert.equal(second.has('b.tmp'), true);

    fs.rmSync(path.join(root, '.gitignore'));
    const third = await assertParityWithGit(root, '', env, 'cache-after-delete');
    assert.equal(third.size, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('listDir in a real git repo filters ignored entries and sorts consistently, and highRiskAnchorPaths cache returns defensive copy', async () => {
  const root = makeTempDir();
  const env = isolatedGitEnv(root);
  try {
    initRepo(root, env);
    writeFiles(root, {
      '.gitignore': '*.log\ndist/\n',
      'a.log': '',
      'dist/bundle.js': '',
      'src/index.js': '',
      'beta.txt': '',
      'alpha.txt': '',
    });
    setWorkspaceAuthority(createWorkspaceAuthority({ workspace: root }));
    const listed = await listDir(root, '');
    assert.equal(listed.ok, true);
    assert.deepEqual(listed.entries, [
      { name: 'src', kind: 'directory' },
      { name: '.gitignore', kind: 'file' },
      { name: 'alpha.txt', kind: 'file' },
      { name: 'beta.txt', kind: 'file' },
    ]);

    const firstAnchors = highRiskAnchorPaths();
    firstAnchors.push('mutated-entry');
    assert.equal(highRiskAnchorPaths().includes('mutated-entry'), false);
  } finally {
    setWorkspaceAuthority(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parity: nested .git repo inside cwd falls back so listing matches git -C cwd check-ignore', async () => {
  const root = makeTempDir();
  const subrepo = path.join(root, 'subrepo');
  const env = isolatedGitEnv(root);
  try {
    initRepo(root, env);
    fs.mkdirSync(subrepo, { recursive: true });
    initRepo(subrepo, env);
    writeFiles(root, {
      '.gitignore': '*.outer\n',
      'top.outer': '',
      'top.txt': '',
      'subrepo/.gitignore': '*.inner\n',
      'subrepo/a.outer': '',
      'subrepo/b.inner': '',
      'subrepo/c.txt': '',
      'subrepo/deep/d.outer': '',
      'subrepo/deep/e.inner': '',
    });

    const realSub = fs.realpathSync(subrepo);
    const subDirents = fs.readdirSync(realSub, { withFileTypes: true }).filter((e) => e.name !== '.git');
    const subRelPaths = subDirents.map((e) => entryRelPath('subrepo', e.name));
    const subRes = await matchGitIgnoredInProcess({
      cwd: root,
      relativePath: 'subrepo',
      target: realSub,
      realTarget: realSub,
      candidates: subDirents,
      relPaths: subRelPaths,
      env,
    });
    assert.equal(subRes.handled, false, 'nested .git boundary inside cwd must fall back to git');

    const realDeep = fs.realpathSync(path.join(subrepo, 'deep'));
    const deepDirents = fs.readdirSync(realDeep, { withFileTypes: true }).filter((e) => e.name !== '.git');
    const deepRelPaths = deepDirents.map((e) => entryRelPath('subrepo/deep', e.name));
    const deepRes = await matchGitIgnoredInProcess({
      cwd: root,
      relativePath: 'subrepo/deep',
      target: realDeep,
      realTarget: realDeep,
      candidates: deepDirents,
      relPaths: deepRelPaths,
      env,
    });
    assert.equal(deepRes.handled, false, 'descendant of nested .git boundary must fall back to git');

    setWorkspaceAuthority(createWorkspaceAuthority({ workspace: root }));
    const listed = await listDir(root, 'subrepo');
    assert.equal(listed.ok, true);
    const expectedIgnored = realGitCheckIgnore(root, subRelPaths, env);
    const expectedVisible = subDirents
      .filter((e, i) => !expectedIgnored.has(subRelPaths[i]))
      .map((e) => e.name)
      .sort();
    assert.deepEqual(listed.entries.map((e) => e.name).sort(), expectedVisible);

    await assertParityWithGit(subrepo, '', env, 'nested-repo-as-cwd');
  } finally {
    setWorkspaceAuthority(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parity: main worktree config.worktree overrides core.excludesfile and core.ignorecase when extensions.worktreeConfig is true', async () => {
  const base = makeTempDir();
  const repo = path.join(base, 'repo');
  const wtExclude = path.join(base, 'wt-ignore');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(wtExclude, '*.wtexc\n', 'utf8');
  const env = isolatedGitEnv(base);
  try {
    initRepo(repo, env);
    runGit(repo, ['config', 'core.ignorecase', 'false'], env);
    runGit(repo, ['config', 'extensions.worktreeConfig', 'true'], env);
    fs.writeFileSync(
      path.join(repo, '.git', 'config.worktree'),
      `[core]\n\tignorecase = true\n\texcludesfile = "${wtExclude.replace(/\\/g, '\\\\')}"\n`,
      'utf8',
    );
    writeFiles(repo, {
      '.gitignore': 'UPPER.txt\n',
      'upper.txt': '',
      'drop.wtexc': '',
      'keep.txt': '',
    });
    const ignored = await assertParityWithGit(repo, '', env, 'main-worktree-config-worktree');
    assert.equal(ignored.has('upper.txt'), true);
    assert.equal(ignored.has('drop.wtexc'), true);
    assert.equal(ignored.has('keep.txt'), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('system-level gitconfig discovery parses system excludesfile and falls back on [include]', async () => {
  const base = makeTempDir();
  const repo = path.join(base, 'repo');
  const sysExclude = path.join(base, 'sys-ignore');
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(sysExclude, '*.sysexc\n', 'utf8');
  const initEnv = isolatedGitEnv(base);
  try {
    initRepo(repo, initEnv);
    writeFiles(repo, { 'a.sysexc': '', 'b.txt': '' });
    const realTarget = fs.realpathSync(repo);
    const dirents = fs.readdirSync(realTarget, { withFileTypes: true }).filter((e) => e.name !== '.git');
    const relPaths = dirents.map((e) => e.name);

    if (process.platform === 'win32') {
      const fakeProgramData = path.join(base, 'ProgramData');
      const fakeGitRoot = path.join(base, 'FakeGit');
      const fakeCmd = path.join(fakeGitRoot, 'cmd');
      fs.mkdirSync(path.join(fakeProgramData, 'Git'), { recursive: true });
      fs.mkdirSync(fakeCmd, { recursive: true });
      fs.mkdirSync(path.join(fakeGitRoot, 'etc'), { recursive: true });
      fs.writeFileSync(path.join(fakeCmd, 'git.exe'), '', 'utf8');
      fs.writeFileSync(
        path.join(fakeGitRoot, 'etc', 'gitconfig'),
        `[core]\n\texcludesfile = "${sysExclude.replace(/\\/g, '\\\\')}"\n`,
        'utf8',
      );
      const sysEnv = {
        ...process.env,
        PROGRAMDATA: fakeProgramData,
        ProgramData: fakeProgramData,
        PATH: fakeCmd,
        Path: fakeCmd,
        GIT_CONFIG_GLOBAL: path.join(base, '__nonexistent_global'),
      };
      delete sysEnv.GIT_CONFIG_NOSYSTEM;
      delete sysEnv.GIT_CONFIG_SYSTEM;

      const matched = await matchGitIgnoredInProcess({
        cwd: repo, relativePath: '', target: realTarget, realTarget, candidates: dirents, relPaths, env: sysEnv,
      });
      assert.equal(matched.handled, true);
      assert.equal(matched.ignored.has('a.sysexc'), true);
      assert.equal(matched.ignored.has('b.txt'), false);

      fs.writeFileSync(path.join(fakeProgramData, 'Git', 'config'), '[include]\n\tpath = extra\n', 'utf8');
      const withInclude = await matchGitIgnoredInProcess({
        cwd: repo, relativePath: '', target: realTarget, realTarget, candidates: dirents, relPaths, env: sysEnv,
      });
      assert.equal(withInclude.handled, false, '[include] in system gitconfig must trigger fallback');
    } else {
      const sysCfg = path.join(base, 'sys-gitconfig');
      fs.writeFileSync(sysCfg, `[core]\n\texcludesfile = "${sysExclude}"\n`, 'utf8');
      const sysEnv = {
        ...initEnv,
        GIT_CONFIG_SYSTEM: sysCfg,
      };
      delete sysEnv.GIT_CONFIG_NOSYSTEM;
      const ignored = await assertParityWithGit(repo, '', sysEnv, 'posix-system-gitconfig');
      assert.equal(ignored.has('a.sysexc'), true);
      assert.equal(ignored.has('b.txt'), false);
    }
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
