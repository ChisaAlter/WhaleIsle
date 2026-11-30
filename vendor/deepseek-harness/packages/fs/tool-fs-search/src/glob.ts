/**
 * The model-facing `glob` tool: discover files whose paths match a glob
 * pattern, sorted by modification time. Execution spawns the packaged
 * ripgrep binary (`@vscode/ripgrep`) directly through the subprocess seam
 * with a plain argv vector — this module owns the model-facing schema,
 * argument validation, argv construction, result parsing, inline sampling,
 * and formatting; process concerns (spawn execution, tree termination,
 * environment scrubbing, output capture) stay behind `ctx.subprocess`.
 * @module @deepseek-ai/dsh-tool-fs-search/glob
 */

import type { Context } from '@deepseek-ai/cordis'
import { stat } from 'node:fs/promises'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { ToolArgsError, defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView, SearchResultView, ToolResult } from '@deepseek-ai/dsh-tools'
import type { SpillRef } from '@deepseek-ai/dsh-spill'
import { SearchError, runRipgrep, toWorkdirRelative, trySaveFormattedResult } from './search-core.ts'
import { globSearchMeta, searchViewFromMeta } from './presentation.ts'
import { acceptedDirectCallValue } from './direct-call.ts'

/**
 * Default cap on paths retained inline by one `glob` call (the `globMaxResults`
 * config), matching Claude Code's default `GlobTool` result limit.
 */
export const GLOB_MAX_RESULTS = 100

/**
 * Directory names ripgrep must never descend into for a discovery listing: VCS
 * metadata stores. `--no-ignore --hidden` would otherwise surface them in every
 * broad search. Each name is excluded with TWO negated `--glob`s (see
 * {@link buildGlobCommand}): an any-depth directory glob that matches — and
 * prunes — the directory during traversal, and a contents glob that still
 * excludes the internals when the search root itself is at or inside the
 * directory (an explicit `path` of `.git` or `sub/.git`), where the prune glob
 * alone never matches.
 */
export const GLOB_VCS_EXCLUDES: readonly string[] = ['.git', '.svn', '.hg', '.bzr', '.jj', '.sl']

/** Resolved glob-tool caps — plugin config after defaulting (see `Config` in index.ts). */
export interface GlobToolCaps {
  /** Whether over-cap pages are sampled across top-level entries instead of taking the modification-time head. */
  sampleOverCapGlobResults: boolean
  /** Max paths retained inline; later paths go to the formatted spill file. */
  maxResults: number
  /** Max bytes of serialized `presentationMeta`; trailing paths drop past it. */
  maxMetaBytes: number
  /** Cap on the complete raw `rg` stdout the tool will parse. */
  rawOutputMaxBytes: number
  /** Terminate-escalation grace period (ms) for the search process. */
  graceMs: number
  /** Cap on the retained stderr diagnostic tail. */
  stderrMaxBytes: number
  /** Cooperative tool-call budget (ms) attached as `ToolDefinition.timeoutMs`. */
  timeoutMs: number
}

/** Validated `glob` arguments. */
export interface GlobInput {
  pattern: string
  path?: string
  noIgnore?: boolean
}

/**
 * Validate value constraints the schema DSL can't express: a non-blank
 * `pattern`, and a non-blank `path` when given. Throws `ToolArgsError`
 * (`INVALID_ARGS`) otherwise.
 *
 * @param args - the schema-validated `glob` arguments.
 * @returns the accepted input with optional fields preserved when provided.
 */
export function parseGlobArgs(args: { pattern: string; path?: string; noIgnore?: boolean }): GlobInput {
  if (args.pattern.trim().length === 0) throw new ToolArgsError(['pattern must be a non-empty string'])
  if (args.path !== undefined && args.path.trim().length === 0) throw new ToolArgsError(['path must be a non-empty string when given'])
  return {
    pattern: args.pattern,
    ...args.path !== undefined ? { path: args.path } : {},
    ...args.noIgnore !== undefined ? { noIgnore: args.noIgnore } : {},
  }
}

/**
 * Derive a conservative `--max-depth` traversal bound for a fixed-depth relative
 * glob pattern. Only patterns whose maximum match depth is unambiguous and exact
 * receive a bound (e.g. `*\/package.json` → 2, `./*\/package.json` → 2, `a/b/*.ts` → 3).
 * Basename-only patterns (no `/`), negated patterns (`!…`), recursive `**` patterns,
 * trailing-slash directory patterns, parent traversal (`..`), absolute/drive paths,
 * backslash-containing patterns, character classes (`[...]` — where negated classes
 * like `[^x]`/`[!x]` or ASCII ranges spanning `/` such as `[.-0]` can match path
 * separators in ripgrep), and patterns with `/` inside braces or unbalanced braces
 * return `undefined` so traversal is never over-pruned.
 *
 * @param pattern - the model-supplied glob pattern.
 * @returns the positive integer `--max-depth` bound, or `undefined` when unbounded.
 */
export function deriveGlobMaxDepth(pattern: string): number | undefined {
  if (pattern.length === 0) return undefined
  if (pattern.startsWith('!') || pattern.startsWith('/')) return undefined
  if (pattern.includes('\\') || pattern.includes('**')) return undefined
  if (pattern.includes('[') || pattern.includes(']')) return undefined
  if (/^[A-Za-z]:/.test(pattern)) return undefined
  if (!pattern.includes('/')) return undefined

  let braceDepth = 0
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (ch === '{') {
      braceDepth += 1
    } else if (ch === '}') {
      if (braceDepth === 0) return undefined
      braceDepth -= 1
    } else if (ch === '/' && braceDepth > 0) {
      return undefined
    }
  }
  if (braceDepth !== 0) return undefined

  const rawSegments = pattern.split('/')
  if (rawSegments.some(segment => segment.length === 0)) return undefined

  let start = 0
  while (start < rawSegments.length && rawSegments[start] === '.') start += 1
  const segments = rawSegments.slice(start)
  if (segments.length === 0) return undefined
  if (segments.some(segment => segment === '.' || segment === '..')) return undefined

  return segments.length
}

/** Whether any lexical segment of `targetPath` names an excluded VCS metadata directory. */
function isInsideVcsExclude(targetPath: string): boolean {
  return targetPath.split(/[\\/]+/).some(segment => GLOB_VCS_EXCLUDES.includes(segment))
}

/**
 * Decide whether `rg` should run with the resolved `path` directory as its `cwd`
 * (omitting `-- <path>` so relative multi-segment globs match against paths relative
 * to `path`) or keep `workdir` as `cwd` with `-- <path>`.
 *
 * Keeps `-- <path>` for bare `.`, paths at or inside a VCS-excluded directory,
 * single-file targets, and missing/inaccessible (or virtual test) paths so VCS
 * exclusion and ripgrep's own `SEARCH_FAILED` diagnostics stay intact.
 */
async function resolveGlobSearchTarget(
  inputPath: string | undefined,
  workdir: string,
): Promise<{ targetCwd?: string; argvPath?: string }> {
  if (inputPath === undefined) return {}
  if (inputPath === '.' || inputPath === './' || inputPath === '.\\') {
    return { argvPath: inputPath }
  }
  const resolvedPath = resolve(workdir, inputPath)
  if (isInsideVcsExclude(resolvedPath)) {
    return { argvPath: inputPath }
  }
  try {
    const info = await stat(resolvedPath)
    if (info.isDirectory()) return { targetCwd: resolvedPath }
    return { argvPath: inputPath }
  } catch {
    return { argvPath: inputPath }
  }
}

/**
 * Build the fixed `rg --files` argv for one `glob` call. Every
 * model-controlled value ({@link GlobInput.pattern}, {@link GlobInput.path})
 * is a plain argv element — no shell layer exists, so no quoting applies; the
 * search root rides behind `--` so a leading-dash path can never be parsed as
 * a flag. `--sort=modified` orders by modification time, `--hidden` searches
 * hidden files while `.gitignore`/`.ignore` rules are respected by default
 * unless `noIgnore` is true (`--no-ignore`), and {@link GLOB_VCS_EXCLUDES} keeps
 * VCS metadata out. Fixed-depth relative patterns also receive a conservative
 * `--max-depth=<N>` bound via {@link deriveGlobMaxDepth} so ripgrep stops
 * descending past the pattern's maximum depth. Simple directory prefixes prune
 * unrelated subtrees through directory-name globs without changing the search
 * root, path separators, or symlink handling. The last matching glob wins. A
 * fixed 8 KiB budget bounds added argv bytes; larger additions retain the
 * original traversal, since even linear growth can exceed command-line limits.
 *
 * @param input - the validated arguments.
 * @returns the complete ripgrep argument vector (excluding the binary itself).
 */
export function buildGlobCommand(input: GlobInput): string[] {
  const directories = input.pattern.split('/').slice(0, -1)
  const pruning: string[] = []
  // Only enable directory-glob pruning when noIgnore=true; a positive --glob=dir/
  // overrides .gitignore in ripgrep and would otherwise re-include ignored subtrees.
  if (input.noIgnore === true && input.path === undefined && directories.length > 0
    && directories.every(part => /^[\w .-]+$/.test(part) && part !== '.' && part !== '..' && !GLOB_VCS_EXCLUDES.includes(part))) {
    // Trailing slashes admit directories only, never files with the same names.
    const directoryGlob = `--glob={${[...new Set(directories)].join(',')}}/`
    if (directoryGlob.length + '--glob=!**'.length + 2 <= 8 * 1024) {
      pruning.push('--glob=!**', directoryGlob)
    }
  }
  // Skip a catch-all positive --glob=**/* or --glob=** when ignoring is enabled: in ripgrep,
  // an explicit positive glob overrides directory .gitignore rules and surfaces ignored subtrees.
  const omitCatchAllGlob = input.noIgnore !== true && (input.pattern === '**/*' || input.pattern === '**')
  const maxDepth = deriveGlobMaxDepth(input.pattern)
  const parts = [
    '--files',
    ...pruning,
    ...omitCatchAllGlob ? [] : [`--glob=${input.pattern}`],
    ...maxDepth !== undefined ? [`--max-depth=${maxDepth}`] : [],
    '--sort=modified',
    // Honor .gitignore even when the workspace is a bare directory with no .git/ root.
    ...input.noIgnore === true ? ['--no-ignore'] : ['--no-require-git'],
    '--hidden',
    // Two negated globs per VCS name: the bare form prunes the directory
    // during traversal; the /** form still excludes the contents when the
    // search root is AT or INSIDE the directory (where the bare form,
    // matched against root-prefixed paths, never fires).
    ...GLOB_VCS_EXCLUDES.flatMap(name => [
      `--glob=!**/${name}`,
      `--glob=!**/${name}/**`,
    ]),
  ]
  if (input.path !== undefined) parts.push('--', input.path)
  return parts
}

/**
 * The inline page of a capped `glob` result, plus how much of the complete
 * result's top level it reaches.
 */
export interface GlobSample {
  /** Paths to show inline: grouped by top-level entry, modification-time ordered within each group. */
  items: string[]
  /** Distinct top-level entries the shown paths reach. */
  shown: number
  /** Distinct top-level entries across the complete result. */
  total: number
}

/** Remove the displayed search-root prefix before choosing a top-level group. */
function relativeToSearchRoot(path: string, root: string): string {
  if (root === '.') return path.startsWith(`.${sep}`) ? path.slice(2) : path
  let rootEnd = root.length
  while (rootEnd > 0 && root[rootEnd - 1] === sep) rootEnd -= 1
  const trimmedRoot = root.slice(0, rootEnd)
  if (trimmedRoot.length === 0) return stripLeadingSeparators(path)
  if (path === trimmedRoot) return ''
  if (path.startsWith(`${trimmedRoot}${sep}`)) {
    return path.slice(trimmedRoot.length + 1)
  }
  return path
}

/** Strip only separators recognized by the execution platform. */
function stripLeadingSeparators(path: string): string {
  let start = 0
  while (path[start] === sep) start += 1
  return path.slice(start)
}

/**
 * The leading path segment of one display path — the top-level entry, relative
 * to the search root, that the path sits under. A path with no separator is its
 * own top-level entry. Leading separators are stripped first so an absolute path
 * (one outside the workdir, which {@link toWorkdirRelative} leaves untouched)
 * groups by its first real name instead of collapsing every such path into one
 * empty group.
 */
function topLevelSegment(path: string): string {
  const trimmed = stripLeadingSeparators(path)
  const cut = trimmed.indexOf(sep)
  return cut === -1 ? trimmed : trimmed.slice(0, cut)
}

/**
 * Choose the inline page of an over-cap result by round-robin across the
 * complete result's top-level entries, instead of taking its head.
 *
 * Every top-level entry receives a slot before any receives a second; exhausted
 * groups drop out. Group order and order within each group follow `paths`, so a
 * flat result reproduces the modification-time head.
 *
 * @param paths - the complete result, in ripgrep's modification-time order.
 * @param maxItems - how many paths the page may hold; the caller has already established it is smaller than `paths`.
 * @param root - the search root in the same display-path space as `paths`.
 * @returns the page grouped by top-level entry, with the shown/total top-level spread.
 */
export function sampleAcrossTopLevel(paths: readonly string[], maxItems: number, root = '.'): GlobSample {
  type ActiveGroup = { key: string; items: string[]; index: number; current: string }
  const groups = new Map<string, string[]>()
  let active: ActiveGroup[] = []
  for (const path of paths) {
    const key = topLevelSegment(relativeToSearchRoot(path, root))
    const group = groups.get(key)
    if (group === undefined) {
      const items = [path]
      groups.set(key, items)
      active.push({ key, items, index: 0, current: path })
    } else {
      group.push(path)
    }
  }
  const taken = new Map<string, string[]>()
  let count = 0
  while (active.length > 0 && count < maxItems) {
    const nextActive: ActiveGroup[] = []
    for (const { key, items, index, current } of active) {
      if (count >= maxItems) break
      count += 1
      const bucket = taken.get(key)
      if (bucket === undefined) taken.set(key, [current])
      else bucket.push(current)
      const nextIndex = index + 1
      const nextPath = items[nextIndex]
      if (nextPath !== undefined) nextActive.push({ key, items, index: nextIndex, current: nextPath })
    }
    active = nextActive
  }
  return { items: [...taken.values()].flat(), shown: taken.size, total: groups.size }
}

/**
 * Format a capped sampled page and its complete-result recovery path. A flat
 * result keeps the plain footer because its sample is the modification-time head.
 *
 * @param sample - the inline page and its top-level spread.
 * @param seen - how many paths the complete result holds; always more than the page.
 * @param spillRef - the saved complete-result reference, or `undefined` when unsaved.
 * @returns the model-facing text.
 */
export function formatGlobOutput(sample: GlobSample, seen: number, spillRef: SpillRef | undefined): string {
  const basis = sample.total === seen
    ? '.'
    : `, sampled across ${sample.shown} of the ${sample.total} top-level entries this pattern matched instead of taken in modification-time order.`
      + (sample.shown < sample.total ? ' Narrow path to inspect a specific subtree.' : '')
  return formatGlobPage(sample.items, seen, spillRef, basis)
}

/** Format one bounded page and the recovery path for its complete sorted result. */
function formatGlobPage(items: readonly string[], seen: number, spillRef: SpillRef | undefined, basis: string): string {
  const body = items.join('\n')
  const recovery = spillRef !== undefined
    ? `Full sorted result stored at: ${spillRef.locator}. ${spillRef.retrievalHint}`
    : 'The complete result could not be saved; narrow pattern or path to see more.'
  return `${body}\n\n(Showing ${items.length} of ${seen} paths${basis} ${recovery})`
}

/** Bound and format one canonical path list for the Native surface relative to its search root. */
function renderGlobPaths(paths: string[], caps: GlobToolCaps, root: string, spillRef?: SpillRef, rawTruncated = false): string {
  if (paths.length === 0) {
    return rawTruncated
      ? `(Raw ripgrep output reached the ${caps.rawOutputMaxBytes}-byte cap and was stopped early before a complete path could be captured; narrow pattern or path and retry.)`
      : 'No files found'
  }
  const rawNotice = rawTruncated
    ? `\n\n(Raw ripgrep output reached the ${caps.rawOutputMaxBytes}-byte cap and was stopped early; results are incomplete. Narrow pattern or path to see more.)`
    : ''
  // A result that fits is shown whole, untouched: modification-time order is the
  // tool's contract, and over a complete result it is what answers age questions.
  if (paths.length <= caps.maxResults) return `${paths.join('\n')}${rawNotice}`
  if (!caps.sampleOverCapGlobResults) {
    return `${formatGlobPage(paths.slice(0, caps.maxResults), paths.length, spillRef, '.')}${rawNotice}`
  }
  return `${formatGlobOutput(sampleAcrossTopLevel(paths, caps.maxResults, root), paths.length, spillRef)}${rawNotice}`
}

/**
 * The inline page of paths a completed `glob` card shows, computed the SAME way
 * {@link renderGlobPaths} computes its model-facing page so the card and the text
 * agree on which paths survived the cap. A result within the cap is shown whole;
 * an over-cap result is either the modification-time head or the top-level sample,
 * matching the deployment's `sampleOverCapGlobResults`.
 *
 * @param paths - the complete discovered path list, in modification-time order.
 * @param caps - the resolved glob caps (the inline cap and the sampling switch).
 * @param root - the search root in the same display-path space as `paths`.
 * @returns the inline page and whether the complete result was capped.
 */
function globCardPage(paths: string[], caps: GlobToolCaps, root: string): { items: string[]; truncated: boolean } {
  if (paths.length <= caps.maxResults) return { items: paths, truncated: false }
  if (!caps.sampleOverCapGlobResults) return { items: paths.slice(0, caps.maxResults), truncated: true }
  return { items: sampleAcrossTopLevel(paths, caps.maxResults, root).items, truncated: true }
}

/**
 * Pending-call presentation: a search card titled by the pattern (and root).
 *
 * @param args - the raw tool arguments; `pattern` and `path` feed the title.
 * @returns the generic card view (`kind: 'search'`) shown while the call runs.
 */
export function presentGlobCall(args: { pattern: string; path?: string }): GenericCallView {
  const where = args.path !== undefined ? ` in ${args.path}` : ''
  return { card: 'generic', title: `Glob ${args.pattern}${where}`, kind: 'search', rawInput: args.pattern }
}

/**
 * Completed-call presentation: the search card projected from the result's
 * `presentationMeta` (the discovered path list, with the truncation signal). A UI
 * without a search card falls back to the raw `tool/result` content, so the view
 * carries no result text of its own. Malformed or absent metadata (an obsolete or
 * hand-edited replayed log) falls back to the generic card.
 *
 * @param _args - the raw tool arguments; unused, the view derives from the result.
 * @param result - the final model-facing tool result carrying the projected metadata.
 * @returns the search card view, or `undefined` for the generic fallback.
 */
export function presentGlobResult(_args: { pattern: string; path?: string }, result: ToolResult): SearchResultView | undefined {
  if (result.isError) return undefined
  const view = searchViewFromMeta(result.meta)
  if (view === undefined || view.shape !== 'paths') return undefined
  return view
}

/**
 * Register the `glob` tool and its scope-aware system-prompt guidance.
 *
 * @param ctx - the plugin context; registrations are effects scoped to it, and
 *   execution uses its `subprocess` service.
 * @param caps - the deployment's resolved glob caps (plugin config after defaulting).
 */
export function applyGlobTool(ctx: Context, caps: GlobToolCaps): void {
  ctx.systemPrompt.section({
    name: 'tool:glob',
    order: ctx.systemPrompt.getSectionOrder('TOOL_GLOB'),
    text: ({ scope }) => ctx.tools.get('glob', scope) === undefined
      ? ''
      : 'Use the glob tool — not shell find — to discover files by path pattern.',
    retirement: 'The glob tool is no longer available. Its guidance no longer applies.',
  })

  const overCapDescription = caps.sampleOverCapGlobResults ? 'is sampled across top-level entries' : 'keeps the first paths'
  const tool = defineTool({
    name: 'glob',
    description: 'Find files, not directories, whose paths match a glob pattern, including hidden files (respects .gitignore by default; set noIgnore=true to include ignored files). '
      + `Returns up to ${caps.maxResults} paths in modification-time order; a larger result ${overCapDescription} `
      + 'and reports where the complete list was saved.',
    parameters: {
      pattern: {
        type: 'string',
        required: true,
        description: 'Glob pattern to match file paths against (e.g. "**/*.ts", "src/**/*.test.js"). '
          + 'A pattern with no "/" matches the basename at any depth, so "*" and "*.ts" both search the whole tree; include a separator to anchor the depth.',
      },
      path: { type: 'string', description: 'Directory to search in. Defaults to the session workspace; a relative path resolves against it.' },
      noIgnore: { type: 'boolean', description: 'Set true to include files ignored by .gitignore or .ignore rules (defaults to false).' },
    },
    timeoutMs: caps.timeoutMs,
    // Path listing records no file observation; over-cap spilling runs in model-ordered post-execute.
    isConcurrencySafe: () => true,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root: { type: 'string', required: true },
          paths: { type: 'array', required: true, items: { type: 'string' } },
          rawTruncated: { type: 'boolean' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderGlobPaths(value.paths, caps, value.root, undefined, value.rawTruncated) }],
      presentationMeta: (_args, value) => {
        const page = globCardPage(value.paths, caps, value.root)
        return globSearchMeta({
          items: page.items,
          truncated: page.truncated || Boolean(value.rawTruncated),
          seen: value.paths.length,
        }, caps.maxMetaBytes)
      },
    },
    async execute(args, exec) {
      const input = parseGlobArgs(args)
      if (exec.signal.aborted) {
        throw new SearchError('glob was aborted before completion (tool timeout or caller cancellation)', 'SEARCH_ABORTED')
      }
      const workdir = exec.agent === undefined
        ? process.cwd()
        : await ctx.workingDirectory.ensure(exec.agent, exec.signal)
      const target = await resolveGlobSearchTarget(input.path, workdir)
      const argv = buildGlobCommand({
        pattern: input.pattern,
        ...target.argvPath !== undefined ? { path: target.argvPath } : {},
        ...input.noIgnore !== undefined ? { noIgnore: input.noIgnore } : {},
      })
      const run = await runRipgrep(
        ctx,
        exec,
        'glob',
        argv,
        caps.rawOutputMaxBytes,
        caps.graceMs,
        caps.stderrMaxBytes,
        { workdir, ...target.targetCwd !== undefined ? { cwd: target.targetCwd } : {} },
      )
      const root = input.path === undefined
        ? '.'
        : toWorkdirRelative(target.targetCwd ?? input.path, run.workdir)
      if (run.noMatches) return { root, paths: [] }

      const all: string[] = []
      for (const line of run.stdout.split('\n')) {
        if (line.length === 0) continue
        const candidate = target.targetCwd !== undefined && !isAbsolute(line)
          ? join(target.targetCwd, line)
          : line
        const displayPath = toWorkdirRelative(candidate, run.workdir)
        all.push(displayPath)
      }
      return { root, paths: all, ...run.rawTruncated ? { rawTruncated: true } : {} }
    },
    presentCall: presentGlobCall,
    presentResult: presentGlobResult,
  })
  ctx.tools.register(tool)

  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next()
    const value = acceptedDirectCallValue(
      ctx,
      tool,
      exec,
      result,
      decision,
    ) as { root: string; paths: string[]; rawTruncated?: boolean } | undefined
    if (value === undefined) return decision
    const paths = value.paths
    if (paths.length <= caps.maxResults) return decision
    const spillRef = await trySaveFormattedResult(ctx, exec, 'glob-results.txt', paths.join('\n'))
    return {
      kind: 'accept',
      content: [{ type: 'text', text: renderGlobPaths(paths, caps, value.root, spillRef, value.rawTruncated) }],
      ...decision.additionalContexts !== undefined ? { additionalContexts: decision.additionalContexts } : {},
    }
  })
}
