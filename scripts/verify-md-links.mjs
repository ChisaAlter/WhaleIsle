#!/usr/bin/env node
// Gate: relative markdown links resolve — file existence plus `#fragment`
// anchors against GitHub-style heading slugs. Scope: docs/**, root *.md,
// .github/*.md, .cursor/rules/*.mdc, and component/QA docs.
import { join, dirname, relative, resolve, sep, isAbsolute } from 'node:path'
import { existsSync, readdirSync } from 'node:fs'
import { repoRoot, runGate, fail, walk, isMain, read } from './lib/gate.mjs'

const SCOPE_DIRS = ['docs', '.github', '.cursor/rules', '.devin', 'tools/mobile-web-qa']
const SCOPE_FILES = ['mobile/README.md', 'prototypes/boot-page/README.md', 'src/whale-ui/README.md']
const LINK = /!?\[[^\]]*\]\(([^)\s]+)\)/g
const VENDOR_HOST_ROOT_RE = /^(?:docs|\.devin|\.cursor)(?:\/|$)/
const VENDOR_BACKTICK_HOST_PATH_RE = /`((?:docs\/(?:features|handbook|maintenance)\/[A-Za-z0-9_./-]+\.md|docs\/(?:design-language|motion)\.md|\.devin\/skills\/[A-Za-z0-9_./-]+\.md|\.cursor\/rules\/[A-Za-z0-9_./-]+\.mdc)(?:#[^`\s]+)?)`/g
const EXTRA_VENDOR_BACKTICK_FILES = [
  'vendor/README.md',
  'vendor/deepseek-harness/packages/client/ui-primitives/README.md',
  'vendor/deepseek-harness/packages/client/ui-primitives/README.zh.md',
  'vendor/dsh-usage-panel/docs/billing-development-plan.md',
]

/** @param {string} heading */
function slugify(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-')
}

/** @param {string} text */
function anchorsOf(text) {
  /** @type {Set<string>} */
  const set = new Set()
  for (const line of text.split('\n')) {
    const m = line.match(/^#{1,6}\s+(.+?)\s*#*$/)
    if (m) set.add(slugify(m[1]))
  }
  return set
}

/** @param {string} text */
function stripFencesAndComments(text) {
  return text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/`[^`\n]*`/g, ' ')
}

/**
 * @param {string} root
 * @returns {string[]}
 */
function collectMarkdownFiles(root) {
  /** @type {string[]} */
  const files = []
  for (const d of SCOPE_DIRS) {
    for (const p of walk(join(root, d))) {
      if (p.endsWith('.md') || p.endsWith('.mdc')) files.push(p)
    }
  }
  for (const relFile of SCOPE_FILES) {
    const full = join(root, relFile)
    if (existsSync(full)) files.push(full)
  }
  for (const f of readdirSync(root)) if (f.endsWith('.md')) files.push(join(root, f))
  return files
}

/**
 * Collects vendor docs whose relative links into the host repo must keep resolving.
 * @param {string} root
 * @returns {string[]}
 */
function collectVendorHostLinkFiles(root) {
  const vendorDir = join(root, 'vendor')
  if (!existsSync(vendorDir)) return []
  /** @type {Set<string>} */
  const files = new Set()
  for (const entry of readdirSync(vendorDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name === '.git') continue
    for (const name of ['AGENTS.md', 'CLAUDE.md', 'DESKTOP-FORK.md']) {
      const full = join(vendorDir, entry.name, name)
      if (existsSync(full)) files.add(full)
    }
  }
  for (const p of walk(join(vendorDir, 'deepseek-harness/.agents'))) {
    const relPath = relative(root, p).split(sep).join('/')
    if (relPath.includes('/node_modules/') || relPath.includes('/.git/')) continue
    if (p.endsWith('.md') || p.endsWith('.mdc')) files.add(p)
  }
  const uiChatReadme = join(vendorDir, 'deepseek-harness/packages/client/ui-chat/README.md')
  if (existsSync(uiChatReadme)) files.add(uiChatReadme)
  return [...files]
}

/** @param {string} p */
function isAbsoluteOrDrivePath(p) {
  return isAbsolute(p) || /^[a-zA-Z]:/.test(p) || p.startsWith('\\')
}

/** @param {string} value @returns {string | null} */
function safeDecodeUriComponent(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

/**
 * Splits a raw Markdown link target into pathname (without `?query`) and optional `#fragment`.
 * @param {string} raw
 * @returns {{ target: string, frag: string }}
 */
export function splitMarkdownLink(raw) {
  const hashIdx = raw.indexOf('#')
  const beforeHash = hashIdx === -1 ? raw : raw.slice(0, hashIdx)
  const frag = hashIdx === -1 ? '' : raw.slice(hashIdx + 1)
  const queryIdx = beforeHash.indexOf('?')
  const target = queryIdx === -1 ? beforeHash : beforeHash.slice(0, queryIdx)
  return { target, frag }
}

/**
 * @param {string} destRel
 * @param {boolean} escapedRoot
 */
function isVendorInternalOrOut(destRel, escapedRoot) {
  return !destRel || destRel === 'vendor' || destRel.startsWith('vendor/') || escapedRoot
}

/**
 * Collects vendor docs whose inline backtick host references must keep resolving.
 * @param {string} root
 * @param {string[]} vendorHostFiles
 * @returns {string[]}
 */
function collectVendorBacktickFiles(root, vendorHostFiles) {
  /** @type {Set<string>} */
  const files = new Set(vendorHostFiles)
  for (const relPath of EXTRA_VENDOR_BACKTICK_FILES) {
    const full = join(root, relPath)
    if (existsSync(full)) files.add(full)
  }
  return [...files]
}

/**
 * Decodes valid `%XX` runs best-effort while flagging malformed percent sequences.
 * Valid ASCII bytes inside broken sequences are decoded so path structure still normalizes cleanly.
 * @param {string} value
 * @returns {{ decoded: string, malformed: boolean }}
 */
function decodePathBestEffort(value) {
  let malformed = false
  const decoded = value.replace(/(?:%[0-9a-fA-F]{2})+|%/g, (seq) => {
    try {
      return decodeURIComponent(seq)
    } catch {
      malformed = true
      return seq.replace(/%[0-7][0-9a-fA-F]/g, (hex) => String.fromCharCode(Number.parseInt(hex.slice(1), 16)))
    }
  })
  return { decoded, malformed }
}

/**
 * Resolves a relative or repo-root Markdown link target; returns null when out of scope.
 * @param {string} root
 * @param {string} filePath
 * @param {string} target
 * @param {boolean} vendorHostOnly
 * @returns {{ dest: string, escapedRoot: boolean } | null}
 */
export function resolveMarkdownTarget(root, filePath, target, vendorHostOnly) {
  const normalizedRoot = resolve(root)
  const { decoded: decodedTarget, malformed } = decodePathBestEffort(target)
  const rootRelative = decodedTarget.startsWith('/')
  const rootSubpath = rootRelative ? decodedTarget.slice(1) : ''
  if (vendorHostOnly && rootRelative && !VENDOR_HOST_ROOT_RE.test(rootSubpath)) return null
  if (rootRelative && isAbsoluteOrDrivePath(rootSubpath)) {
    return { dest: '', escapedRoot: true }
  }
  const dest = rootRelative
    ? resolve(normalizedRoot, rootSubpath)
    : resolve(dirname(filePath), decodedTarget)
  const destRel = relative(normalizedRoot, dest).split(sep).join('/')
  const escapedRoot = destRel === '..' || destRel.startsWith('../') || isAbsoluteOrDrivePath(destRel)
  if (vendorHostOnly && isVendorInternalOrOut(destRel, escapedRoot)) return null
  if (malformed) return { dest: '', escapedRoot: true }
  return { dest, escapedRoot }
}

/**
 * @param {string} root
 * @param {string} filePath
 * @param {string[]} violations
 */
function checkVendorBacktickHostPaths(root, filePath, violations) {
  const relPath = relative(root, filePath).split(sep).join('/')
  const normalizedRoot = resolve(root)
  const stripped = read(filePath).replace(/```[\s\S]*?```/g, '').replace(/<!--[\s\S]*?-->/g, '')
  for (const m of stripped.matchAll(VENDOR_BACKTICK_HOST_PATH_RE)) {
    const raw = m[1]
    const { target, frag } = splitMarkdownLink(raw)
    if (isAbsoluteOrDrivePath(target) || target.split('/').some((seg) => !seg || seg === '.' || seg === '..')) {
      fail(violations, relPath, `dead host doc reference ${raw}`)
      continue
    }
    const dest = resolve(normalizedRoot, target)
    if (!existsSync(dest)) {
      fail(violations, relPath, `dead host doc reference ${raw}`)
      continue
    }
    if (frag) {
      const decodedFrag = safeDecodeUriComponent(frag)
      if (decodedFrag === null || !anchorsOf(read(dest)).has(slugify(decodedFrag))) {
        fail(violations, relPath, `dead host doc reference ${raw}`)
      }
    }
  }
}

/**
 * @param {string} root
 * @param {string} filePath
 * @param {boolean} vendorHostOnly
 * @param {string[]} violations
 */
function checkFileLinks(root, filePath, vendorHostOnly, violations) {
  const relPath = relative(root, filePath).split(sep).join('/')
  const rawDoc = read(filePath)
  const text = stripFencesAndComments(rawDoc)
  const selfAnchors = anchorsOf(rawDoc)
  for (const m of text.matchAll(LINK)) {
    const raw = m[1].replace(/<|>/g, '')
    if (/^[a-z]+:/i.test(raw) || raw.startsWith('//')) continue
    const { target, frag } = splitMarkdownLink(raw)
    if (target === '') {
      if (!vendorHostOnly && frag) {
        const decodedFrag = safeDecodeUriComponent(frag)
        if (decodedFrag === null || !selfAnchors.has(slugify(decodedFrag))) {
          fail(violations, relPath, `dead same-file anchor #${frag}`)
        }
      }
      continue
    }
    const resolved = resolveMarkdownTarget(root, filePath, target, vendorHostOnly)
    if (!resolved) continue
    if (resolved.escapedRoot || !existsSync(resolved.dest)) {
      fail(violations, relPath, `dead link ${raw}`)
      continue
    }
    if (frag && (resolved.dest.endsWith('.md') || resolved.dest.endsWith('.mdc'))) {
      const decodedFrag = safeDecodeUriComponent(frag)
      const anchors = anchorsOf(read(resolved.dest))
      if (decodedFrag === null || !anchors.has(slugify(decodedFrag))) {
        fail(violations, relPath, `dead anchor ${raw}`)
      }
    }
  }
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function collect(root) {
  /** @type {string[]} */
  const violations = []
  for (const p of collectMarkdownFiles(root)) {
    checkFileLinks(root, p, false, violations)
  }
  const vendorHostFiles = collectVendorHostLinkFiles(root)
  for (const p of vendorHostFiles) {
    checkFileLinks(root, p, true, violations)
  }
  for (const p of collectVendorBacktickFiles(root, vendorHostFiles)) {
    checkVendorBacktickHostPaths(root, p, violations)
  }
  return violations
}

if (isMain(import.meta.url)) {
  runGate('verify-md-links', collect, repoRoot())
}
