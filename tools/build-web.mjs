// build-web.mjs — bundles the page into dist/ (static files, served by Caddy on Fly).
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/fw', { recursive: true }); mkdirSync('dist/songs', { recursive: true });
execSync('node tools/make-schematic.mjs', { stdio: 'inherit' });
await build({ entryPoints: ['web/src/main.js'], bundle: true, minify: true, format: 'esm', target: 'es2020', outfile: 'dist/main.js', legalComments: 'external', loader: { '.json': 'json' } });
await build({ entryPoints: ['web/src/worker.js'], bundle: true, minify: true, format: 'iife', target: 'es2020', outfile: 'dist/worker.js', legalComments: 'external' });
cpSync('web/public', 'dist', { recursive: true });
cpSync('web/src/style.css', 'dist/style.css');
cpSync('web/index.html', 'dist/index.html');
for (const n of ['template', 'template_tone', 'DrawerOrgan', 'ToneBaseline', 'PlaytuneBaseline']) cpSync('firmware/hex/' + n + '.hex', 'dist/fw/' + n + '.hex');
for (const f of readdirSync('songs')) cpSync('songs/' + f, 'dist/songs/' + f);
cpSync('numbers.json', 'dist/numbers.json');
const sizes = readdirSync('dist', { recursive: true }).map(f => f).sort();
console.log('dist:', sizes.join(' '));
