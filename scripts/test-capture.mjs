// Teste da captura num Chromium real (Edge headless), sem precisar do Figma.
// Uso: node scripts/test-capture.mjs [prototipo.html] [largura]
// Gera <prototipo>.norte.json em .test-output/ e imprime um resumo da árvore.
import * as esbuild from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const input = resolve(process.argv[2] || 'prototypes/exemplo-dashboard.html');
const width = +(process.argv[3] || 1440);
const outDir = resolve('.test-output');
mkdirSync(outDir, { recursive: true });

const browsers = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
const browser = process.env.CHROME_PATH || browsers.find((b) => existsSync(b));
if (!browser) throw new Error('Nenhum Chrome/Edge encontrado. Defina CHROME_PATH.');

// Script que roda dentro da página: serializa e grava o resultado (base64) no DOM.
const harness = await esbuild.build({
  stdin: {
    contents: `
      import { serializeDocument } from './src/capture/serializer';
      window.addEventListener('load', async () => {
        await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 5000))]);
        await new Promise((r) => setTimeout(r, 300));
        let out;
        try { out = JSON.stringify(await serializeDocument(window, { autoLayout: true, viewportLabel: '${width}px' })); }
        catch (e) { out = JSON.stringify({ error: String(e && e.stack || e) }); }
        const b64 = btoa(unescape(encodeURIComponent(out)));
        document.documentElement.innerHTML = '<body><pre id="norte-out">' + b64 + '</pre></body>';
      });`,
    resolveDir: resolve('.'),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'iife',
  target: 'es2020',
});

const html = readFileSync(input, 'utf8');
const page = (/<meta[^>]+charset/i.test(html) ? html : `<meta charset="utf-8">${html}`).replace(/<\/body>/i, `<script>${harness.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script></body>`);
const pagePath = resolve(outDir, 'harness.html');
writeFileSync(pagePath, page);

// Páginas com imagens/fontes remotas às vezes não terminam de carregar dentro do orçamento de tempo:
// tenta de novo com mais tempo antes de desistir.
let m = null;
for (const budget of [15000, 40000, 90000]) {
  const dom = execFileSync(
    browser,
    ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--window-size=${width},900`, `--virtual-time-budget=${budget}`, '--dump-dom', pathToFileURL(pagePath).href],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  );
  // Só aceita base64 de verdade: o próprio script do harness contém o texto '<pre id="norte-out">'.
  m = dom.match(/<pre id="norte-out">([A-Za-z0-9+/=]+)<\/pre>/);
  if (m) break;
  console.warn(`A página não terminou de carregar em ${budget / 1000}s (tempo virtual); tentando de novo com mais tempo…`);
}
if (!m) throw new Error('A captura não produziu saída: a página não terminou de carregar (rede lenta ou recurso travado).');
const json = Buffer.from(m[1], 'base64').toString('utf8');
const doc = JSON.parse(json);
if (doc.error) throw new Error(doc.error);

const outFile = resolve(outDir, basename(input).replace(/\.html?$/i, '') + '.norte.json');
writeFileSync(outFile, JSON.stringify(doc, null, 2));

// Resumo
const stats = { FRAME: 0, TEXT: 0, SVG: 0, autoLayout: 0, components: 0 };
const lines = [];
const walk = (n, depth) => {
  stats[n.type]++;
  if (n.layout) stats.autoLayout++;
  if (n.component) stats.components++;
  if (depth <= 6) {
    const lay = n.layout ? ` [${n.layout.mode === 'HORIZONTAL' ? '→' : '↓'} gap ${n.layout.gap} pad ${n.layout.padding.join('/')} ${n.layout.primary}/${n.layout.counter}]` : n.type === 'FRAME' ? ' [absoluto]' : '';
    const label = n.type === 'TEXT' ? `"${n.characters.slice(0, 40)}"` : n.name;
    lines.push(`${'  '.repeat(depth)}${n.type} ${label} ${Math.round(n.w)}×${Math.round(n.h)} (${n.sizingH}/${n.sizingV})${lay}${n.component ? ' ◆' + n.component : ''}`);
  }
  (n.children || []).forEach((c) => walk(c, depth + 1));
};
walk(doc.root, 0);
console.log(lines.join('\n'));
console.log('\nResumo:', stats, `tokens: ${doc.tokens.length}`, `imagens: ${Object.keys(doc.images).length}`);
if (doc.warnings.length) console.log('Avisos:', doc.warnings);
console.log('\nJSON salvo em', outFile);
