import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY_FILE = path.join(PLUGIN_ROOT, 'client-src', 'index.js');
const OUT_FILE = path.join(PLUGIN_ROOT, 'client', 'client.js');

const EXTERNALS = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  'zod',
  '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
];

/**
 * Resolve esbuild from local deps, sibling dsh-remote deps, or NODE_PATH without copying caches.
 * @returns {import('esbuild')}
 */
function loadEsbuild() {
  const req = createRequire(import.meta.url);
  const candidates = [
    'esbuild',
    path.resolve(PLUGIN_ROOT, '..', 'dsh-remote', 'node_modules', 'esbuild'),
    path.resolve(PLUGIN_ROOT, '..', '..', 'node_modules', 'esbuild'),
    ...String(process.env.NODE_PATH || '')
      .split(path.delimiter)
      .filter(Boolean)
      .map((dir) => path.join(dir, 'esbuild')),
  ];
  for (const candidate of candidates) {
    try {
      return req(candidate);
    } catch {
      /* Try next candidate location. */
    }
  }
  throw new Error('Could not locate esbuild module to bundle dsh-cloud client.');
}

/**
 * Bundle `client-src/index.js` into a standalone `__ModuleLoader__` factory script.
 */
export async function buildDshCloudClient() {
  const esbuild = loadEsbuild();
  const result = await esbuild.build({
    entryPoints: [ENTRY_FILE],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'browser',
    target: ['es2022'],
    external: EXTERNALS,
    minify: false,
    sourcemap: false,
    define: {
      'process.env.NODE_ENV': '"production"',
    },
  });
  const code = result.outputFiles[0].text;
  const wrapped = [
    'window.__ModuleLoader__.load({',
    '  id: "dsh-cloud",',
    '  factory: (require) => {',
    '    var module = { exports: {} };',
    '    var exports = module.exports;',
    code,
    '    return module.exports;',
    '  }',
    '});',
    '',
  ].join('\n');
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, wrapped, 'utf8');
  return OUT_FILE;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildDshCloudClient()
    .then((out) => {
      console.log(`Built ${path.relative(PLUGIN_ROOT, out)}`);
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}
