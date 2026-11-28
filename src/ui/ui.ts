import type { BuildOptions, MainToUi, NDocument, UiToMain } from '../shared/types';
import { NORTE_FORMAT } from '../shared/types';
import { serializeDocument } from '../capture/serializer';
import { detectLang, makeT, type MsgKey } from '../shared/i18n';

const lang = detectLang(navigator);
const t = makeT(lang);
document.documentElement.lang = lang === 'pt' ? 'pt-BR' : 'en';
document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n as MsgKey)));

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

// ---------------------------------------------------------------------------
// Larguras sugeridas pelo próprio arquivo
// ---------------------------------------------------------------------------

const PRESETS = [1440, 768, 390];

/**
 * 1) <meta name="figma-widths" content="1440,768,390"> (os protótipos gerados pelo Claude trazem isso);
 * 2) sem a meta: breakpoints das media queries. Página sem media query não é responsiva → só Desktop.
 */
function suggestWidths(html: string): { widths: number[]; source: 'meta' | 'media' } | null {
  const meta =
    html.match(/<meta[^>]+name=["']figma-widths["'][^>]*content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*name=["']figma-widths["']/i);
  if (meta) {
    const widths = [...new Set(meta[1].split(/[\s,;]+/).map(Number).filter((w) => w >= 200 && w <= 4000))];
    if (widths.length) return { widths, source: 'meta' };
  }
  const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');
  const bps = [...styles.matchAll(/@media[^{]*\((?:max|min)-width\s*:\s*(\d+(?:\.\d+)?)px\)/gi)].map((m) => +m[1]);
  if (!bps.length) return null;
  const widths = [1440];
  if (bps.some((b) => b > 600 && b <= 1100)) widths.push(768);
  if (bps.some((b) => b <= 1100)) widths.push(390);
  return widths.length > 1 ? { widths, source: 'media' } : null;
}

function applyWidths(widths: number[]) {
  document.querySelectorAll<HTMLInputElement>('#viewports input[type=checkbox][data-w]').forEach((cb) => {
    cb.checked = widths.includes(+cb.dataset.w!);
  });
  // Uma largura fora dos presets vai para "Personalizada" (só há um campo).
  const extra = widths.find((w) => !PRESETS.includes(w));
  $<HTMLInputElement>('customOn').checked = extra !== undefined;
  if (extra !== undefined) $<HTMLInputElement>('customW').value = String(extra);
}

async function readFile(file: File) {
  try {
    // Arrastar um arquivo ignora o filtro da janela de escolha: valida a extensão aqui também.
    if (!/\.(html?|json)$/i.test(file.name)) {
      throw new Error(t('notPrototype', { name: file.name }));
    }
    const text = await file.text();
    if (!text.trim()) throw new Error(t('emptyFile', { name: file.name }));
    if (/\.json$/i.test(file.name)) {
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error(t('badJson', { name: file.name }));
      }
      const docs = (Array.isArray(data) ? data : [data]) as NDocument[];
      if (!docs.length || docs.some((d) => !d || d.format !== NORTE_FORMAT)) {
        throw new Error(t('notNorteJson', { name: file.name }));
      }
      loaded = { kind: 'json', name: file.name, docs };
    } else {
      loaded = { kind: 'html', name: file.name, html: text };
    }
    const suggestion = loaded.kind === 'html' ? suggestWidths(loaded.html) : null;
    // Um .norte.json já traz as larguras em que foi capturado: as opções de largura não se aplicam.
    document.querySelectorAll<HTMLInputElement>('#viewports input').forEach((i) => (i.disabled = loaded!.kind === 'json'));
    $('viewports').style.opacity = loaded.kind === 'json' ? '0.45' : '';
    fileLabel.innerHTML = '';
    const span = document.createElement('span');
    span.className = 'file';
    span.textContent = file.name;
    fileLabel.appendChild(span);
    // Cada HTML novo começa com as larguras dele (ou só Desktop), não com as do arquivo anterior.
    if (loaded.kind === 'html') applyWidths(suggestion ? suggestion.widths : [1440]);
    setLog(
      loaded.kind === 'json'
        ? t('jsonReady', { n: loaded.docs.length })
        : suggestion
          ? t(suggestion.source === 'meta' ? 'readyWidthsMeta' : 'readyWidthsMedia', { widths: suggestion.widths.join(', ') })
          : t('ready'),
    );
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
    lang,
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

/** Rejeita com uma mensagem que diz em qual etapa travou, em vez de ficar pendurado para sempre. */
function withTimeout<T>(p: Promise<T>, ms: number, step: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(t('timeout', { s: Math.round(ms / 1000), step }))), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** Dois frames de pintura; se o navegador estrangular o rAF do iframe, segue depois de 500ms. */
function nextPaint(win: Window) {
  return Promise.race([new Promise((r) => win.requestAnimationFrame(() => win.requestAnimationFrame(r))), wait(500)]);
}

/**
 * Espera o DOM "assentar": scripts que inserem conteúdo logo depois do load (setTimeout, fetch rápido)
 * entram na captura. Pelo menos 1s desde o load; depois, 500ms sem mudanças; no máximo 5s.
 */
function domSettled(doc: Document, minMs = 1000, quietMs = 500, maxMs = 5000) {
  return new Promise<void>((resolve) => {
    const start = Date.now();
    let last = Date.now();
    const obs = new MutationObserver(() => (last = Date.now()));
    obs.observe(doc, { subtree: true, childList: true, characterData: true, attributes: true });
    const tick = () => {
      const now = Date.now();
      if (now - start >= maxMs || (now - start >= minMs && now - last >= quietMs)) {
        obs.disconnect();
        resolve();
      } else setTimeout(tick, 100);
    };
    setTimeout(tick, 100);
  });
}

// ---------------------------------------------------------------------------
// Trabalho em andamento: etapa, tempo decorrido, aviso de lentidão e cancelamento
// ---------------------------------------------------------------------------

class Cancelled extends Error {
  constructor() {
    super('Cancelado.');
  }
}

interface Job {
  cancelled: boolean;
  /** Depois que os dados vão para o Figma, a construção não pode mais ser interrompida. */
  sent: boolean;
  startedAt: number;
  lastStepAt: number;
  timer: ReturnType<typeof setInterval>;
}

const SLOW_MS = 30000;
const statusBox = $('status');
const statusText = $('statusText');
const statusSlow = $('statusSlow');
const elapsedEl = $('elapsed');
const btnCancel = $<HTMLButtonElement>('cancel');
let job: Job | null = null;

function startJob(): Job {
  const now = Date.now();
  const j: Job = {
    cancelled: false,
    sent: false,
    startedAt: now,
    lastStepAt: now,
    timer: setInterval(() => {
      const now = Date.now();
      elapsedEl.textContent = `${Math.floor((now - j.startedAt) / 1000)}s`;
      const slow = now - j.lastStepAt > SLOW_MS;
      statusSlow.hidden = !slow;
      if (slow) statusSlow.textContent = j.sent ? t('slowBuild') : t('slowCapture');
    }, 500),
  };
  job = j;
  setLog('');
  statusText.textContent = t('preparing');
  statusSlow.hidden = true;
  elapsedEl.textContent = '0s';
  btnCancel.hidden = false;
  statusBox.hidden = false;
  busy(true);
  return j;
}

function step(j: Job, text: string) {
  if (job !== j) return;
  j.lastStepAt = Date.now();
  statusText.textContent = text;
  statusSlow.hidden = true;
}

/** Lança Cancelled se este trabalho foi cancelado (ou substituído por outro). */
function alive(j: Job) {
  if (j.cancelled || job !== j) throw new Cancelled();
}

function endJob(j: Job) {
  clearInterval(j.timer);
  if (job !== j) return;
  job = null;
  statusBox.hidden = true;
  busy(false);
}

btnCancel.addEventListener('click', () => {
  if (!job || job.sent) return;
  job.cancelled = true;
  endJob(job);
  setLog(t('cancelled'));
});

// ---------------------------------------------------------------------------
// Renderização de cada largura
// ---------------------------------------------------------------------------

async function render(j: Job, html: string, vp: Viewport, freeze: boolean, autoLayout: boolean, prefix: string): Promise<NDocument> {
  const iframe = document.createElement('iframe');
  // Dentro da área visível (transparente e atrás da UI): iframes fora da tela podem ter
  // a renderização e o requestAnimationFrame suspensos pelo Chromium.
  iframe.setAttribute(
    'style',
    `position:fixed;left:0;top:0;width:${vp.width}px;height:${vp.height}px;border:0;opacity:0;pointer-events:none;z-index:-1;`,
  );
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  const loadedPromise = new Promise<void>((resolve) => {
    iframe.onload = () => resolve();
  });
  iframe.srcdoc = prepareHtml(html, freeze);
  document.body.appendChild(iframe);
  try {
    step(j, prefix + t('loadingHtml'));
    await withTimeout(loadedPromise, 20000, t('stepLoadHtml'));
    alive(j);
    const win = iframe.contentWindow!;
    const doc = iframe.contentDocument!;
    if (!win || !doc) throw new Error(t('noDocument'));
    step(j, prefix + t('loadingAssets'));
    await Promise.race([doc.fonts.ready, wait(5000)]);
    alive(j);
    await Promise.race([
      Promise.all(Array.from(doc.images).map((img) => (img.complete ? null : img.decode().catch(() => null)))),
      wait(8000),
    ]);
    alive(j);
    step(j, prefix + t('waitingScripts'));
    await wait(freeze ? 300 : 800);
    await domSettled(doc);
    await nextPaint(win);
    alive(j);
    step(j, prefix + t('readingLayout'));
    const result = await withTimeout(serializeDocument(win, { autoLayout, viewportLabel: vp.label, lang }), 60000, t('stepReadLayout'));
    alive(j);
    return result;
  } finally {
    iframe.remove();
  }
}

async function capture(j: Job): Promise<NDocument[]> {
  if (!loaded) return [];
  if (loaded.kind === 'json') return loaded.docs;
  const vps = viewports();
  if (!vps.length) throw new Error(t('noWidths'));
  const freeze = $<HTMLInputElement>('optAnimations').checked;
  const docs: NDocument[] = [];
  for (const [i, vp] of vps.entries()) {
    const prefix = vps.length > 1 ? `${vp.label} (${i + 1}/${vps.length}) · ` : `${vp.label} · `;
    docs.push(await render(j, loaded.html, vp, freeze, options().autoLayout, prefix));
  }
  return docs;
}

btnImport.addEventListener('click', async () => {
  const j = startJob();
  try {
    const documents = await capture(j);
    alive(j);
    step(j, t('creatingLayers'));
    j.sent = true;
    btnCancel.hidden = true;
    send({ type: 'build', documents, options: options() });
  } catch (e) {
    if (e instanceof Cancelled) return;
    endJob(j);
    setLog(e instanceof Error ? e.message : String(e), true);
  }
});

btnExport.addEventListener('click', async () => {
  const j = startJob();
  try {
    const documents = await capture(j);
    alive(j);
    const blob = new Blob([JSON.stringify(documents.length === 1 ? documents[0] : documents)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (loaded?.name || 'prototipo').replace(/\.html?$/i, '') + '.norte.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    endJob(j);
    setLog(t('jsonSaved'));
  } catch (e) {
    if (e instanceof Cancelled) return;
    endJob(j);
    setLog(e instanceof Error ? e.message : String(e), true);
  }
});

window.onmessage = (e: MessageEvent) => {
  const msg = e.data?.pluginMessage as MainToUi | undefined;
  if (!msg) return;
  if (msg.type === 'progress') {
    if (job) step(job, msg.message);
    else setLog(msg.message);
  }
  if (msg.type === 'done') {
    if (job) endJob(job);
    setLog(msg.message);
  }
  if (msg.type === 'error') {
    if (job) endJob(job);
    setLog(msg.message, true);
  }
};
