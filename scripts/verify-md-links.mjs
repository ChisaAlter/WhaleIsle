#!/usr/bin/env node
// Gate: relative markdown links resolve — file existence plus `#fragment`
// anchors against GitHub-style heading slugs. Scope: docs/**, root *.md,
// .github/*.md, .cursor/rules/*.mdc, and maintenance skills.
import { join, dirname } from 'node:path'
import { existsSync, readdirSync } from 'node:fs'
import { repoRoot, runGate, fail, walk, isMain, read } from './lib/gate.mjs'

const SCOPE_DIRS = ['docs', '.github', '.cursor/rules', '.devin/skills/dshd-maintenance', '.devin/skills/dshd-checks']
const LINK = /!?\[[^\]]*\]\(([^)\s]+)\)/g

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
export function collect(root) {
  /** @type {string[]} */
  const violations = []
  /** @type {string[]} */
  const files = []
  for (const d of SCOPE_DIRS) {
    for (const p of walk(join(root, d))) {
      if (p.endsWith('.md') || p.endsWith('.mdc')) files.push(p)
    }
  }
  for (const f of readdirSync(root)) if (f.endsWith('.md')) files.push(join(root, f))

  for (const p of files) {
    const rel = p.slice(root.length + 1).replace(/\\/g, '/')
    const rawDoc = read(p)
    const text = stripFencesAndComments(rawDoc)
    const selfAnchors = anchorsOf(rawDoc)
    for (const m of text.matchAll(LINK)) {
      const raw = m[1].replace(/<|>/g, '')
      if (/^[a-z]+:/i.test(raw) || raw.startsWith('//')) continue
      const [target, frag] = raw.split('#')
      if (target === '') {
        if (frag && !selfAnchors.has(slugify(decodeURIComponent(frag)))) {
          fail(violations, rel, `dead same-file anchor #${frag}`)
        }
        continue
      }
      const dest = join(dirname(p), decodeURIComponent(target))
      if (!existsSync(dest)) {
        fail(violations, rel, `dead link ${raw}`)
        continue
      }
      if (frag && (target.endsWith('.md') || target.endsWith('.mdc'))) {
        const anchors = anchorsOf(read(dest))
        if (!anchors.has(slugify(decodeURIComponent(frag)))) {
          fail(violations, rel, `dead anchor ${raw}`)
        }
      }
    }
  }
  return violations
}

if (isMain(import.meta.url)) {
  runGate('verify-md-links', collect, repoRoot())
}
