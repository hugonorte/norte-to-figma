import type { BuildOptions, MainToUi, NDocument, UiToMain } from '../shared/types';
import { NORTE_FORMAT } from '../shared/types';
import { serializeDocument } from '../capture/serializer';

interface Viewport {
  label: string;
  width: number;
  height: number;
}

type Loaded = { kind: 'html'; name: string; html: string } | { kind: 'json'; name: string; docs: NDocument[] };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const drop = $('drop');
const fileInput = $<HTMLInputElement>('file');
const fileLabel = $('fileLabel');
const btnImport = $<HTMLButtonElement>('import');
const btnExport = $<HTMLButtonElement>('exportJson');
const log = $('log');

let loaded: Loaded | null = null;

const send = (msg: UiToMain) => parent.postMessage({ pluginMessage: msg }, '*');

function setLog(text: string, error = false) {
  log.textContent = text;
  log.classList.toggle('error', error);
}

function busy(on: boolean) {
  btnImport.disabled = on || !loaded;
  btnExport.disabled = on || !loaded || loaded.kind !== 'html';
}

// ---------------------------------------------------------------------------
// Arquivo
// ---------------------------------------------------------------------------

async function readFile(file: File) {
  const text = await file.text();
  try {
    if (/\.json$/i.test(file.name)) {
      const data = JSON.parse(text);
      const docs: NDocument[] = Array.isArray(data) ? data : [data];
      if (!docs.length || docs.some((d) => d.format !== NORTE_FORMAT)) throw new Error('JSON não está no formato norte-figma.');
      loaded = { kind: 'json', name: file.name, docs };
    } else {
      loaded = { kind: 'html', name: file.name, html: text };
    }
    fileLabel.innerHTML = '';
    const span = document.createElement('span');
    span.className = 'file';
    span.textContent = file.name;
    fileLabel.appendChild(span);
    setLog(loaded.kind === 'json' ? `${loaded.docs.length} documento(s) pré-capturado(s). As larguras do arquivo serão usadas.` : 'Pronto para importar.');
  } catch (e) {
    loaded = null;
    setLog(e instanceof Error ? e.message : String(e), true);
  }
  busy(false);
}

drop.addEventListener('click', () => fileInput.click());
drop.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && fileInput.click());
fileInput.addEventListener('change', () => fileInput.files?.[0] && readFile(fileInput.files[0]));
drop.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('over');
});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  const f = e.dataTransfer?.files?.[0];
  if (f) readFile(f);
});

// ---------------------------------------------------------------------------
// Renderização + captura
// ---------------------------------------------------------------------------

function viewports(): Viewport[] {
  const list: Viewport[] = [];
  document.querySelectorAll<HTMLInputElement>('#viewports input[type=checkbox][data-w]').forEach((cb) => {
    if (cb.checked) list.push({ label: cb.value, width: +cb.dataset.w!, height: +cb.dataset.h! });
  });
  if ($<HTMLInputElement>('customOn').checked) {
    list.push({ label: 'Custom', width: +$<HTMLInputElement>('customW').value || 1280, height: +$<HTMLInputElement>('customH').value || 800 });
  }
  return list;
}

function options(): BuildOptions {
  return {
    autoLayout: $<HTMLInputElement>('optAutoLayout').checked,
    colorVariables: $<HTMLInputElement>('optVariables').checked,
    components: $<HTMLInputElement>('optComponents').checked,
  };
}

const FREEZE_CSS = `*,*::before,*::after{animation-delay:-1ms!important;animation-duration:1ms!important;animation-iteration-count:1!important;transition-duration:0s!important;transition-delay:0s!important;caret-color:transparent!important}`;

function prepareHtml(html: string, freeze: boolean) {
  const inject = `<style data-norte>html{scrollbar-width:none}::-webkit-scrollbar{display:none}${freeze ? FREEZE_CSS : ''}</style>`;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${inject}</head>`);
  return inject + html;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function render(html: string, vp: Viewport, freeze: boolean, autoLayout: boolean): Promise<NDocument> {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('style', `position:fixed;left:-30000px;top:0;width:${vp.width}px;height:${vp.height}px;border:0;`);
  const loadedPromise = new Promise<void>((resolve, reject) => {
    iframe.onload = () => resolve();
    setTimeout(() => reject(new Error('Tempo esgotado carregando o HTML.')), 20000);
  });
  iframe.srcdoc = prepareHtml(html, freeze);
  document.body.appendChild(iframe);
  try {
    await loadedPromise;
    const win = iframe.contentWindow!;
    const doc = iframe.contentDocument!;
    await Promise.race([doc.fonts.ready, wait(5000)]);
    await Promise.race([
      Promise.all(Array.from(doc.images).map((img) => (img.complete ? null : img.decode().catch(() => null)))),
      wait(8000),
    ]);
    await wait(freeze ? 300 : 800);
    await new Promise((r) => win.requestAnimationFrame(() => win.requestAnimationFrame(r)));
    return await serializeDocument(win, { autoLayout, viewportLabel: vp.label });
  } finally {
    iframe.remove();
  }
}

async function capture(): Promise<NDocument[]> {
  if (!loaded) return [];
  if (loaded.kind === 'json') return loaded.docs;
  const vps = viewports();
  if (!vps.length) throw new Error('Escolha pelo menos uma largura.');
  const freeze = $<HTMLInputElement>('optAnimations').checked;
  const docs: NDocument[] = [];
  for (const vp of vps) {
    setLog(`Renderizando ${vp.label} (${vp.width}px)…`);
    docs.push(await render(loaded.html, vp, freeze, options().autoLayout));
  }
  return docs;
}

btnImport.addEventListener('click', async () => {
  busy(true);
  try {
    const documents = await capture();
    setLog('Enviando para o Figma…');
    send({ type: 'build', documents, options: options() });
  } catch (e) {
    setLog(e instanceof Error ? e.message : String(e), true);
    busy(false);
  }
});

btnExport.addEventListener('click', async () => {
  busy(true);
  try {
    const documents = await capture();
    const blob = new Blob([JSON.stringify(documents.length === 1 ? documents[0] : documents)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (loaded?.name || 'prototipo').replace(/\.html?$/i, '') + '.norte.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    setLog('Arquivo .norte.json gerado.');
  } catch (e) {
    setLog(e instanceof Error ? e.message : String(e), true);
  }
  busy(false);
});

window.onmessage = (e: MessageEvent) => {
  const msg = e.data?.pluginMessage as MainToUi | undefined;
  if (!msg) return;
  if (msg.type === 'progress') setLog(msg.message);
  if (msg.type === 'done') {
    setLog(msg.message);
    busy(false);
  }
  if (msg.type === 'error') {
    setLog(msg.message, true);
    busy(false);
  }
};
