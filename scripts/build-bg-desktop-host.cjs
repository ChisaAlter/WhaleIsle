'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { atomicWriteFileSync, withOwnedTempDir } = require('../src/shared/fs-safe');
const { ensureExecutableIntegrity } = require('./lib/windows-integrity.cjs');

const repoRoot = path.resolve(__dirname, '..');

const filename = 'whale-bg-desktop-host.exe';
const source = path.join(__dirname, '..', 'src', 'native', 'bg-desktop-host', 'bg-desktop-host.cpp');

/**
 * Locate Visual Studio 2022 vcvars64.bat on the Windows build host.
 * @returns {string}
 */
function findVcvars64() {
  if (process.platform !== 'win32') {
    throw new Error('The Windows background desktop host requires a Windows build host');
  }
  const vswhere = path.join(
    process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
    'Microsoft Visual Studio',
    'Installer',
    'vswhere.exe',
  );
  if (!fs.existsSync(vswhere)) {
    throw new Error(`vswhere.exe not found at ${vswhere}`);
  }
  const vcvars = execFileSync(
    vswhere,
    [
      '-latest',
      '-products',
      '*',
      '-requires',
      'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
      '-find',
      'VC\\Auxiliary\\Build\\vcvars64.bat',
    ],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
  if (!vcvars || !fs.existsSync(vcvars)) {
    throw new Error('Install Visual Studio C++ x64 Build Tools and the Windows SDK to build whale-bg-desktop-host.exe');
  }
  return vcvars;
}

/**
 * Compile `src/native/bg-desktop-host/bg-desktop-host.cpp` inside an owned temp directory.
 * @param {string} destination
 */
async function buildBgDesktopHost(destination) {
  const vcvars = findVcvars64();
  await withOwnedTempDir(
    'whale-bg-desktop-host-',
    (root) => {
      fs.copyFileSync(source, path.join(root, 'bg-desktop-host.cpp'));
      const compileLine =
        'cl /nologo /utf-8 /std:c++20 /EHsc /O2 /MT /W3 /DUNICODE /D_UNICODE /D_WIN32_WINNT=0x0A00 ' +
        `bg-desktop-host.cpp /Fe:${filename} /link /SUBSYSTEM:CONSOLE ` +
        'user32.lib gdi32.lib ole32.lib oleaut32.lib uuid.lib shell32.lib advapi32.lib ' +
        'wtsapi32.lib credui.lib secur32.lib userenv.lib\r\n';
      atomicWriteFileSync(
        path.join(root, 'build.cmd'),
        `@echo off\r\ncall "%WHALE_VCVARS%" >nul\r\nif errorlevel 1 exit /b %errorlevel%\r\n${compileLine}`,
      );
      execFileSync('cmd.exe', ['/d', '/c', 'build.cmd'], {
        cwd: root,
        env: { ...process.env, WHALE_VCVARS: vcvars },
        stdio: 'inherit',
        windowsHide: true,
      });
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      atomicWriteFileSync(destination, fs.readFileSync(path.join(root, filename)));
      ensureExecutableIntegrity(destination, {
        scope: 'file',
        forbiddenRoots: [repoRoot, path.join(repoRoot, 'build')],
      });
    },
    { rmOptions: { maxRetries: 5, retryDelay: 100 } },
  );
}

if (require.main === module) {
  void buildBgDesktopHost(path.resolve(__dirname, '..', 'build', filename)).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { buildBgDesktopHost, filename };
