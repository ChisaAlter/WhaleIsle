#!/usr/bin/env node
// Project-level guards relying on installed workspace dependencies (`yaml`, `knip`):
// 1. Only global .cursor/rules allow alwaysApply: true (parsed as full YAML); rule links resolve.
// 2. Every relative src/renderer/*.js script in renderer HTML is accepted by real knip.json rules.
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseDocument } from 'yaml';
import * as knipPkg from 'knip';
import { createOptions as createKnipOptions } from 'knip/session';
import { repoRoot, fail, walk, rel, isMain, read } from './lib/gate.mjs';
import { resolveMarkdownTarget, splitMarkdownLink } from './verify-md-links.mjs';

const localRequire = createRequire(import.meta.url);
const { withOwnedTempDir } = localRequire('../src/shared/fs-safe.js');
const { HTML_ENTITIES } = /** @type {{ HTML_ENTITIES: Record<string, string> }} */ (
  localRequire('@xmldom/xmldom/lib/entities')
);
const isPicomatch = /** @type {{ isMatch: (input: string, pattern: string | string[]) => boolean }} */ (
  localRequire('picomatch')
).isMatch;
/** @type {(options: Awaited<ReturnType<typeof createKnipOptions>>) => Promise<import('knip/session').Results>} */
const runKnip = /** @type {{ main: (options: Awaited<ReturnType<typeof createKnipOptions>>) => Promise<import('knip/session').Results> }} */ (
  /** @type {unknown} */ (knipPkg)
).main;

/** @type {Set<string>} */
const GLOBAL_CURSOR_RULES = new Set();
const LINK_RE = /!?\[[^\]]*\]\(([^)\s]+)\)/g;
const RAW_HTML_TAGS = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'xmp', 'iframe', 'noembed', 'noframes']);
const HTML_WS_RE = /[ \t\n\f\r]/;
const WINDOWS_ILLEGAL_REL_PATH_RE = /[<>:"\\|?*\x00-\x1f]/;

/** @param {string} relPath @returns {boolean} */
function hasUnsafeRelSegments(relPath) {
  if (WINDOWS_ILLEGAL_REL_PATH_RE.test(relPath) || /^[a-zA-Z]:/.test(relPath)) return true;
  return relPath.split('/').some((seg) => !seg || seg === '.' || seg === '..');
}

/** @param {string} rootDir @param {string} targetPath @returns {boolean} */
function isContainedChildPath(rootDir, targetPath) {
  const relPath = relative(rootDir, targetPath).split(sep).join('/');
  return Boolean(relPath) && relPath !== '..' && !relPath.startsWith('../') && !isAbsolute(relPath) && !/^[a-zA-Z]:/.test(relPath);
}

/** @param {string} text @returns {string} */
function stripFencesAndCode(text) {
  return text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/`[^`\n]*`/g, ' ');
}

/** @param {string} rawText @returns {string} */
function cursorFrontmatter(rawText) {
  const lines = rawText.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0] !== '---') return '';
  const end = lines.indexOf('---', 1);
  return end === -1 ? '' : lines.slice(1, end).join('\n');
}

/**
 * @param {string} rawText
 * @param {string} r
 * @param {string[]} violations
 */
function checkCursorFrontmatter(rawText, r, violations) {
  const fm = cursorFrontmatter(rawText);
  if (!fm.trim()) return;
  const doc = parseDocument(fm);
  if (doc.errors.length > 0) {
    fail(violations, r, `invalid YAML frontmatter: ${doc.errors[0].message.split('\n')[0]}`);
    return;
  }
  const data = doc.toJS();
  if (data && typeof data === 'object' && !Array.isArray(data) && data.alwaysApply === true && !GLOBAL_CURSOR_RULES.has(r)) {
    fail(violations, r, 'feature cursor rule must not set alwaysApply: true; scope it with globs instead');
  }
}

/**
 * @param {string} root
 * @param {string[]} violations
 */
function checkCursorRules(root, violations) {
  for (const p of walk(join(root, '.cursor/rules'))) {
    if (!p.endsWith('.mdc')) continue;
    const r = rel(root, p);
    const rawText = read(p);
    checkCursorFrontmatter(rawText, r, violations);
    const clean = stripFencesAndCode(rawText);
    for (const m of clean.matchAll(LINK_RE)) {
      const raw = m[1].replace(/<|>/g, '');
      if (/^[a-z]+:/i.test(raw) || raw.startsWith('//')) continue;
      const { target } = splitMarkdownLink(raw);
      if (!target) continue;
      const resolved = resolveMarkdownTarget(root, p, target, false);
      if (!resolved || resolved.escapedRoot || !existsSync(resolved.dest)) {
        fail(violations, r, `dead link ${m[1]}`);
      }
    }
  }
}

/** @param {string} r @returns {boolean} */
function isIgnoredDesignAsset(r) {
  return r.includes('/node_modules/')
    || r.startsWith('src/renderer/openui/')
    || r.startsWith('src/renderer/pet-live2d/ort/')
    || r === 'src/renderer/welcome/welcome.js'
    || r === 'src/renderer/pet-live2d/anime4k.js';
}

/** @param {string} text @returns {string} */
function stripHtmlAsciiWs(text) {
  return text.replace(/^[ \t\n\f\r]+|[ \t\n\f\r]+$/g, '');
}

// WHATWG §13.5 legacy semicolonless entities (ASCII subset + ISO-8859-1 U+00A0..U+00FF).
const LEGACY_HTML_ENTITIES = new Set([
  'AMP', 'amp', 'GT', 'gt', 'LT', 'lt', 'QUOT', 'quot',
  'COPY', 'copy', 'REG', 'reg',
  'AElig', 'Aacute', 'Acirc', 'Agrave', 'Aring', 'Atilde', 'Auml', 'Ccedil',
  'ETH', 'Eacute', 'Ecirc', 'Egrave', 'Euml', 'Iacute', 'Icirc', 'Igrave',
  'Iuml', 'Ntilde', 'Oacute', 'Ocirc', 'Ograve', 'Oslash', 'Otilde', 'Ouml',
  'THORN', 'Uacute', 'Ucirc', 'Ugrave', 'Uuml', 'Yacute',
  'aacute', 'acirc', 'acute', 'aelig', 'agrave', 'aring', 'atilde', 'auml',
  'brvbar', 'ccedil', 'cedil', 'cent', 'curren', 'deg', 'divide',
  'eacute', 'ecirc', 'egrave', 'eth', 'euml', 'frac12', 'frac14', 'frac34',
  'iacute', 'icirc', 'iexcl', 'igrave', 'iquest', 'iuml', 'laquo', 'macr',
  'micro', 'middot', 'nbsp', 'not', 'ntilde', 'oacute', 'ocirc', 'ograve',
  'ordf', 'ordm', 'oslash', 'otilde', 'ouml', 'para', 'plusmn', 'pound',
  'raquo', 'sect', 'shy', 'sup1', 'sup2', 'sup3', 'szlig', 'thorn', 'times',
  'uacute', 'ucirc', 'ugrave', 'uml', 'uuml', 'yacute', 'yen', 'yuml',
]);

// WHATWG §13.2.5.80 Windows-1252 C1 numeric reference replacements.
const HTML5_C1_MAP = new Map([
  [0x80, '\u20AC'], [0x82, '\u201A'], [0x83, '\u0192'], [0x84, '\u201E'],
  [0x85, '\u2026'], [0x86, '\u2020'], [0x87, '\u2021'], [0x88, '\u02C6'],
  [0x89, '\u2030'], [0x8A, '\u0160'], [0x8B, '\u2039'], [0x8C, '\u0152'],
  [0x8E, '\u017D'], [0x91, '\u2018'], [0x92, '\u2019'], [0x93, '\u201C'],
  [0x94, '\u201D'], [0x95, '\u2022'], [0x96, '\u2013'], [0x97, '\u2014'],
  [0x98, '\u02DC'], [0x99, '\u2122'], [0x9A, '\u0161'], [0x9B, '\u203A'],
  [0x9C, '\u0153'], [0x9E, '\u017E'], [0x9F, '\u0178'],
]);

/** @param {number} cp @returns {string} */
function decodeNumericCodePoint(cp) {
  if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '\uFFFD';
  return HTML5_C1_MAP.get(cp) ?? String.fromCodePoint(cp);
}

/** @param {string} text @returns {string} */
function decodeHtmlAttributeEntities(text) {
  if (!text.includes('&')) return text;
  return text.replace(/&(#x[0-9a-f]+;?|#\d+;?|[A-Za-z][A-Za-z0-9]*;?)/gi, (full, body, offset, src) => {
    const hasSemi = body.endsWith(';');
    const bare = hasSemi ? body.slice(0, -1) : body;
    if (bare[0] === '#') {
      const hex = bare[1] === 'x' || bare[1] === 'X';
      return decodeNumericCodePoint(Number.parseInt(bare.slice(hex ? 2 : 1), hex ? 16 : 10));
    }
    if (!hasSemi && (src[offset + full.length] === '=' || !LEGACY_HTML_ENTITIES.has(bare))) return full;
    return Object.hasOwn(HTML_ENTITIES, bare) ? HTML_ENTITIES[bare] : full;
  });
}

/**
 * @param {string} tagBody
 * @param {number} startPos
 * @returns {{ value: string, nextPos: number }}
 */
function readAttrValue(tagBody, startPos) {
  let pos = startPos;
  while (pos < tagBody.length && HTML_WS_RE.test(tagBody[pos])) pos += 1;
  if (tagBody[pos] !== '=') return { value: '', nextPos: pos };
  pos += 1;
  while (pos < tagBody.length && HTML_WS_RE.test(tagBody[pos])) pos += 1;
  const q = tagBody[pos];
  if (q === '"' || q === "'") {
    pos += 1;
    const valStart = pos;
    while (pos < tagBody.length && tagBody[pos] !== q) pos += 1;
    const value = tagBody.slice(valStart, pos);
    return { value, nextPos: pos < tagBody.length ? pos + 1 : pos };
  }
  const valStart = pos;
  while (pos < tagBody.length && tagBody[pos] !== '>' && !HTML_WS_RE.test(tagBody[pos])) pos += 1;
  return { value: tagBody.slice(valStart, pos), nextPos: pos };
}

/**
 * Reads the first matching attribute from an HTML open tag body (HTML5 duplicate-attribute rule).
 * @param {string} tagBody
 * @param {string} targetAttr
 * @returns {string | null}
 */
function readHtmlAttr(tagBody, targetAttr) {
  let pos = 0;
  while (pos < tagBody.length) {
    while (pos < tagBody.length && (tagBody[pos] === '/' || HTML_WS_RE.test(tagBody[pos]))) pos += 1;
    if (pos >= tagBody.length) break;
    const nameStart = pos;
    while (pos < tagBody.length && !/[=/>]/.test(tagBody[pos]) && !HTML_WS_RE.test(tagBody[pos])) pos += 1;
    const attrName = tagBody.slice(nameStart, pos).toLowerCase();
    const parsed = readAttrValue(tagBody, pos);
    pos = parsed.nextPos;
    if (attrName === targetAttr) return stripHtmlAsciiWs(decodeHtmlAttributeEntities(parsed.value));
  }
  return null;
}

/**
 * @param {string} html
 * @param {number} startPos
 * @returns {number}
 */
function findHtmlTagEnd(html, startPos) {
  let pos = startPos;
  let quote = '';
  while (pos < html.length) {
    const ch = html[pos];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return pos;
    }
    pos += 1;
  }
  return pos;
}

/**
 * @param {string} html
 * @param {number} closeTag
 * @param {string} tagName
 * @returns {number}
 */
function findRawTextClose(html, closeTag, tagName) {
  if (closeTag >= html.length) return html.length;
  const rest = html.slice(closeTag + 1);
  const closeRel = rest.search(new RegExp(`</${tagName}(?:[ \\t\\n\\f\\r/>]|$)`, 'i'));
  if (closeRel === -1) return html.length;
  const closeGt = html.indexOf('>', closeTag + 1 + closeRel + tagName.length + 2);
  return closeGt === -1 ? html.length : closeGt + 1;
}

/**
 * @param {string} html
 * @param {number} lt
 * @returns {string}
 */
function readHtmlOpenTagName(html, lt) {
  const first = html[lt + 1];
  if (!first || !/[a-z]/i.test(first)) return '';
  let end = lt + 2;
  while (end < html.length && !/[>/]/.test(html[end]) && !HTML_WS_RE.test(html[end])) end += 1;
  return html.slice(lt + 1, end).toLowerCase();
}

/**
 * @param {string} html
 * @param {number} lt
 * @returns {string}
 */
function readHtmlCloseTagName(html, lt) {
  if (html[lt + 1] !== '/' || !html[lt + 2] || !/[a-z]/i.test(html[lt + 2])) return '';
  let end = lt + 3;
  while (end < html.length && html[end] !== '>' && !HTML_WS_RE.test(html[end])) end += 1;
  return html.slice(lt + 2, end).toLowerCase();
}

/**
 * Parses CSP3 `base-uri` source lists per comma-separated policy (first `base-uri` wins per policy).
 * @param {string} content
 * @returns {string[][]}
 */
function parseCspBasePolicies(content) {
  /** @type {string[][]} */
  const policies = [];
  for (const policyText of content.split(',')) {
    for (const directive of policyText.split(';')) {
      const tokens = stripHtmlAsciiWs(directive).split(/[ \t\n\f\r]+/).filter(Boolean);
      if (tokens[0]?.toLowerCase() !== 'base-uri') continue;
      policies.push(tokens.slice(1));
      break;
    }
  }
  return policies;
}

/** @param {string} port @param {string} protocol @returns {string} */
function effectiveUrlPort(port, protocol) {
  if (port) return port;
  if (protocol === 'http:' || protocol === 'ws:') return '80';
  return protocol === 'https:' || protocol === 'wss:' ? '443' : '';
}

/** @param {string} hostPattern @param {string} candidateHost @returns {boolean} */
function matchCspHostExpr(hostPattern, candidateHost) {
  if (hostPattern === '*') return true;
  if (hostPattern.startsWith('*.')) {
    const suffix = hostPattern.slice(2);
    return candidateHost.endsWith(`.${suffix}`) && candidateHost.length > suffix.length + 1;
  }
  return candidateHost === hostPattern;
}

/** @param {string} expr @param {URL} candidate @param {URL} docUrl @returns {boolean} */
function matchCspHostPortPath(expr, candidate, docUrl) {
  const m = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*(?:\.[^/:?#]+)?|[^*/:?#]+)(?::(\d+|\*))?(\/[^?#]*)?$/i.exec(expr);
  if (!m) return false;
  const expScheme = m[1] ? `${m[1].toLowerCase()}:` : docUrl.protocol;
  const schemeOk = candidate.protocol === expScheme
    || (expScheme === 'http:' && candidate.protocol === 'https:')
    || (expScheme === 'ws:' && candidate.protocol === 'wss:');
  if (!schemeOk || !matchCspHostExpr(m[2].toLowerCase(), candidate.hostname)) return false;
  const expPort = m[3];
  if (expPort !== '*' && effectiveUrlPort(candidate.port, candidate.protocol) !== (expPort ?? effectiveUrlPort('', candidate.protocol))) {
    return false;
  }
  const pathPat = m[4] || '';
  if (!pathPat) return true;
  return pathPat.endsWith('/') ? candidate.pathname.startsWith(pathPat) : candidate.pathname === pathPat;
}

/** @param {string} expr @param {URL} candidate @param {URL} docUrl @returns {boolean} */
function matchCspSourceExpr(expr, candidate, docUrl) {
  const lower = expr.toLowerCase();
  if (lower === "'none'" || (lower.startsWith("'") && lower !== "'self'")) return false;
  if (lower === "'self'") return candidate.origin === docUrl.origin;
  if (lower === '*') return true;
  if (/^[a-z][a-z0-9+.-]*:$/.test(lower)) {
    return candidate.protocol === lower
      || (lower === 'http:' && candidate.protocol === 'https:')
      || (lower === 'ws:' && candidate.protocol === 'wss:');
  }
  return matchCspHostPortPath(expr, candidate, docUrl);
}

/**
 * @param {string} tagName
 * @param {string} attrBody
 * @param {{ hasBase: boolean, baseHref: string | null, baseCspPolicies: string[][], cspBasePolicies: string[][] }} state
 * @param {Array<{ src: string, baseHref: string | null, baseCspPolicies: string[][] }>} srcs
 */
function handleActiveHtmlTag(tagName, attrBody, state, srcs) {
  if (tagName === 'meta' && readHtmlAttr(attrBody, 'http-equiv')?.toLowerCase() === 'content-security-policy') {
    state.cspBasePolicies.push(...parseCspBasePolicies(readHtmlAttr(attrBody, 'content') ?? ''));
    return;
  }
  if (tagName === 'base' && !state.hasBase) {
    const href = readHtmlAttr(attrBody, 'href');
    if (href !== null) {
      state.hasBase = true;
      state.baseHref = href;
      state.baseCspPolicies = [...state.cspBasePolicies];
    }
    return;
  }
  if (tagName === 'script') {
    const src = readHtmlAttr(attrBody, 'src');
    if (src) srcs.push({ src, baseHref: state.baseHref, baseCspPolicies: state.baseCspPolicies });
  }
}

/** @param {string} html @returns {Array<{ src: string, baseHref: string | null, baseCspPolicies: string[][] }>} */
function extractScriptSrcs(html) {
  /** @type {Array<{ src: string, baseHref: string | null, baseCspPolicies: string[][] }>} */
  const srcs = [];
  /** @type {{ hasBase: boolean, baseHref: string | null, baseCspPolicies: string[][], cspBasePolicies: string[][] }} */
  const state = { hasBase: false, baseHref: null, baseCspPolicies: [], cspBasePolicies: [] };
  let templateDepth = 0;
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    const tagName = readHtmlOpenTagName(html, lt);
    if (tagName) {
      const nameEnd = lt + 1 + tagName.length;
      const closeTag = findHtmlTagEnd(html, nameEnd);
      if (tagName === 'template') templateDepth += 1;
      else if (templateDepth === 0) handleActiveHtmlTag(tagName, html.slice(nameEnd, closeTag), state, srcs);
      i = RAW_HTML_TAGS.has(tagName)
        ? findRawTextClose(html, closeTag, tagName)
        : (closeTag >= html.length ? html.length : closeTag + 1);
      continue;
    }
    if (readHtmlCloseTagName(html, lt) === 'template' && templateDepth > 0) templateDepth -= 1;
    if (/^<\/[a-z]|^<![a-z]/i.test(html.slice(lt, lt + 3))) {
      const closeTag = findHtmlTagEnd(html, lt + 2);
      i = closeTag >= html.length ? html.length : closeTag + 1;
      continue;
    }
    i = lt + 1;
  }
  return srcs;
}

/**
 * @param {URL} docUrl
 * @param {string | null} baseHref
 * @param {string[][]} baseCspPolicies
 * @returns {URL}
 */
function resolveEffectiveBaseUrl(docUrl, baseHref, baseCspPolicies) {
  if (baseHref === null) return docUrl;
  try {
    const candidate = new URL(baseHref, docUrl);
    if (candidate.protocol === 'data:' || candidate.protocol === 'javascript:') return docUrl;
    const allowed = baseCspPolicies.every((sources) => sources.some((expr) => matchCspSourceExpr(expr, candidate, docUrl)));
    return allowed ? candidate : docUrl;
  } catch {
    return docUrl;
  }
}

/**
 * Resolves a decoded `<script src>` value via WHATWG URL rules (honoring document `<base href>` & CSP `base-uri`).
 * @param {string} htmlRel
 * @param {string} rawSrc
 * @param {string | null} [baseHref]
 * @param {string[][]} [baseCspPolicies]
 * @returns {string}
 */
function resolveRendererScriptPath(htmlRel, rawSrc, baseHref = null, baseCspPolicies = []) {
  const trimmed = stripHtmlAsciiWs(rawSrc);
  if (!trimmed || trimmed.startsWith('/')) return '';
  try {
    const docUrl = new URL(`https://wisle.local/${htmlRel}`);
    const effectiveBase = resolveEffectiveBaseUrl(docUrl, baseHref, baseCspPolicies);
    if (effectiveBase.origin !== 'https://wisle.local') return '';
    const parsed = new URL(trimmed, effectiveBase);
    if (parsed.origin !== 'https://wisle.local') return '';
    return posix.normalize(decodeURIComponent(parsed.pathname.slice(1)));
  } catch {
    return '';
  }
}

/**
 * @param {string} root
 * @param {string[]} violations
 * @returns {Map<string, Array<{ htmlRel: string, rawSrc: string }>>}
 */
function collectRendererScriptRefs(root, violations) {
  /** @type {Map<string, Array<{ htmlRel: string, rawSrc: string }>>} */
  const refs = new Map();
  for (const p of walk(join(root, 'src/renderer'))) {
    const r = rel(root, p);
    if (!r.endsWith('.html') || isIgnoredDesignAsset(r)) continue;
    for (const { src, baseHref, baseCspPolicies } of extractScriptSrcs(read(p))) {
      const resolved = resolveRendererScriptPath(r, src, baseHref, baseCspPolicies);
      if (!resolved.startsWith('src/renderer/') || !resolved.endsWith('.js')) continue;
      if (hasUnsafeRelSegments(resolved)) {
        fail(violations, r, `renderer <script src="${src}"> (${resolved}) is missing from knip.json entry`);
        continue;
      }
      const list = refs.get(resolved) ?? [];
      list.push({ htmlRel: r, rawSrc: src });
      refs.set(resolved, list);
    }
  }
  return refs;
}

/** @param {unknown} val @returns {string[]} */
function toKnipPatternList(val) {
  if (typeof val === 'string') return [val];
  if (!Array.isArray(val)) return [];
  return val.filter((/** @type {unknown} */ x) => typeof x === 'string');
}

/** @param {string} a @param {string} b @returns {number} */
function byWorkspaceDepth(a, b) {
  const depthA = a.split('/');
  const depthB = b.split('/');
  if (depthA.length !== depthB.length) return depthA.length - depthB.length;
  if (depthA.includes('*') || depthA.includes('**')) return -1;
  if (depthB.includes('*') || depthB.includes('**')) return 1;
  return a.length - b.length;
}

/**
 * Mirrors Knip `ConfigurationChief.getWorkspaceConfig('.')` precedence while
 * ignoring `ignoreWorkspaces` so renderer files cannot opt out of entry checks.
 * @param {Awaited<ReturnType<typeof createKnipOptions>>['parsedConfig']} parsedConfig
 * @returns {{ entry?: unknown, ignore?: unknown, ignoreFiles?: unknown }}
 */
function resolveRootWorkspaceConfig(parsedConfig) {
  const workspaces = parsedConfig.workspaces;
  if (!workspaces || typeof workspaces !== 'object' || Array.isArray(workspaces)) {
    return parsedConfig;
  }
  const keys = Object.keys(workspaces).sort(byWorkspaceDepth).reverse();
  const matchedKey = keys.find((pattern) => isPicomatch('.', pattern));
  if (!matchedKey) return {};
  const matched = /** @type {Record<string, unknown>} */ (workspaces)[matchedKey];
  return matched && typeof matched === 'object' && !Array.isArray(matched) ? matched : {};
}

/**
 * @param {Awaited<ReturnType<typeof createKnipOptions>>['parsedConfig']} parsedConfig
 * @returns {{ entry?: string[], project: string[], ignore?: string[], ignoreFiles?: string[] }}
 */
export function sanitizeRendererKnipConfig(parsedConfig) {
  const rootWs = resolveRootWorkspaceConfig(parsedConfig);
  const isDirectRoot = rootWs === parsedConfig;
  const ignore = isDirectRoot
    ? toKnipPatternList(parsedConfig.ignore)
    : [...toKnipPatternList(parsedConfig.ignore), ...toKnipPatternList(rootWs.ignore)];
  const ignoreFiles = isDirectRoot
    ? toKnipPatternList(parsedConfig.ignoreFiles)
    : [...toKnipPatternList(parsedConfig.ignoreFiles), ...toKnipPatternList(rootWs.ignoreFiles)];
  /** @type {{ entry?: string[], project: string[], ignore?: string[], ignoreFiles?: string[] }} */
  const sanitized = { project: ['src/renderer/**/*.js'] };
  if (rootWs.entry) sanitized.entry = toKnipPatternList(rootWs.entry);
  if (ignore.length > 0) sanitized.ignore = ignore;
  if (ignoreFiles.length > 0) sanitized.ignoreFiles = ignoreFiles;
  return sanitized;
}

/**
 * @param {string} root
 * @param {string[]} violations
 */
async function checkRendererScriptsInKnip(root, violations) {
  const knipFile = join(root, 'knip.json');
  if (!existsSync(knipFile)) {
    if (existsSync(join(root, 'package.json')) || existsSync(join(root, 'src/renderer'))) {
      fail(violations, 'knip.json', 'knip.json must exist');
    }
    return;
  }
  const refs = collectRendererScriptRefs(root, violations);
  const knipRaw = read(knipFile);
  await withOwnedTempDir('wisle-knip-guard-', async (/** @type {string} */ tmpDir) => {
    writeFileSync(join(tmpDir, 'package.json'), '{"name":"knip-renderer-check","private":true}\n');
    writeFileSync(join(tmpDir, 'knip.json'), knipRaw);
    const rootDir = resolve(tmpDir);
    for (const resolved of refs.keys()) {
      const stubPath = resolve(rootDir, resolved);
      if (!isContainedChildPath(rootDir, stubPath)) {
        for (const ref of refs.get(resolved) ?? []) {
          fail(violations, ref.htmlRel, `renderer <script src="${ref.rawSrc}"> (${resolved}) escapes workspace boundary`);
        }
        continue;
      }
      mkdirSync(dirname(stubPath), { recursive: true });
      writeFileSync(stubPath, '');
    }
    /** @type {Awaited<ReturnType<typeof createKnipOptions>>} */
    let parsedOpts;
    try {
      parsedOpts = await createKnipOptions({ cwd: tmpDir, includedIssueTypes: ['files'], gitignore: false });
    } catch (err) {
      fail(violations, 'knip.json', `cannot parse knip.json: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    if (refs.size === 0) return;
    writeFileSync(join(tmpDir, 'knip.json'), JSON.stringify(sanitizeRendererKnipConfig(parsedOpts.parsedConfig)));
    const evalOpts = await createKnipOptions({ cwd: tmpDir, includedIssueTypes: ['files'], gitignore: false });
    const res = await runKnip(evalOpts);
    const unusedFiles = res?.issues?.files ? Object.keys(res.issues.files) : [];
    for (const unused of unusedFiles.sort()) {
      const norm = unused.replace(/\\/g, '/');
      for (const ref of refs.get(norm) ?? []) {
        fail(violations, ref.htmlRel, `renderer <script src="${ref.rawSrc}"> (${norm}) is missing from knip.json entry`);
      }
    }
  });
}

/**
 * @param {string} root
 * @returns {Promise<string[]>}
 */
export async function collect(root) {
  /** @type {string[]} */
  const violations = [];
  checkCursorRules(root, violations);
  await checkRendererScriptsInKnip(root, violations);
  return violations;
}

if (isMain(import.meta.url)) {
  const violations = await collect(repoRoot());
  if (violations.length) {
    console.error(`check-project-guards: ${violations.length} violation(s)`);
    for (const v of violations) console.error(`  ${v}`);
    process.exitCode = 1;
  } else {
    console.log('check-project-guards: ok');
  }
}
