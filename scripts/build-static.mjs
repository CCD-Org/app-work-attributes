// Buduje aplikacje statyczne w Frame: static/copy (przyciski kopiowania eksportu, FRG-19) i static/grid (Timesheet, FRG-22).
// Kazda: bundle @forge/bridge + main.js (esbuild), kopia HTML i CSS do static/<nazwa>/build.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';

for (const name of ['copy', 'grid']) {
  const src = `static/${name}/src`;
  const out = `static/${name}/build`;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  await build({ entryPoints: [`${src}/main.js`], bundle: true, minify: true, format: 'iife', target: 'es2020', outfile: `${out}/main.js`, logLevel: 'warning' });
  for (const f of readdirSync(src).filter((x) => /\.(html|css)$/.test(x))) copyFileSync(`${src}/${f}`, `${out}/${f}`);
  console.log(`${name} frame built -> ${out}`);
}
