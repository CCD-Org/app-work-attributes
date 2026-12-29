// Buduje Frame z przyciskami kopiowania eksportu (static/copy/build): bundle @forge/bridge + main.js, kopiuje HTML i CSS.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';

const src = 'static/copy/src';
const out = 'static/copy/build';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({ entryPoints: [`${src}/main.js`], bundle: true, minify: true, format: 'iife', target: 'es2020', outfile: `${out}/main.js`, logLevel: 'warning' });
for (const f of ['index.html', 'copy.css']) copyFileSync(`${src}/${f}`, `${out}/${f}`);
console.log(`copy frame built -> ${out}`);
