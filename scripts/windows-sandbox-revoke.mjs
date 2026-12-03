import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const {
  inspectIntegrity,
  listCapabilityGrantSids,
} = require('./lib/windows-integrity.cjs');

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const CAPABILITY_SID_RE = /^S-1-4-\d+(?:-\d+)*$/i;

/**
 * @param {string[]} argv
 * @param {number} index
 * @param {string} flag
 * @returns {string}
 */
function readNextFlagValue(argv, index, flag) {
  if (index + 1 >= argv.length) {
    throw new Error(`Missing value for ${flag}`);
  }
  return String(argv[index + 1]);
}

/**
 * Parse CLI arguments for windows-sandbox-revoke.
 * @param {string[]} [argv]
 * @param {string} [cwd]
 */
export function parseRevokeArgs(argv = process.argv.slice(2), cwd = process.cwd()) {
  let workspaceDir = path.resolve(cwd);
  let hasPositionalDir = false;
  let status = false;
  let all = false;
  /** @type {string | null} */
  let writeSid = null;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '');
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--status') {
      status = true;
    } else if (arg === '--all') {
      all = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--dir' || arg === '--workspace') {
      workspaceDir = path.resolve(cwd, readNextFlagValue(argv, i, arg));
      i += 1;
    } else if (arg.startsWith('--dir=')) {
      workspaceDir = path.resolve(cwd, arg.slice('--dir='.length));
    } else if (arg.startsWith('--workspace=')) {
      workspaceDir = path.resolve(cwd, arg.slice('--workspace='.length));
    } else if (arg === '--write-sid') {
      writeSid = readNextFlagValue(argv, i, arg);
      i += 1;
    } else if (arg.startsWith('--write-sid=')) {
      writeSid = arg.slice('--write-sid='.length);
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      if (hasPositionalDir) {
        throw new Error(`Unexpected extra positional argument: ${arg}`);
      }
      workspaceDir = path.resolve(cwd, arg);
      hasPositionalDir = true;
    }
  }

  if (writeSid !== null && !CAPABILITY_SID_RE.test(writeSid)) {
    throw new Error(`Invalid capability SID (expected S-1-4-...): ${writeSid}`);
  }

  return { workspaceDir, status, all, writeSid, json, help };
}

/**
 * @param {string} dirPath
 * @returns {string}
 */
function canonicalPathOrFallback(dirPath) {
  try {
    return fs.realpathSync.native(dirPath);
  } catch {
    return dirPath;
  }
}

/**
 * Dynamically import compiled sandbox-windows-acl helpers without breaking static checkJs when vendor build is absent.
 * @returns {Promise<{ revokeWorkspaceGrant: (dir: string, writeSid?: string) => boolean, workspaceWriteSid: (dir: string) => string }>}
 */
async function loadWindowsAclApi() {
  const vendorLib = path.resolve(
    REPO_ROOT,
    'vendor',
    'deepseek-harness',
    'packages',
    'sandbox',
    'sandbox-windows-acl',
    'lib',
    'index.js',
  );
  if (!fs.existsSync(vendorLib)) {
    throw new Error(`Windows ACL module is not built: ${vendorLib} (run npm run setup:harness first)`);
  }
  const moduleUrl = pathToFileURL(vendorLib).href;
  const loaded = await import(moduleUrl);
  if (typeof loaded?.revokeWorkspaceGrant !== 'function' || typeof loaded?.workspaceWriteSid !== 'function') {
    throw new Error(`Invalid Windows ACL exports in ${vendorLib}`);
  }
  return {
    revokeWorkspaceGrant: loaded.revokeWorkspaceGrant,
    workspaceWriteSid: loaded.workspaceWriteSid,
  };
}

/**
 * @param {{ all?: boolean, writeSid?: string | null }} options
 * @param {string} expectedSid
 * @param {string[]} beforeGrants
 * @param {Set<string>} beforeGrantSet
 * @returns {string[]}
 */
function selectTargetCapabilitySids(options, expectedSid, beforeGrants, beforeGrantSet) {
  if (options.writeSid) {
    return beforeGrantSet.has(options.writeSid.toUpperCase()) ? [options.writeSid] : [];
  }
  if (options.all) return beforeGrants;
  return beforeGrantSet.has(expectedSid.toUpperCase()) ? [expectedSid] : [];
}

/**
 * Inspect or revoke standing Windows ACL sandbox grants on a workspace directory.
 * @param {{ workspaceDir?: string, status?: boolean, all?: boolean, writeSid?: string | null }} [options]
 * @param {{ platform?: string, port?: any, aclApi?: { revokeWorkspaceGrant: (dir: string, sid?: string) => boolean, workspaceWriteSid: (dir: string) => string } }} [deps]
 */
export async function revokeWindowsWorkspaceSandbox(options = {}, deps = {}) {
  const platform = deps.platform || process.platform;
  const resolvedDir = path.resolve(options.workspaceDir || process.cwd());
  if (platform !== 'win32') {
    return {
      platform,
      supported: false,
      workspaceDir: resolvedDir,
      statusOnly: Boolean(options.status),
      changed: false,
      before: null,
      after: null,
      expectedSid: null,
      revokedSids: [],
      renamedSids: [],
    };
  }

  const aclApi = deps.aclApi || await loadWindowsAclApi();
  const canonicalDir = canonicalPathOrFallback(resolvedDir);
  const expectedSid = aclApi.workspaceWriteSid(canonicalDir);
  const beforeLabel = inspectIntegrity(resolvedDir, { platform, port: deps.port });
  const beforeGrants = listCapabilityGrantSids(resolvedDir, { platform, port: deps.port });
  const before = { ...beforeLabel, grantSids: beforeGrants };
  const renamedBefore = beforeGrants.filter((sid) => sid.toUpperCase() !== expectedSid.toUpperCase());

  if (options.status) {
    return {
      platform,
      supported: true,
      workspaceDir: resolvedDir,
      statusOnly: true,
      changed: false,
      before,
      after: before,
      expectedSid,
      revokedSids: [],
      renamedSids: renamedBefore,
    };
  }

  const beforeGrantSet = new Set(beforeGrants.map((sid) => sid.toUpperCase()));
  const beforeNeedsLowCleanup = Boolean(beforeLabel && beforeLabel.rid !== null && beforeLabel.rid < 0x2000);
  const targetSids = selectTargetCapabilitySids(options, expectedSid, beforeGrants, beforeGrantSet);

  /** @type {string[]} */
  const attemptedSids = targetSids.filter((sid) => aclApi.revokeWorkspaceGrant(resolvedDir, sid));
  if (!options.writeSid && beforeGrants.length === 0 && beforeNeedsLowCleanup) {
    aclApi.revokeWorkspaceGrant(resolvedDir, expectedSid);
  }

  const afterLabel = inspectIntegrity(resolvedDir, { platform, port: deps.port });
  const afterGrants = listCapabilityGrantSids(resolvedDir, { platform, port: deps.port });
  const afterGrantSet = new Set(afterGrants.map((sid) => sid.toUpperCase()));
  const revokedSids = attemptedSids.filter((sid) => !afterGrantSet.has(sid.toUpperCase()));
  const remainingRenamed = afterGrants.filter((sid) => sid.toUpperCase() !== expectedSid.toUpperCase());
  const clearedLowLabel = beforeNeedsLowCleanup && (afterLabel?.effectiveRid ?? 0x2000) >= 0x2000;

  return {
    platform,
    supported: true,
    workspaceDir: resolvedDir,
    statusOnly: false,
    changed: revokedSids.length > 0 || clearedLowLabel,
    before,
    after: { ...afterLabel, grantSids: afterGrants },
    expectedSid,
    revokedSids,
    renamedSids: remainingRenamed,
  };
}

/**
 * @param {any} summary
 */
function printHumanSummary(summary) {
  if (!summary.supported) {
    console.log(`Windows 沙箱 ACL 撤销仅适用于 win32（当前平台: ${summary.platform}）。`);
    return;
  }
  console.log(`工作区: ${summary.workspaceDir}`);
  console.log(`当前路径预期 capability SID: ${summary.expectedSid}`);
  console.log(`操作前完整性级别: ${summary.before?.label} (0x${(summary.before?.effectiveRid ?? 0).toString(16).toUpperCase()})`);
  console.log(`操作前 capability SID: ${summary.before?.grantSids?.length ? summary.before.grantSids.join(', ') : '(无)'}`);
  if (summary.statusOnly) {
    if (summary.renamedSids.length > 0) {
      console.warn(`发现非当前路径的残留 capability SID（目录可能曾被重命名/移动），可执行 --all 一并清理: ${summary.renamedSids.join(', ')}`);
    }
    return;
  }
  console.log(`本次撤销 SID: ${summary.revokedSids.length ? summary.revokedSids.join(', ') : '(无需修改)'}`);
  console.log(`操作后完整性级别: ${summary.after?.label} (0x${(summary.after?.effectiveRid ?? 0).toString(16).toUpperCase()})`);
  console.log(`操作后残留 capability SID: ${summary.after?.grantSids?.length ? summary.after.grantSids.join(', ') : '(无)'}`);
  if (summary.renamedSids.length > 0) {
    console.warn(`警告: 仍检测到来自历史重命名路径的 capability SID，Low 完整性标签会继续保留。请加 --all 彻底清除: ${summary.renamedSids.join(', ')}`);
  }
}

async function runCli() {
  const parsed = parseRevokeArgs(process.argv.slice(2), process.cwd());
  if (parsed.help) {
    console.log([
      '用法: npm run sandbox:revoke -- [工作区路径] [选项]',
      '',
      '选项:',
      '  --dir, --workspace <path>  指定要检查或撤销沙箱 ACL 的目录（默认当前工作目录）',
      '  --status                   只读检查当前 Mandatory Label 与 capability SID，不做修改',
      '  --all                      撤销目录 DACL 中全部 S-1-4-* capability SID（含重命名残留）',
      '  --write-sid <sid>          仅撤销指定的 capability SID（如 S-1-4-...）',
      '  --json                     输出 JSON 格式结果',
      '  -h, --help                 显示此帮助信息',
    ].join('\n'));
    return;
  }
  const summary = await revokeWindowsWorkspaceSandbox(parsed);
  if (parsed.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  printHumanSummary(summary);
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  runCli().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
