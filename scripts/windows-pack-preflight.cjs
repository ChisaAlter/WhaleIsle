'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const LOW_INTEGRITY_LINE_RE = /(?:Mandatory Label\\(?:Low|Untrusted) Mandatory Level|强制标签\\(?:低|不受信任的)强制级别|S-1-16-(?:4096|0)\b)/i;
const INHERIT_FLAG_RE = /\((?:OI|CI)\)/i;

/**
 * @param {string} raw
 * @returns {string}
 */
function cleanYamlScalar(raw) {
  const trimmed = raw.trim();
  if ((trimmed.startsWith('"') && trimmed.indexOf('"', 1) > 0)) {
    return trimmed.slice(1, trimmed.indexOf('"', 1));
  }
  if ((trimmed.startsWith("'") && trimmed.indexOf("'", 1) > 0)) {
    return trimmed.slice(1, trimmed.indexOf("'", 1));
  }
  const commentIndex = trimmed.search(/\s+#/);
  return (commentIndex >= 0 ? trimmed.slice(0, commentIndex) : trimmed).trim();
}

/**
 * @param {string} text
 * @returns {string | null}
 */
function parseYamlOutputDir(text) {
  let inDirectories = false;
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    if (!rawLine.trim() || /^\s*#/.test(rawLine)) continue;
    if (/^directories:\s*(?:#.*)?$/.test(rawLine)) {
      inDirectories = true;
      continue;
    }
    if (!inDirectories) continue;
    if (!/^\s/.test(rawLine)) {
      inDirectories = false;
      continue;
    }
    const match = /^\s+output:\s*(.+)$/.exec(rawLine);
    if (match) {
      const value = cleanYamlScalar(match[1]);
      return value || null;
    }
  }
  return null;
}

/**
 * @param {string[]} argv
 * @returns {{ cliOutput: string | null, configPath: string | null }}
 */
function parseBuilderArgs(argv) {
  /** @type {string | null} */
  let cliOutput = null;
  /** @type {string | null} */
  let configPath = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '');
    if (arg === '-c.directories.output' || arg === '--config.directories.output') {
      if (i + 1 < argv.length) {
        cliOutput = String(argv[i + 1]);
        i += 1;
      }
    } else if (arg.startsWith('-c.directories.output=')) {
      cliOutput = arg.slice('-c.directories.output='.length);
    } else if (arg.startsWith('--config.directories.output=')) {
      cliOutput = arg.slice('--config.directories.output='.length);
    } else if (arg === '-c' || arg === '--config') {
      if (i + 1 < argv.length) {
        configPath = String(argv[i + 1]);
        i += 1;
      }
    } else if (arg.startsWith('-c=')) {
      configPath = arg.slice('-c='.length);
    } else if (arg.startsWith('--config=')) {
      configPath = arg.slice('--config='.length);
    }
  }
  return { cliOutput, configPath };
}

/**
 * @param {string[]} argv
 * @param {string} [projectDir]
 * @returns {string}
 */
function resolveBuilderOutputDir(argv, projectDir = process.cwd()) {
  const { cliOutput, configPath } = parseBuilderArgs(argv || []);
  if (cliOutput) {
    return path.resolve(projectDir, cliOutput);
  }
  if (configPath) {
    const resolvedConfig = path.resolve(projectDir, configPath);
    if (fs.existsSync(resolvedConfig)) {
      const raw = fs.readFileSync(resolvedConfig, 'utf8');
      const fromConfig = resolvedConfig.toLowerCase().endsWith('.json')
        ? JSON.parse(raw)?.directories?.output
        : parseYamlOutputDir(raw);
      if (typeof fromConfig === 'string' && fromConfig.trim()) {
        return path.resolve(projectDir, fromConfig.trim());
      }
    }
  }
  const pkgPath = path.join(projectDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const fromPkg = pkg?.build?.directories?.output;
    if (typeof fromPkg === 'string' && fromPkg.trim()) {
      return path.resolve(projectDir, fromPkg.trim());
    }
  }
  return path.resolve(projectDir, 'dist');
}

/**
 * @param {string} targetPath
 * @param {(candidate: string) => boolean} [existsSync]
 * @returns {{ dir: string, inherited: boolean }}
 */
function findNearestExistingDir(targetPath, existsSync = fs.existsSync) {
  const resolved = path.resolve(targetPath);
  let current = resolved;
  while (!existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return { dir: current, inherited: current !== resolved };
}

/**
 * @param {string} icaclsOutput
 * @param {{ inheritedOnly?: boolean }} [options]
 * @returns {string | null}
 */
function detectLowIntegrityLine(icaclsOutput, options = {}) {
  const inheritedOnly = Boolean(options.inheritedOnly);
  for (const rawLine of String(icaclsOutput || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !LOW_INTEGRITY_LINE_RE.test(line)) continue;
    if (inheritedOnly && !INHERIT_FLAG_RE.test(line)) continue;
    return line;
  }
  return null;
}

/**
 * Throw if the Windows output directory carries or inherits a Low/Untrusted integrity label; return null off win32.
 * @param {string[]} [argv]
 * @param {{ projectDir?: string, platform?: string, existsSync?: (candidate: string) => boolean, readAcl?: (dir: string) => string }} [options]
 * @returns {{ outputDir: string, inspectedDir: string, inherited: boolean, label: null } | null}
 */
function assertWindowsOutputIntegrity(argv = process.argv.slice(2), options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== 'win32') return null;

  const projectDir = options.projectDir || process.cwd();
  const outputDir = resolveBuilderOutputDir(argv, projectDir);
  const { dir: inspectedDir, inherited } = findNearestExistingDir(outputDir, options.existsSync);
  const readAcl = options.readAcl || ((dir) => execFileSync('icacls', [dir], { encoding: 'utf8', windowsHide: true }));
  const aclOutput = readAcl(inspectedDir);
  const label = detectLowIntegrityLine(aclOutput, { inheritedOnly: inherited });
  if (label) {
    const relation = inherited ? '将从父目录继承' : '自身带有';
    throw new Error([
      `Windows 打包预检中止: 输出目录${relation}低完整性标签, 继续打包会在资源目录内触发 0xC0000142 (STATUS_DLL_INIT_FAILED) 与 0x80000003 崩溃。`,
      `输出目录: ${outputDir}`,
      `检查目录: ${inspectedDir}`,
      `命中 ACL: ${label}`,
      '请在宿主机确认不再需要针对该目录的低完整性沙箱继承后, 由本机所有者清理该目录的 Mandatory Label 继承设置再重新执行打包。',
    ].join('\n'));
  }
  return { outputDir, inspectedDir, inherited, label: null };
}

if (require.main === module) {
  try {
    assertWindowsOutputIntegrity(process.argv.slice(2), { projectDir: path.resolve(__dirname, '..') });
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

module.exports = {
  parseYamlOutputDir,
  resolveBuilderOutputDir,
  findNearestExistingDir,
  detectLowIntegrityLine,
  assertWindowsOutputIntegrity,
};
