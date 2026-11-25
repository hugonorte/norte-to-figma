// Build: gera dist/code.js (sandbox do Figma), dist/ui.html (UI com script inline) e dist/capture.js.
import * as esbuild from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const watch = process.argv.includes('--watch');
mkdirSync('dist', { recursive: true });

const common = { bundle: true, target: 'es2017', logLevel: 'info', legalComments: 'none' };

const inlineUi = {
  name: 'inline-ui',
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length) return;
      const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
      const html = readFileSync('src/ui/ui.html', 'utf8').replace('<!-- NORTE_UI_SCRIPT -->', () => `<script>${js}</script>`);
      writeFileSync('dist/ui.html', html);
    });
  },
};

const configs = [
  { ...common, entryPoints: ['src/main/code.ts'], outfile: 'dist/code.js', format: 'iife' },
  { ...common, entryPoints: ['src/ui/ui.ts'], outfile: 'dist/ui.js', format: 'iife', target: 'es2020', write: false, plugins: [inlineUi] },
  { ...common, entryPoints: ['src/capture/capture.ts'], outfile: 'dist/capture.js', format: 'iife', target: 'es2020' },
];

if (watch) {
  for (const c of configs) await (await esbuild.context(c)).watch();
  console.log('Observando alterações…');
} else {
  await Promise.all(configs.map((c) => esbuild.build(c)));
}
