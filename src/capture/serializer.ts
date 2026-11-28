/**
 * Serializador: percorre um documento JÁ RENDERIZADO (num iframe da UI do plugin
 * ou na própria página, via capture.js) e produz um NDocument.
 *
 * Princípio: o navegador é a fonte da verdade do layout. Lemos geometria
 * (getBoundingClientRect / Range) e estilos calculados (getComputedStyle) e
 * inferimos auto-layout a partir da geometria, usando o CSS só como dica.
 *
 * Atenção: o documento pode estar em outro "realm" (iframe). Por isso nada de
 * `instanceof HTMLElement` nem do `getComputedStyle` global: sempre ctx.win.
 */
import { detectLang, makeT, type Lang, type T } from '../shared/i18n';
import type {
  Align,
  NAutoLayout,
  NDocument,
  NEffect,
  NFrame,
  NNode,
  NPaint,
  NStroke,
  NSvg,
  NText,
  NTextSegment,
  NTextStyle,
  NToken,
  RGBA,
  Sizing,
} from '../shared/types';
import { NORTE_FORMAT, NORTE_VERSION } from '../shared/types';

export interface CaptureOptions {
  autoLayout: boolean;
  viewportLabel: string;
  /** Idioma dos avisos; sem ele, usa o idioma do navegador. */
  lang?: Lang;
}

type Loaded = { kind: 'raster'; id: string } | { kind: 'svg'; svg: string } | null;

interface Meta {
  grow: number;
  hugH: boolean;
  hugV: boolean;
  /** align-self calculado ('auto' para texto anônimo). */
  alignSelf: string;
  /** Caixa de nível de bloco (preenche a largura num fluxo normal). */
  block: boolean;
}

const BLOCK_DISPLAYS = /^(block|flex|grid|list-item|flow-root)$/;

function metaOf(cs: CSSStyleDeclaration | null, extra: Partial<Meta> = {}): Meta {
  return {
    grow: cs ? px(cs.flexGrow) : 0,
    hugH: false,
    hugV: false,
    alignSelf: cs ? cs.alignSelf : 'auto',
    block: cs ? BLOCK_DISPLAYS.test(cs.display) : true,
    ...extra,
  };
}

interface Ctx {
  t: T;
  win: Window;
  doc: Document;
  opts: CaptureOptions;
  images: Record<string, string>;
  loaded: Map<string, Loaded>;
  warnings: Set<string>;
  meta: WeakMap<NNode, Meta>;
  inlineCache: WeakMap<Element, boolean>;
  probe: CanvasRenderingContext2D | null;
  colorCache: Map<string, RGBA | null>;
  imageSeq: number;
}

const TOL = 1.5;
const ELEMENT = 1;
const TEXT = 3;

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'HEAD', 'TITLE', 'TEMPLATE', 'NOSCRIPT', 'BASE']);
const REPLACED = new Set([
  'IMG', 'SVG', 'CANVAS', 'VIDEO', 'IFRAME', 'INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'OBJECT', 'EMBED', 'PICTURE', 'AUDIO',
]);
const FRIENDLY_TAGS: Record<string, string> = {
  HEADER: 'Header', NAV: 'Nav', MAIN: 'Main', FOOTER: 'Footer', SECTION: 'Section', ARTICLE: 'Article',
  ASIDE: 'Aside', BUTTON: 'Button', A: 'Link', FORM: 'Form', INPUT: 'Input', TEXTAREA: 'Textarea',
  SELECT: 'Select', LABEL: 'Label', UL: 'List', OL: 'List', LI: 'List item', TABLE: 'Table',
  THEAD: 'Table head', TBODY: 'Table body', TR: 'Row', TD: 'Cell', TH: 'Header cell', IMG: 'Image',
  H1: 'H1', H2: 'H2', H3: 'H3', H4: 'H4', H5: 'H5', H6: 'H6', P: 'Paragraph', BODY: 'Body', DIALOG: 'Dialog',
  CANVAS: 'Canvas', VIDEO: 'Video', IFRAME: 'Embed', HR: 'Divider', FIGURE: 'Figure',
};

// ---------------------------------------------------------------------------
// Utilitários numéricos e de string
// ---------------------------------------------------------------------------

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Arredonda para inteiro quando a diferença é só ruído de subpixel. */
const snap = (n: number) => (Math.abs(n - Math.round(n)) < 0.05 ? Math.round(n) : r2(n));
const px = (v: string | null | undefined) => {
  const n = parseFloat(v || '');
  return Number.isFinite(n) ? n : 0;
};
const near = (a: number, b: number, tol = TOL) => Math.abs(a - b) <= tol;

/** Divide por vírgulas de nível superior (ignora vírgulas dentro de parênteses). */
function splitTop(str: string, sep = ','): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of str) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === sep && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(bin);
}

// ---------------------------------------------------------------------------
// Cores
// ---------------------------------------------------------------------------

function parseColor(str: string, ctx: Ctx): RGBA | null {
  const s = (str || '').trim();
  if (!s || s === 'transparent' || s === 'none') return null;
  if (ctx.colorCache.has(s)) return ctx.colorCache.get(s)!;
  let out: RGBA | null = null;
  const m = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i);
  if (m) {
    let a = m[4] === undefined ? 1 : parseFloat(m[4]);
    if (m[5] === '%') a /= 100;
    out = { r: +m[1] / 255, g: +m[2] / 255, b: +m[3] / 255, a };
  } else if (ctx.probe) {
    // Qualquer outra sintaxe (oklch, color(), hsl, nomes...): pinta 1px e lê de volta.
    const p = ctx.probe;
    p.clearRect(0, 0, 1, 1);
    p.fillStyle = '#000';
    p.fillStyle = s;
    p.fillRect(0, 0, 1, 1);
    const d = p.getImageData(0, 0, 1, 1).data;
    out = { r: d[0] / 255, g: d[1] / 255, b: d[2] / 255, a: d[3] / 255 };
  }
  if (out) {
    out = { r: r2(out.r * 100) / 100, g: r2(out.g * 100) / 100, b: r2(out.b * 100) / 100, a: r2(out.a * 100) / 100 };
    if (out.a <= 0) out = null;
  }
  ctx.colorCache.set(s, out);
  return out;
}

/** Separa "rgba(0,0,0,.1) 0px 4px 6px" em cor + resto. */
function extractColor(part: string): { color: string; rest: string } {
  const fn = part.match(/(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)/i);
  if (fn) return { color: fn[0], rest: part.replace(fn[0], ' ') };
  const hex = part.match(/#[0-9a-f]{3,8}\b/i);
  if (hex) return { color: hex[0], rest: part.replace(hex[0], ' ') };
  const word = part.match(/(?:^|\s)([a-z]+)(?=\s|$)/i);
  if (word && !/^(inset|to|at|circle|ellipse|left|right|top|bottom|center|closest|farthest)/i.test(word[1])) {
    return { color: word[1], rest: part.replace(word[1], ' ') };
  }
  return { color: '', rest: part };
}

// ---------------------------------------------------------------------------
// Pinturas: fundo, gradientes, imagens
// ---------------------------------------------------------------------------

function invert2x3(m: number[][]): [[number, number, number], [number, number, number]] {
  const [[a, b, c], [d, e, f]] = m;
  const det = a * e - b * d || 1e-9;
  return [
    [r2((e / det) * 1000) / 1000, r2((-b / det) * 1000) / 1000, r2(((b * f - e * c) / det) * 1000) / 1000],
    [r2((-d / det) * 1000) / 1000, r2((a / det) * 1000) / 1000, r2(((d * c - a * f) / det) * 1000) / 1000],
  ];
}

function angleOf(dir: string): number | null {
  const d = dir.trim().toLowerCase();
  const m = d.match(/^(-?[\d.]+)(deg|turn|rad|grad)$/);
  if (m) {
    const v = parseFloat(m[1]);
    return m[2] === 'deg' ? v : m[2] === 'turn' ? v * 360 : m[2] === 'rad' ? (v * 180) / Math.PI : v * 0.9;
  }
  if (!d.startsWith('to ')) return null;
  const map: Record<string, number> = {
    'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270,
    'to top right': 45, 'to right top': 45, 'to bottom right': 135, 'to right bottom': 135,
    'to bottom left': 225, 'to left bottom': 225, 'to top left': 315, 'to left top': 315,
  };
  return map[d] ?? 180;
}

/** Transform do Figma para um gradiente linear CSS com ângulo `deg` numa caixa w×h. */
function linearTransform(deg: number, w: number, h: number) {
  const W = Math.max(w, 1);
  const H = Math.max(h, 1);
  const t = (deg * Math.PI) / 180;
  const dir = { x: Math.sin(t), y: -Math.cos(t) };
  const L = Math.abs(W * dir.x) + Math.abs(H * dir.y);
  const p0 = { x: W / 2 - (dir.x * L) / 2, y: H / 2 - (dir.y * L) / 2 };
  const p1 = { x: W / 2 + (dir.x * L) / 2, y: H / 2 + (dir.y * L) / 2 };
  const perp = { x: -dir.y, y: dir.x };
  const Lp = Math.abs(W * perp.x) + Math.abs(H * perp.y);
  const u = { x: (p1.x - p0.x) / W, y: (p1.y - p0.y) / H };
  const v = { x: (perp.x * Lp) / W, y: (perp.y * Lp) / H };
  const o = { x: p0.x / W - 0.5 * v.x, y: p0.y / H - 0.5 * v.y };
  return { transform: invert2x3([[u.x, v.x, o.x], [u.y, v.y, o.y]]), length: L };
}

/**
 * radial-gradient: forma, tamanho e centro ("circle at 30% 30%", "ellipse closest-side", "40px 20px at left top"...).
 * No Figma, o gradiente radial vive num quadrado unitário com centro (0.5, 0.5) e raio 0.5;
 * a transformação leva as coordenadas normalizadas do nó para esse espaço.
 */
function radialTransform(spec: string, W: number, H: number) {
  const [shapePart, atPart = ''] = spec.split(/\bat\b/);
  const pos = atPart.trim().split(/\s+/).filter(Boolean);
  const axis = (tok: string | undefined, size: number, isX: boolean) => {
    if (!tok || tok === 'center') return size / 2;
    if (tok === (isX ? 'left' : 'top')) return 0;
    if (tok === (isX ? 'right' : 'bottom')) return size;
    if (tok.endsWith('%')) return (parseFloat(tok) / 100) * size;
    return parseFloat(tok) || size / 2;
  };
  // "at top" / "at bottom" com um só valor refere-se ao eixo vertical.
  let px = pos[0];
  let py = pos[1];
  if (pos.length === 1 && (px === 'top' || px === 'bottom')) {
    py = px;
    px = 'center';
  }
  if (pos.length === 2 && (px === 'top' || px === 'bottom' || py === 'left' || py === 'right')) [px, py] = [py, px];
  const cx = axis(px, W, true);
  const cy = axis(py, H, false);

  const words = shapePart.trim().split(/\s+/).filter(Boolean);
  const circle = words.includes('circle') || (words.filter((x) => /px$/.test(x)).length === 1 && !words.includes('ellipse'));
  const lengths = words.filter((x) => /(px|%)$/.test(x));
  const sx = { near: Math.min(cx, W - cx), far: Math.max(cx, W - cx) };
  const sy = { near: Math.min(cy, H - cy), far: Math.max(cy, H - cy) };
  const size = words.find((x) => /^(closest|farthest)-(side|corner)$/.test(x)) || 'farthest-corner';
  let rx: number;
  let ry: number;
  if (lengths.length) {
    const len = (t: string, ref: number) => (t.endsWith('%') ? (parseFloat(t) / 100) * ref : parseFloat(t));
    rx = len(lengths[0], W);
    ry = lengths[1] ? len(lengths[1], H) : rx;
  } else if (circle) {
    const r =
      size === 'closest-side' ? Math.min(sx.near, sy.near)
      : size === 'farthest-side' ? Math.max(sx.far, sy.far)
      : size === 'closest-corner' ? Math.hypot(sx.near, sy.near)
      : Math.hypot(sx.far, sy.far);
    rx = ry = r;
  } else {
    const side = size.startsWith('closest') ? { x: sx.near, y: sy.near } : { x: sx.far, y: sy.far };
    const k = size.endsWith('corner') ? Math.SQRT2 : 1;
    rx = side.x * k;
    ry = side.y * k;
  }
  rx = Math.max(rx, 0.01);
  ry = Math.max(ry, 0.01);
  const transform: [[number, number, number], [number, number, number]] = [
    [(W * 0.5) / rx, 0, 0.5 - (cx * 0.5) / rx],
    [0, (H * 0.5) / ry, 0.5 - (cy * 0.5) / ry],
  ];
  return { transform, length: rx };
}

function parseGradient(value: string, w: number, h: number, ctx: Ctx): NPaint | null {
  const m = value.match(/^(repeating-)?(linear|radial)-gradient\((.*)\)$/i);
  if (!m) return null;
  if (m[1]) ctx.warnings.add(ctx.t('wRepeatingGradient'));
  const radial = m[2].toLowerCase() === 'radial';
  const args = splitTop(m[3]);
  let deg = 180;
  let radialSpec = '';
  if (args.length && !extractColor(args[0]).color) {
    const first = args.shift()!;
    if (!radial) deg = angleOf(first) ?? 180;
    else radialSpec = first;
  } else if (!radial && args.length && angleOf(args[0]) !== null) {
    deg = angleOf(args.shift()!)!;
  }
  const { transform, length } = radial ? radialTransform(radialSpec, w, h) : linearTransform(deg, w, h);

  const raw: { color: RGBA; pos: number | null }[] = [];
  for (const a of args) {
    const { color, rest } = extractColor(a);
    const c = parseColor(color, ctx) || { r: 0, g: 0, b: 0, a: 0 };
    const p = rest.trim().split(/\s+/).filter(Boolean)[0];
    let pos: number | null = null;
    if (p?.endsWith('%')) pos = parseFloat(p) / 100;
    else if (p?.endsWith('px')) pos = parseFloat(p) / (length || 1);
    raw.push({ color: c, pos });
  }
  if (raw.length < 2) return null;
  // Posições ausentes: primeiro 0, último 1, intermediários distribuídos.
  if (raw[0].pos === null) raw[0].pos = 0;
  if (raw[raw.length - 1].pos === null) raw[raw.length - 1].pos = 1;
  for (let i = 1; i < raw.length; i++) {
    if (raw[i].pos !== null) continue;
    let j = i;
    while (raw[j].pos === null) j++;
    const a = raw[i - 1].pos!;
    const b = raw[j].pos!;
    for (let k = i; k < j; k++) raw[k].pos = a + ((b - a) * (k - i + 1)) / (j - i + 1);
  }
  let last = 0;
  const stops = raw.map((s) => {
    last = Math.min(1, Math.max(last, s.pos!));
    return { position: r2(last * 1000) / 1000, color: s.color };
  });
  return { type: radial ? 'GRADIENT_RADIAL' : 'GRADIENT_LINEAR', stops, transform };
}

function urlOf(value: string): string | null {
  const m = value.match(/^url\(\s*(['"]?)(.*?)\1\s*\)$/);
  return m ? m[2] : null;
}

function backgroundPaints(cs: CSSStyleDeclaration, w: number, h: number, ctx: Ctx): NPaint[] {
  const paints: NPaint[] = [];
  const bg = parseColor(cs.backgroundColor, ctx);
  if (bg) paints.push({ type: 'SOLID', color: bg });
  if (cs.backgroundImage && cs.backgroundImage !== 'none') {
    const layers = splitTop(cs.backgroundImage);
    const sizes = splitTop(cs.backgroundSize);
    const repeats = splitTop(cs.backgroundRepeat);
    // No CSS a primeira camada fica por cima; no Figma é a última.
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i];
      const url = urlOf(layer);
      if (url) {
        const img = ctx.loaded.get(url);
        if (img && img.kind === 'raster') {
          const size = (sizes[i] || sizes[0] || 'auto').trim();
          const rep = (repeats[i] || repeats[0] || 'repeat').trim();
          const scaleMode = size === 'contain' ? 'FIT' : size === 'cover' ? 'FILL' : rep.startsWith('repeat') && size === 'auto' ? 'TILE' : 'FILL';
          paints.push({ type: 'IMAGE', imageId: img.id, scaleMode });
        } else {
          ctx.warnings.add(ctx.t('wBgImages'));
        }
        continue;
      }
      const g = parseGradient(layer, w, h, ctx);
      if (g) paints.push(g);
    }
  }
  return paints;
}

// ---------------------------------------------------------------------------
// Bordas, raios, sombras, efeitos
// ---------------------------------------------------------------------------

const SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const;

interface SideBorder {
  w: number;
  color: RGBA | null;
  style: string;
}

function sideBorders(cs: CSSStyleDeclaration, ctx: Ctx): SideBorder[] {
  return SIDES.map((s) => {
    const style = (cs as any)[`border${s}Style`] as string;
    const w = style === 'none' || style === 'hidden' ? 0 : px((cs as any)[`border${s}Width`]);
    return { w, color: w > 0 ? parseColor((cs as any)[`border${s}Color`], ctx) : null, style };
  });
}

const rgbaKey = (c: RGBA) => [c.r, c.g, c.b, c.a].map((v) => Math.round(v * 255)).join(',');

/** Cor da borda do frame: a usada pelo maior número de lados (o Figma só tem uma cor de stroke por nó). */
function strokeColorKey(sides: SideBorder[]): string | null {
  const count = new Map<string, { n: number; w: number }>();
  for (const s of sides) {
    if (!s.color) continue;
    const k = rgbaKey(s.color);
    const cur = count.get(k) || { n: 0, w: Infinity };
    count.set(k, { n: cur.n + 1, w: Math.min(cur.w, s.w) });
  }
  let best: string | null = null;
  let bestV = { n: 0, w: Infinity };
  for (const [k, v] of count) {
    if (v.n > bestV.n || (v.n === bestV.n && v.w < bestV.w)) {
      best = k;
      bestV = v;
    }
  }
  return best;
}

function strokeOf(cs: CSSStyleDeclaration, ctx: Ctx): NStroke | undefined {
  const sides = sideBorders(cs, ctx);
  const key = strokeColorKey(sides);
  if (!key) return undefined;
  const main = sides.find((s) => s.color && rgbaKey(s.color) === key)!;
  // Lados de outra cor ficam fora do stroke e viram faixas (borderBars).
  const weights = sides.map((s) => (s.color && rgbaKey(s.color) === key ? r2(s.w) : 0)) as [number, number, number, number];
  return { color: main.color!, weights, dashed: main.style === 'dashed' || main.style === 'dotted' };
}

/** Lados com cor diferente da borda principal (ex.: card cinza com topo azul): faixas absolutas por cima. */
function borderBars(cs: CSSStyleDeclaration, b: Box, ctx: Ctx): NFrame[] {
  const sides = sideBorders(cs, ctx);
  const key = strokeColorKey(sides);
  const bars: NFrame[] = [];
  sides.forEach((s, i) => {
    if (!s.color || rgbaKey(s.color) === key) return;
    const w = r2(s.w);
    const geom = [
      { x: b.x, y: b.y, w: b.w, h: w },
      { x: b.x + b.w - w, y: b.y, w, h: b.h },
      { x: b.x, y: b.y + b.h - w, w: b.w, h: w },
      { x: b.x, y: b.y, w, h: b.h },
    ][i];
    bars.push({
      type: 'FRAME',
      name: ctx.t((['layerBorderTop', 'layerBorderRight', 'layerBorderBottom', 'layerBorderLeft'] as const)[i]),
      ...geom,
      fills: [{ type: 'SOLID', color: s.color }],
      clip: false,
      children: [],
      absolute: true,
      sizingH: 'FIXED',
      sizingV: 'FIXED',
    });
  });
  return bars;
}

function radiusOf(cs: CSSStyleDeclaration, w: number, h: number): [number, number, number, number] | undefined {
  const corners = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius];
  const max = Math.min(w, h) / 2;
  const vals = corners.map((c) => {
    const first = (c || '0').split(/\s+/)[0];
    const v = first.endsWith('%') ? (parseFloat(first) / 100) * Math.min(w, h) : px(first);
    return r2(Math.min(v, max));
  }) as [number, number, number, number];
  return vals.some((v) => v > 0) ? vals : undefined;
}

function effectsOf(cs: CSSStyleDeclaration, ctx: Ctx): NEffect[] | undefined {
  const effects: NEffect[] = [];
  if (cs.boxShadow && cs.boxShadow !== 'none') {
    // No CSS a primeira sombra fica por cima; mantemos a ordem invertida para o Figma.
    for (const part of splitTop(cs.boxShadow).reverse()) {
      const { color, rest } = extractColor(part);
      const c = parseColor(color || 'rgba(0,0,0,1)', ctx);
      if (!c) continue;
      const nums = (rest.match(/-?[\d.]+(?:px)?/g) || []).map(px);
      effects.push({
        type: /\binset\b/.test(rest) ? 'INNER_SHADOW' : 'DROP_SHADOW',
        color: c,
        x: r2(nums[0] || 0),
        y: r2(nums[1] || 0),
        blur: r2(nums[2] || 0),
        spread: r2(nums[3] || 0),
      });
    }
  }
  const blur = (v: string) => {
    const m = (v || '').match(/blur\(\s*([\d.]+)px\s*\)/);
    return m ? parseFloat(m[1]) : 0;
  };
  const lb = blur(cs.filter);
  if (lb) effects.push({ type: 'LAYER_BLUR', radius: lb });
  const bb = blur((cs as any).backdropFilter || (cs as any).webkitBackdropFilter);
  if (bb) effects.push({ type: 'BACKGROUND_BLUR', radius: bb });
  return effects.length ? effects : undefined;
}

function hasBoxVisuals(cs: CSSStyleDeclaration, ctx: Ctx): boolean {
  return (
    !!parseColor(cs.backgroundColor, ctx) ||
    (cs.backgroundImage !== 'none' && !!cs.backgroundImage) ||
    !!strokeOf(cs, ctx) ||
    (cs.boxShadow !== 'none' && !!cs.boxShadow)
  );
}

// ---------------------------------------------------------------------------
// Nomes de camadas
// ---------------------------------------------------------------------------

function nameFor(el: Element): string {
  const explicit = el.getAttribute('data-figma-name') || el.getAttribute('data-name') || el.getAttribute('aria-label');
  if (explicit) return explicit.trim();
  const tag = el.tagName.toUpperCase();
  const friendly = FRIENDLY_TAGS[tag] || '';
  const cls = (el.getAttribute('class') || '').trim().split(/\s+/).filter((c) => c && !c.includes(':'))[0];
  if (cls) return friendly ? `${friendly} · ${cls}` : cls;
  if (el.id) return friendly ? `${friendly} · #${el.id}` : `#${el.id}`;
  return friendly || 'Frame';
}

// ---------------------------------------------------------------------------
// Geometria
// ---------------------------------------------------------------------------

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Padding + borda (o stroke do Figma não ocupa espaço). */
  inset: [number, number, number, number];
}

function boxOf(el: Element, cs: CSSStyleDeclaration, ctx: Ctx): Box {
  const r = el.getBoundingClientRect();
  const sx = ctx.win.scrollX;
  const sy = ctx.win.scrollY;
  return {
    x: r2(r.left + sx),
    y: r2(r.top + sy),
    w: r2(r.width),
    h: r2(r.height),
    inset: [
      px(cs.paddingTop) + px(cs.borderTopWidth),
      px(cs.paddingRight) + px(cs.borderRightWidth),
      px(cs.paddingBottom) + px(cs.borderBottomWidth),
      px(cs.paddingLeft) + px(cs.borderLeftWidth),
    ],
  };
}

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

/** Elemento vazio cujo ::before/::after mostra 1–2 caracteres (o padrão dos ícones de fonte). */
function isEmptyIconHost(el: Element, ctx: Ctx): boolean {
  if (el.children.length || (el.textContent || '').trim()) return false;
  return ['::before', '::after'].some((p) => {
    const m = (ctx.win.getComputedStyle(el, p).content || '').match(/^"([\s\S]*)"$/);
    return !!m && !!m[1].trim() && [...m[1].replace(/\\(["\\])/g, '$1')].length <= 2;
  });
}

function isPureInline(el: Element, ctx: Ctx): boolean {
  const cached = ctx.inlineCache.get(el);
  if (cached !== undefined) return cached;
  const tag = el.tagName.toUpperCase();
  let result: boolean;
  if (tag === 'BR') result = true;
  else if (REPLACED.has(tag) || SKIP_TAGS.has(tag) || el.hasAttribute('data-figma-component')) result = false;
  else {
    const cs = ctx.win.getComputedStyle(el);
    if (cs.display === 'none') result = true;
    else if (cs.display !== 'inline' && cs.display !== 'contents') result = false;
    else if (hasBoxVisuals(cs, ctx) && el.getClientRects().length === 1) result = false;
    // Ícone de fonte num <span>/<i> inline vazio: precisa virar caixa para chegar ao iconFontNode.
    else if (isEmptyIconHost(el, ctx)) result = false;
    else result = Array.from(el.children).every((c) => isPureInline(c, ctx));
  }
  ctx.inlineCache.set(el, result);
  return result;
}

function familiesOf(fontFamily: string): string[] {
  return splitTop(fontFamily)
    .map((f) => f.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

/**
 * Link que o Figma aceita como hyperlink: só http(s), mailto e tel. Âncoras ("#", "#secao"), javascript: e
 * endereços relativos (que no iframe do plugin viram about:srcdoc#...) são ignorados: o texto vem sem link.
 */
function linkOf(a: HTMLAnchorElement): string | undefined {
  const raw = (a.getAttribute('href') || '').trim();
  if (!raw || raw.startsWith('#')) return undefined;
  const resolved = a.href;
  return /^(https?:|mailto:|tel:)/i.test(resolved) ? resolved : undefined;
}

function textStyleOf(cs: CSSStyleDeclaration, ctx: Ctx, decoration: NTextStyle['decoration'], href?: string): NTextStyle {
  const tt = cs.textTransform;
  return {
    fontFamilies: familiesOf(cs.fontFamily),
    fontWeight: parseInt(cs.fontWeight, 10) || 400,
    italic: cs.fontStyle !== 'normal',
    fontSize: r2(px(cs.fontSize)),
    color: parseColor(cs.color, ctx) || { r: 0, g: 0, b: 0, a: 1 },
    letterSpacing: cs.letterSpacing === 'normal' ? 0 : r2(px(cs.letterSpacing)),
    decoration,
    textCase: tt === 'uppercase' ? 'UPPER' : tt === 'lowercase' ? 'LOWER' : tt === 'capitalize' ? 'TITLE' : 'ORIGINAL',
    href,
  };
}

function decorationOf(cs: CSSStyleDeclaration): NTextStyle['decoration'] | null {
  const line = (cs as any).textDecorationLine || cs.textDecoration || '';
  if (line.includes('underline')) return 'UNDERLINE';
  if (line.includes('line-through')) return 'STRIKETHROUGH';
  return null;
}

function lineHeightOf(cs: CSSStyleDeclaration): number | null {
  return cs.lineHeight === 'normal' ? null : r2(px(cs.lineHeight));
}

type TextGeom = 'content' | 'tight';

/**
 * Cria um nó de texto a partir de uma sequência de nós inline (texto, <b>, <a>, <br>...).
 * `geom`: 'content' = largura da caixa de conteúdo do bloco; 'tight' = largura real do texto
 * (itens anônimos de flex/grid). A altura vem sempre do texto real + meia-entrelinha.
 */
function buildText(nodes: Node[], block: Element, ctx: Ctx, geom: TextGeom, contentBox: Box | null): NText | null {
  const blockCs = ctx.win.getComputedStyle(block);
  const pieces: { text: string; style: NTextStyle }[] = [];
  const state = { lastSpace: true };

  const walk = (node: Node, parent: Element, deco: NTextStyle['decoration'], href?: string) => {
    if (node.nodeType === TEXT) {
      const pcs = ctx.win.getComputedStyle(parent);
      const text = collapse(node.nodeValue || '', pcs.whiteSpace, state);
      if (text) pieces.push({ text, style: textStyleOf(pcs, ctx, deco, href) });
      return;
    }
    if (node.nodeType !== ELEMENT) return;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (SKIP_TAGS.has(tag)) return;
    if (tag === 'BR') {
      pieces.push({ text: '\n', style: textStyleOf(ctx.win.getComputedStyle(parent), ctx, deco, href) });
      state.lastSpace = true;
      return;
    }
    const cs = ctx.win.getComputedStyle(el);
    if (cs.display === 'none') return;
    const d = decorationOf(cs) || deco;
    const h = tag === 'A' ? linkOf(el as HTMLAnchorElement) ?? href : href;
    el.childNodes.forEach((c) => walk(c, el, d, h));
  };

  const baseDeco = decorationOf(blockCs) || 'NONE';
  const baseHref = block.tagName.toUpperCase() === 'A' ? linkOf(block as HTMLAnchorElement) : undefined;
  nodes.forEach((n) => walk(n, n.nodeType === ELEMENT ? (n.parentElement || block) : block, baseDeco, baseHref));

  let characters = pieces.map((p) => p.text).join('');
  const trimmedEnd = characters.replace(/[ \n]+$/, '');
  if (!trimmedEnd.trim()) return null;
  characters = trimmedEnd;

  // Estilo base = o que cobre mais caracteres; o resto vira segmentos.
  const weight = new Map<string, number>();
  for (const p of pieces) {
    const k = JSON.stringify(p.style);
    weight.set(k, (weight.get(k) || 0) + p.text.length);
  }
  const baseKey = [...weight.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const style = JSON.parse(baseKey) as NTextStyle;
  const segments: NTextSegment[] = [];
  let pos = 0;
  for (const p of pieces) {
    const start = pos;
    const end = Math.min(pos + p.text.length, characters.length);
    pos += p.text.length;
    if (end <= start || JSON.stringify(p.style) === baseKey) continue;
    const prev = segments[segments.length - 1];
    if (prev && prev.end === start && JSON.stringify(prev.style) === JSON.stringify(p.style)) prev.end = end;
    else segments.push({ start, end, style: p.style });
  }

  // Geometria real do texto.
  const range = ctx.doc.createRange();
  range.setStartBefore(nodes[0]);
  range.setEndAfter(nodes[nodes.length - 1]);
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0.5 && r.height > 0.5);
  if (!rects.length) return null;
  let left = Math.min(...rects.map((r) => r.left));
  let right = Math.max(...rects.map((r) => r.right));
  let top = Math.min(...rects.map((r) => r.top));
  let bottom = Math.max(...rects.map((r) => r.bottom));
  const lh = lineHeightOf(blockCs);
  const firstH = rects[0].height;
  if (lh && lh > firstH) {
    top -= (lh - firstH) / 2;
    bottom += (lh - firstH) / 2;
  }
  const tightW = right - left;
  if (geom === 'content' && contentBox) {
    left = contentBox.x - ctx.win.scrollX + contentBox.inset[3];
    right = contentBox.x - ctx.win.scrollX + contentBox.w - contentBox.inset[1];
  }
  const lineBox = lh || style.fontSize * 1.25;
  const singleLine = bottom - top <= lineBox * 1.5 && !characters.includes('\n');

  const ta = blockCs.textAlign;
  const node: NText = {
    type: 'TEXT',
    name: block.getAttribute('data-figma-name') || '',
    x: r2(left + ctx.win.scrollX),
    y: r2(top + ctx.win.scrollY),
    w: r2(right - left),
    h: r2(bottom - top),
    characters,
    style,
    segments,
    lineHeight: lh,
    align: ta === 'center' ? 'CENTER' : ta === 'right' || ta === 'end' ? 'RIGHT' : ta === 'justify' ? 'JUSTIFIED' : 'LEFT',
    truncate: blockCs.textOverflow === 'ellipsis' && blockCs.whiteSpace === 'nowrap',
    sizingH: 'FIXED',
    sizingV: 'HUG',
  };
  ctx.meta.set(
    node,
    metaOf(null, {
      hugH: singleLine && !node.truncate && (geom === 'tight' || near(tightW, right - left, 2)),
      hugV: true,
    }),
  );
  return node;
}

function collapse(raw: string, ws: string, state: { lastSpace: boolean }): string {
  if (ws === 'pre' || ws === 'pre-wrap' || ws === 'break-spaces') {
    if (raw) state.lastSpace = /[\s]$/.test(raw);
    return raw;
  }
  let s = raw.replace(/\r\n?/g, '\n');
  s = ws === 'pre-line' ? s.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n') : s.replace(/[ \t\n\f]+/g, ' ');
  if (state.lastSpace && s.startsWith(' ')) s = s.slice(1);
  if (s) state.lastSpace = s.endsWith(' ') || s.endsWith('\n');
  return s;
}

// ---------------------------------------------------------------------------
// Elementos
// ---------------------------------------------------------------------------

function isFlexOrGrid(cs: CSSStyleDeclaration) {
  return /flex|grid/.test(cs.display);
}

function emptyFrame(el: Element, cs: CSSStyleDeclaration, b: Box, ctx: Ctx): NFrame {
  const opacity = parseFloat(cs.opacity);
  const frame: NFrame = {
    type: 'FRAME',
    name: nameFor(el),
    x: b.x,
    y: b.y,
    w: b.w,
    h: b.h,
    fills: backgroundPaints(cs, b.w, b.h, ctx),
    stroke: strokeOf(cs, ctx),
    radius: radiusOf(cs, b.w, b.h),
    effects: effectsOf(cs, ctx),
    clip: cs.overflowX !== 'visible' || cs.overflowY !== 'visible',
    children: [],
    sizingH: 'FIXED',
    sizingV: 'FIXED',
  };
  if (opacity < 1) frame.opacity = r2(opacity);
  if (cs.position === 'absolute' || cs.position === 'fixed') frame.absolute = true;
  const comp = el.getAttribute('data-figma-component');
  if (comp) frame.component = comp;
  ctx.meta.set(frame, metaOf(cs, { block: BLOCK_DISPLAYS.test(cs.display) && !REPLACED.has(el.tagName.toUpperCase()) }));
  return frame;
}

function collectChildren(el: Element, ctx: Ctx, box: Box): NNode[] {
  const cs = ctx.win.getComputedStyle(el);
  // Texto que divide a linha com caixas inline (inline-block, input, img...) usa a largura real.
  const sharesLine = Array.from(el.children).some((c) => {
    if (isPureInline(c, ctx)) return false;
    const d = ctx.win.getComputedStyle(c).display;
    return d.startsWith('inline') && d !== 'none';
  });
  const geom: TextGeom = isFlexOrGrid(cs) || sharesLine || cs.display.startsWith('inline') ? 'tight' : 'content';
  const out: NNode[] = [];
  let run: Node[] = [];
  const flush = () => {
    if (run.length) {
      const t = buildText(run, el, ctx, geom, box);
      if (t) out.push(t);
      run = [];
    }
  };
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === TEXT) {
      run.push(child);
      continue;
    }
    if (child.nodeType !== ELEMENT) continue;
    const ce = child as Element;
    if (SKIP_TAGS.has(ce.tagName.toUpperCase()) || ce.hasAttribute('data-figma-ignore')) continue;
    if (isPureInline(ce, ctx)) {
      run.push(ce);
      continue;
    }
    flush();
    const r = serializeElement(ce, ctx);
    if (Array.isArray(r)) out.push(...r);
    else if (r) out.push(r);
  }
  flush();
  return out;
}

function isTextOnly(el: Element, ctx: Ctx): boolean {
  let hasText = false;
  for (const c of Array.from(el.childNodes)) {
    if (c.nodeType === TEXT) {
      if ((c.nodeValue || '').trim()) hasText = true;
    } else if (c.nodeType === ELEMENT) {
      if (!isPureInline(c as Element, ctx)) return false;
      if (((c as Element).textContent || '').trim()) hasText = true;
    }
  }
  return hasText;
}

/**
 * Ícone de fonte (Font Awesome, Glyphicons, Material Icons via ::before/::after): elemento vazio cujo
 * pseudo-elemento mostra 1 glifo. O Figma não tem essas fontes, então o glifo é desenhado num canvas
 * com a fonte que a própria página carregou e entra como imagem (2x) do tamanho do elemento.
 */
function iconFontNode(el: Element, cs: CSSStyleDeclaration, b: Box, ctx: Ctx): NFrame | null {
  if (el.children.length || (el.textContent || '').trim()) return null;
  if (b.w < 1 || b.h < 1) return null;
  for (const pseudo of ['::before', '::after']) {
    const ps = ctx.win.getComputedStyle(el, pseudo);
    const m = (ps.content || '').match(/^"([\s\S]*)"$/);
    if (!m) continue;
    const text = m[1].replace(/\\(["\\])/g, '$1');
    if (!text.trim() || [...text].length > 2) continue;
    const scale = 2;
    const canvas = ctx.doc.createElement('canvas');
    canvas.width = Math.ceil(b.w * scale);
    canvas.height = Math.ceil(b.h * scale);
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.scale(scale, scale);
    g.font = `${ps.fontStyle} ${ps.fontWeight} ${ps.fontSize} ${ps.fontFamily}`;
    g.fillStyle = ps.color;
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    const mt = g.measureText(text);
    const gw = mt.actualBoundingBoxRight + mt.actualBoundingBoxLeft;
    const gh = mt.actualBoundingBoxAscent + mt.actualBoundingBoxDescent;
    if (gw <= 0 || gh <= 0) continue;
    // Glifo centralizado na caixa do elemento (é como os ícones de fonte costumam ser usados).
    const x0 = b.w / 2 - (mt.actualBoundingBoxRight - mt.actualBoundingBoxLeft) / 2;
    const y0 = b.h / 2 + (mt.actualBoundingBoxAscent - mt.actualBoundingBoxDescent) / 2;
    g.fillText(text, x0, y0);
    const b64 = canvas.toDataURL('image/png').split(',')[1];
    if (!b64) return null;
    const id = `img${++ctx.imageSeq}`;
    ctx.images[id] = b64;
    const frame = emptyFrame(el, cs, b, ctx);
    frame.name = `${ctx.t('layerIcon')} · ${nameFor(el)}`;
    frame.fills.push({ type: 'IMAGE', imageId: id, scaleMode: 'FIT' });
    return frame;
  }
  return null;
}

function serializeElement(el: Element, ctx: Ctx): NNode | NNode[] | null {
  const tag = el.tagName.toUpperCase();
  if (SKIP_TAGS.has(tag) || el.hasAttribute('data-figma-ignore')) return null;
  const cs = ctx.win.getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return null;
  if (cs.display === 'contents') {
    return collectChildren(el, ctx, boxOf(el, cs, ctx));
  }
  const b = boxOf(el, cs, ctx);

  if (tag === 'SVG') return b.w > 0 && b.h > 0 ? svgNode(el, cs, b, ctx) : null;
  if (tag === 'IMG' || tag === 'PICTURE') return imageNode(tag === 'PICTURE' ? el.querySelector('img') || el : el, cs, b, ctx);
  if (tag === 'CANVAS') return canvasNode(el as HTMLCanvasElement, cs, b, ctx);
  if (tag === 'VIDEO' || tag === 'IFRAME' || tag === 'OBJECT' || tag === 'EMBED' || tag === 'AUDIO') return placeholder(el, cs, b, ctx);
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return formControl(el, cs, b, ctx);
  const icon = iconFontNode(el, cs, b, ctx);
  if (icon) return icon;

  // Bloco só de texto, sem caixa visual e sem padding: vira um TEXT direto (sem frame em volta).
  const noBox =
    !hasBoxVisuals(cs, ctx) &&
    b.inset.every((v) => v === 0) &&
    !el.hasAttribute('data-figma-component') &&
    !(parseFloat(cs.opacity) < 1) &&
    cs.position !== 'absolute' &&
    cs.position !== 'fixed' &&
    tag !== 'BODY';
  if (noBox && isTextOnly(el, ctx)) {
    const t = buildText(Array.from(el.childNodes), el, ctx, 'content', b);
    if (t && near(t.h, b.h, 2)) {
      if (el.getAttribute('data-figma-name')) t.name = el.getAttribute('data-figma-name')!;
      const m = ctx.meta.get(t)!;
      m.grow = px(cs.flexGrow);
      m.alignSelf = cs.alignSelf;
      m.block = BLOCK_DISPLAYS.test(cs.display);
      return t;
    }
  }

  const frame = emptyFrame(el, cs, b, ctx);
  frame.children = collectChildren(el, ctx, b);
  if ((b.w < 0.5 || b.h < 0.5) && (frame.clip || frame.children.length === 0)) {
    // Espaçador vazio num flex/grid (ex.: célula vazia com flex: 1): ocupa espaço no eixo principal
    // e, se sumisse, os irmãos se redistribuiriam no Figma.
    const parentDisplay = el.parentElement ? ctx.win.getComputedStyle(el.parentElement).display : '';
    const occupiesSpace = b.w >= 0.5 || b.h >= 0.5;
    if (!(occupiesSpace && /flex|grid/.test(parentDisplay) && frame.children.length === 0)) return null;
  }
  inferLayout(frame, el, cs, b, ctx);
  strokesIntoLayout(frame);
  frame.children.push(...borderBars(cs, b, ctx));
  return frame;
}

/**
 * O padding inferido é medido a partir da caixa com borda (como o CSS desenha). No Figma, com
 * "strokes included in layout", a borda soma ao padding sozinha: assim o painel mostra o padding do CSS
 * (16/10) em vez de 17/11.
 */
function strokesIntoLayout(frame: NFrame) {
  if (!frame.layout || !frame.stroke) return;
  const w = frame.stroke.weights;
  frame.layout.padding = frame.layout.padding.map((p, i) => Math.max(0, r2(p - w[i]))) as [number, number, number, number];
  frame.strokesInLayout = true;
}

function svgNode(el: Element, cs: CSSStyleDeclaration, b: Box, ctx: Ctx): NSvg {
  // Copia os estilos calculados para atributos: o Figma não enxerga as regras CSS da página.
  const clone = el.cloneNode(true) as Element;
  const src = [el, ...Array.from(el.querySelectorAll('*'))];
  const dst = [clone, ...Array.from(clone.querySelectorAll('*'))];
  const props = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'opacity', 'fill-opacity', 'stroke-opacity', 'fill-rule'];
  src.forEach((s, i) => {
    const tag = s.tagName.toLowerCase();
    if (!/^(svg|g|path|circle|rect|line|polyline|polygon|ellipse|text|tspan|use)$/.test(tag)) return;
    const scs = ctx.win.getComputedStyle(s);
    for (const p of props) {
      let v = scs.getPropertyValue(p);
      if (!v) continue;
      if (v === 'currentcolor' || v === 'currentColor') v = scs.color;
      dst[i].setAttribute(p, v);
    }
    dst[i].removeAttribute('class');
    dst[i].removeAttribute('style');
  });
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(b.w));
  clone.setAttribute('height', String(b.h));
  const node: NSvg = {
    type: 'SVG',
    name: nameFor(el) === 'Frame' ? 'Icon' : nameFor(el),
    x: b.x,
    y: b.y,
    w: b.w,
    h: b.h,
    svg: new XMLSerializer().serializeToString(clone),
    sizingH: 'FIXED',
    sizingV: 'FIXED',
  };
  if (cs.position === 'absolute' || cs.position === 'fixed') node.absolute = true;
  if (parseFloat(cs.opacity) < 1) node.opacity = r2(parseFloat(cs.opacity));
  ctx.meta.set(node, metaOf(cs, { block: false }));
  return node;
}

function imageNode(el: Element, cs: CSSStyleDeclaration, b: Box, ctx: Ctx): NNode | null {
  if (b.w < 0.5 || b.h < 0.5) return null;
  const img = el as HTMLImageElement;
  const url = img.currentSrc || img.src || '';
  const loaded = ctx.loaded.get(url);
  if (loaded && loaded.kind === 'svg') {
    const n: NSvg = { type: 'SVG', name: nameFor(el), x: b.x, y: b.y, w: b.w, h: b.h, svg: loaded.svg, sizingH: 'FIXED', sizingV: 'FIXED' };
    if (cs.position === 'absolute' || cs.position === 'fixed') n.absolute = true;
    ctx.meta.set(n, metaOf(cs, { block: false }));
    return n;
  }
  const frame = emptyFrame(el, cs, b, ctx);
  frame.name = img.alt ? `Image · ${img.alt}` : nameFor(el);
  frame.clip = true;
  if (loaded && loaded.kind === 'raster') {
    // object-fit padrão do CSS é "fill" = esticar. No Figma isso é CROP com transformação identidade;
    // o "Fill" do Figma equivale ao "cover" do CSS (cobre e recorta).
    const fit = cs.objectFit;
    const scaleMode = fit === 'cover' ? 'FILL' : fit === 'contain' || fit === 'scale-down' || fit === 'none' ? 'FIT' : 'CROP';
    frame.fills.push({ type: 'IMAGE', imageId: loaded.id, scaleMode });
  } else {
    frame.fills.push({ type: 'SOLID', color: { r: 0.9, g: 0.9, b: 0.92, a: 1 } });
    frame.name += ' ' + ctx.t('layerUnavailable');
    ctx.warnings.add(ctx.t('wImages'));
  }
  return frame;
}

function canvasNode(el: HTMLCanvasElement, cs: CSSStyleDeclaration, b: Box, ctx: Ctx): NNode | null {
  if (b.w < 0.5 || b.h < 0.5) return null;
  const frame = emptyFrame(el, cs, b, ctx);
  frame.clip = true;
  try {
    const data = el.toDataURL('image/png').split(',')[1];
    const id = `img${++ctx.imageSeq}`;
    ctx.images[id] = data;
    frame.fills.push({ type: 'IMAGE', imageId: id, scaleMode: 'FILL' });
  } catch {
    frame.fills.push({ type: 'SOLID', color: { r: 0.9, g: 0.9, b: 0.92, a: 1 } });
    ctx.warnings.add(ctx.t('wCanvas'));
  }
  return frame;
}

function placeholder(el: Element, cs: CSSStyleDeclaration, b: Box, ctx: Ctx): NNode | null {
  if (b.w < 0.5 || b.h < 0.5) return null;
  const frame = emptyFrame(el, cs, b, ctx);
  const poster = el.getAttribute('poster');
  const loaded = poster ? ctx.loaded.get(new URL(poster, ctx.doc.baseURI).href) : null;
  frame.fills.push(
    loaded && loaded.kind === 'raster'
      ? { type: 'IMAGE', imageId: loaded.id, scaleMode: 'FILL' }
      : { type: 'SOLID', color: { r: 0.15, g: 0.15, b: 0.17, a: 1 } },
  );
  frame.clip = true;
  return frame;
}

function formControl(el: Element, cs: CSSStyleDeclaration, b: Box, ctx: Ctx): NNode | null {
  if (b.w < 0.5 || b.h < 0.5) return null;
  const frame = emptyFrame(el, cs, b, ctx);
  const input = el as HTMLInputElement;
  const type = (input.type || '').toLowerCase();
  if (type === 'hidden') return null;
  if (type === 'checkbox' || type === 'radio') {
    const accent = parseColor(cs.accentColor, ctx) || { r: 0.15, g: 0.39, b: 0.92, a: 1 };
    if (!frame.stroke) frame.stroke = { color: { r: 0.55, g: 0.57, b: 0.62, a: 1 }, weights: [1, 1, 1, 1], dashed: false };
    if (!frame.radius) frame.radius = type === 'radio' ? [b.w / 2, b.w / 2, b.w / 2, b.w / 2] : [3, 3, 3, 3];
    if (input.checked) frame.fills = [{ type: 'SOLID', color: accent }];
    frame.name = type === 'radio' ? 'Radio' : 'Checkbox';
    return frame;
  }
  let value = '';
  let placeholderText = false;
  if (el.tagName.toUpperCase() === 'SELECT') {
    const sel = el as HTMLSelectElement;
    value = sel.options[sel.selectedIndex]?.text || '';
  } else {
    value = input.value;
    if (!value) {
      value = input.placeholder || '';
      placeholderText = true;
    }
  }
  if (type === 'password' && !placeholderText) value = '•'.repeat(value.length);
  if (value) {
    const tcs = placeholderText ? ctx.win.getComputedStyle(el, '::placeholder') : cs;
    const style = textStyleOf(cs, ctx, 'NONE');
    style.color = parseColor(tcs.color, ctx) || style.color;
    const lh = lineHeightOf(cs) || style.fontSize * 1.25;
    const contentH = b.h - b.inset[0] - b.inset[2];
    const top = el.tagName.toUpperCase() === 'TEXTAREA' ? 0 : Math.max(0, (contentH - lh) / 2);
    const t: NText = {
      type: 'TEXT',
      name: '',
      x: b.x + b.inset[3],
      y: r2(b.y + b.inset[0] + top),
      w: r2(b.w - b.inset[1] - b.inset[3]),
      h: r2(Math.min(lh, contentH > 0 ? contentH : lh)),
      characters: value,
      style,
      segments: [],
      lineHeight: lineHeightOf(cs),
      align: cs.textAlign === 'center' ? 'CENTER' : cs.textAlign === 'right' ? 'RIGHT' : 'LEFT',
      truncate: true,
      sizingH: 'FILL',
      sizingV: 'HUG',
    };
    ctx.meta.set(t, metaOf(null, { hugV: true }));
    frame.children = [t];
  }
  inferLayout(frame, el, cs, b, ctx);
  strokesIntoLayout(frame);
  return frame;
}

// ---------------------------------------------------------------------------
// Inferência de auto-layout
// ---------------------------------------------------------------------------

interface Span {
  s: number; // início no eixo
  e: number; // fim no eixo
}

function spanOf(n: NNode, horizontal: boolean): Span {
  return horizontal ? { s: n.x, e: n.x + n.w } : { s: n.y, e: n.y + n.h };
}

function stacked(nodes: NNode[], horizontal: boolean): boolean {
  const sorted = [...nodes].sort((a, b) => spanOf(a, horizontal).s - spanOf(b, horizontal).s);
  for (let i = 1; i < sorted.length; i++) {
    if (spanOf(sorted[i], horizontal).s < spanOf(sorted[i - 1], horizontal).e - TOL) return false;
  }
  return true;
}

function cssAlign(v: string): Align | 'SPACE_BETWEEN' | null {
  if (/space-between/.test(v)) return 'SPACE_BETWEEN';
  if (/center/.test(v)) return 'CENTER';
  if (/(flex-)?end|right/.test(v)) return 'MAX';
  if (/(flex-)?start|left|normal|stretch|baseline/.test(v)) return 'MIN';
  return null;
}

interface Attempt {
  layout: NAutoLayout;
  fill: boolean[];
}

function tryLayout(
  frame: NFrame,
  kids: NNode[],
  horizontal: boolean,
  pad: [number, number, number, number],
  cs: CSSStyleDeclaration,
  isFlex: boolean,
  canFill: (k: NNode) => boolean,
): Attempt | null {
  const [pt, pr, pb, pl] = pad;
  const S = horizontal ? frame.x + pl : frame.y + pt;
  const E = horizontal ? frame.x + frame.w - pr : frame.y + frame.h - pb;
  const CS = horizontal ? frame.y + pt : frame.x + pl;
  const CE = horizontal ? frame.y + frame.h - pb : frame.x + frame.w - pr;
  if (E < S - TOL || CE < CS - TOL) return null;

  // Eixo principal
  const spans = kids.map((k) => spanOf(k, horizontal));
  const gaps: number[] = [];
  for (let i = 1; i < spans.length; i++) gaps.push(spans[i].s - spans[i - 1].e);
  const lead = spans[0].s - S;
  const trail = E - spans[spans.length - 1].e;
  const cssJustify = isFlex ? cssAlign(cs.justifyContent) : 'MIN';
  let primary: NAutoLayout['primary'];
  let gap = 0;
  if (cssJustify === 'SPACE_BETWEEN' && kids.length > 1) {
    if (!near(lead, 0) || !near(trail, 0)) return null;
    primary = 'SPACE_BETWEEN';
  } else {
    if (gaps.length) {
      const sorted = [...gaps].sort((a, b) => a - b);
      gap = sorted[Math.floor(sorted.length / 2)];
      if (!gaps.every((g) => near(g, gap))) return null;
    }
    if (near(lead, 0)) primary = 'MIN';
    else if (near(lead, trail)) primary = 'CENTER';
    else if (near(trail, 0) && cssJustify !== 'MIN') primary = 'MAX';
    else return null; // cai no padding geométrico (absorve margens)
    // Desempate quando o conteúdo ocupa tudo: respeita o CSS.
    if (near(lead, 0) && near(trail, 0) && cssJustify && cssJustify !== 'SPACE_BETWEEN') primary = cssJustify;
  }

  // Eixo cruzado
  const fill: boolean[] = [];
  let allowed = new Set<Align>(['MIN', 'CENTER', 'MAX']);
  const crossSize = CE - CS;
  kids.forEach((k) => {
    const c = spanOf(k, !horizontal);
    const isFill = canFill(k) && near(c.e - c.s, crossSize) && near(c.s, CS);
    fill.push(isFill);
    if (isFill) return;
    const ok = new Set<Align>();
    if (near(c.s, CS)) ok.add('MIN');
    if (near(c.e, CE)) ok.add('MAX');
    if (near((c.s + c.e) / 2, (CS + CE) / 2)) ok.add('CENTER');
    allowed = new Set([...allowed].filter((a) => ok.has(a)));
  });
  if (!allowed.size) return null;
  let counter: NAutoLayout['counter'];
  const cssItems = isFlex ? cs.alignItems : 'normal';
  if (isFlex && horizontal && /baseline/.test(cssItems)) counter = 'BASELINE';
  else {
    const pref = cssAlign(cssItems);
    counter = pref && pref !== 'SPACE_BETWEEN' && allowed.has(pref) ? pref : (['MIN', 'CENTER', 'MAX'] as Align[]).find((a) => allowed.has(a))!;
  }

  return {
    layout: {
      mode: horizontal ? 'HORIZONTAL' : 'VERTICAL',
      wrap: false,
      gap: snap(gap),
      crossGap: 0,
      padding: pad.map(snap) as [number, number, number, number],
      primary,
      counter,
    },
    fill,
  };
}

function finalizeFixed(frame: NFrame, ctx: Ctx) {
  for (const c of frame.children) {
    const m = ctx.meta.get(c);
    c.sizingH = m?.hugH ? 'HUG' : 'FIXED';
    c.sizingV = m?.hugV ? 'HUG' : 'FIXED';
  }
  ctx.meta.get(frame)!.hugH = false;
  ctx.meta.get(frame)!.hugV = false;
}

function inferLayout(frame: NFrame, el: Element, cs: CSSStyleDeclaration, b: Box, ctx: Ctx) {
  const kids = frame.children.filter((c) => !c.absolute);
  if (!ctx.opts.autoLayout || !kids.length || el.getAttribute('data-figma-layout') === 'none') {
    finalizeFixed(frame, ctx);
    return;
  }
  const isFlex = /flex/.test(cs.display);
  let horizontal: boolean | null;
  if (isFlex) horizontal = cs.flexDirection.startsWith('row');
  else if (kids.length === 1) horizontal = false;
  else horizontal = stacked(kids, false) ? false : stacked(kids, true) ? true : null;
  if (horizontal === null) {
    finalizeFixed(frame, ctx);
    return;
  }
  const H = horizontal;
  const sorted = [...kids].sort((a, b2) => spanOf(a, H).s - spanOf(b2, H).s);
  const multiLine = !stacked(kids, H);
  const isGrid = /grid/.test(cs.display);
  // Só vira FILL no eixo cruzado quem de fato "estica" no CSS; tamanho igual por coincidência não conta.
  const canFill = (k: NNode) => {
    const m = ctx.meta.get(k);
    if (!m) return false;
    if (isFlex) return /normal|stretch/.test(!m.alignSelf || m.alignSelf === 'auto' ? cs.alignItems : m.alignSelf);
    if (isGrid) return true;
    if (!H) return k.type === 'TEXT' || m.block;
    return /table/.test(cs.display);
  };

  let attempt: Attempt | null = null;
  if (isFlex && cs.flexWrap !== 'nowrap' && multiLine) {
    if (!H) {
      finalizeFixed(frame, ctx);
      return;
    }
    // Flex com quebra de linha: confia no CSS.
    const j = cssAlign(cs.justifyContent);
    attempt = {
      layout: {
        mode: 'HORIZONTAL',
        wrap: true,
        gap: snap(cs.columnGap === 'normal' ? 0 : px(cs.columnGap)),
        crossGap: snap(cs.rowGap === 'normal' ? 0 : px(cs.rowGap)),
        padding: b.inset.map(snap) as [number, number, number, number],
        primary: j || 'MIN',
        counter: 'MIN',
      },
      fill: sorted.map(() => false),
    };
    // Com quebra de linha a ordem visual é a do DOM, não a da coordenada x.
    sorted.splice(0, sorted.length, ...kids);
  } else {
    if (multiLine && !isFlex) {
      finalizeFixed(frame, ctx);
      return;
    }
    attempt = tryLayout(frame, sorted, H, b.inset, cs, isFlex, canFill);
    if (!attempt) {
      // Padding geométrico: absorve margens dos filhos.
      const ss = sorted.map((k) => spanOf(k, H));
      const cc = sorted.map((k) => spanOf(k, !H));
      const mainStart = ss[0].s - (H ? frame.x : frame.y);
      const mainEnd = (H ? frame.x + frame.w : frame.y + frame.h) - ss[ss.length - 1].e;
      const crossStart = Math.min(...cc.map((c) => c.s)) - (H ? frame.y : frame.x);
      const crossEnd = (H ? frame.y + frame.h : frame.x + frame.w) - Math.max(...cc.map((c) => c.e));
      if ([mainStart, mainEnd, crossStart, crossEnd].every((v) => v >= -TOL)) {
        const p = (v: number) => Math.max(0, v);
        const pad: [number, number, number, number] = H
          ? [p(crossStart), p(mainEnd), p(crossEnd), p(mainStart)]
          : [p(mainStart), p(crossEnd), p(mainEnd), p(crossStart)];
        attempt = tryLayout(frame, sorted, H, pad, { justifyContent: 'normal', alignItems: 'normal' } as CSSStyleDeclaration, false, canFill);
      }
    }
  }
  if (!attempt) {
    finalizeFixed(frame, ctx);
    return;
  }
  // Se todos os filhos preenchem o eixo cruzado, os que sabem "abraçar" o próprio conteúdo
  // passam a HUG: assim o frame pai também pode abraçar (padrão idiomático do Figma).
  if (!attempt.layout.wrap && attempt.fill.every(Boolean)) {
    sorted.forEach((k, i) => {
      const m = ctx.meta.get(k);
      const contentSized = k.type === 'TEXT' || !m?.block;
      if (m && contentSized && (H ? m.hugV : m.hugH)) attempt!.fill[i] = false;
    });
  }

  frame.layout = attempt.layout;
  // Reordena filhos em fluxo pela posição visual (row-reverse etc.), mantendo os absolutos no fim.
  frame.children = [...sorted, ...frame.children.filter((c) => c.absolute)];

  const L = attempt.layout;
  // No Figma, FILL divide o espaço igualmente. Só usamos FILL se os itens que crescem
  // têm o mesmo flex-grow e o mesmo tamanho final; senão mantemos as larguras exatas.
  const growers = isFlex ? sorted.filter((k) => (ctx.meta.get(k)?.grow || 0) > 0) : [];
  const equalGrow =
    growers.length > 0 &&
    growers.every((k) => ctx.meta.get(k)!.grow === ctx.meta.get(growers[0])!.grow) &&
    growers.every((k) => near(H ? k.w : k.h, H ? growers[0].w : growers[0].h));
  let anyGrow = false;
  sorted.forEach((k, i) => {
    const m = ctx.meta.get(k) || metaOf(null);
    const grows = equalGrow && m.grow > 0;
    anyGrow = anyGrow || grows;
    const mainS: Sizing = grows ? 'FILL' : (H ? m.hugH : m.hugV) ? 'HUG' : 'FIXED';
    const crossS: Sizing = attempt!.fill[i] && !L.wrap ? 'FILL' : (H ? m.hugV : m.hugH) ? 'HUG' : 'FIXED';
    k.sizingH = H ? mainS : crossS;
    k.sizingV = H ? crossS : mainS;
  });
  for (const c of frame.children.filter((c) => c.absolute)) {
    const m = ctx.meta.get(c);
    c.sizingH = m?.hugH ? 'HUG' : 'FIXED';
    c.sizingV = m?.hugV ? 'HUG' : 'FIXED';
  }

  // O próprio frame "abraça" o conteúdo em cada eixo?
  const [pt, pr, pbt, pl] = L.padding;
  const mainPad = H ? pl + pr : pt + pbt;
  const crossPad = H ? pt + pbt : pl + pr;
  const mainSize = H ? frame.w : frame.h;
  const crossSize = H ? frame.h : frame.w;
  const sumMain = sorted.reduce((s, k) => s + (H ? k.w : k.h), 0) + L.gap * (sorted.length - 1) + mainPad;
  const nonFill = sorted.filter((_, i) => !attempt!.fill[i]);
  const maxCross = Math.max(0, ...nonFill.map((k) => (H ? k.h : k.w))) + crossPad;
  const hugMain = !L.wrap && L.primary !== 'SPACE_BETWEEN' && !anyGrow && near(sumMain, mainSize);
  const hugCross = !L.wrap && nonFill.length > 0 && near(maxCross, crossSize);
  const meta = ctx.meta.get(frame)!;
  meta.hugH = H ? hugMain : hugCross;
  meta.hugV = H ? hugCross : hugMain;
}

// ---------------------------------------------------------------------------
// Imagens (pré-carregadas antes da varredura síncrona)
// ---------------------------------------------------------------------------

function isSupportedRaster(b: Uint8Array) {
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  const jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  const gif = b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46;
  return png || jpg || gif;
}

async function loadImage(url: string, ctx: Ctx): Promise<Loaded> {
  // Uma imagem lenta não pode travar a captura inteira: depois de 15s ela vira placeholder.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 15000);
  try {
    const res = await fetch(url, { signal: abort.signal });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (/svg/.test(blob.type) || /\.svg(\?|#|$)/i.test(url) || url.startsWith('data:image/svg')) {
      const text = await blob.text();
      if (text.includes('<svg')) return { kind: 'svg', svg: text };
    }
    let bytes = new Uint8Array(await blob.arrayBuffer());
    const bmp = await createImageBitmap(blob);
    const max = 4096;
    if (!isSupportedRaster(bytes) || Math.max(bmp.width, bmp.height) > max) {
      const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const canvas = ctx.doc.createElement('canvas');
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!png) return null;
      bytes = new Uint8Array(await png.arrayBuffer());
    }
    bmp.close();
    const id = `img${++ctx.imageSeq}`;
    ctx.images[id] = toBase64(bytes);
    return { kind: 'raster', id };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function prefetchImages(ctx: Ctx) {
  const urls = new Set<string>();
  ctx.doc.querySelectorAll('img').forEach((img) => {
    const u = (img as HTMLImageElement).currentSrc || (img as HTMLImageElement).src;
    if (u) urls.add(u);
  });
  ctx.doc.querySelectorAll('video[poster]').forEach((v) => urls.add(new URL(v.getAttribute('poster')!, ctx.doc.baseURI).href));
  ctx.doc.querySelectorAll('body *').forEach((el) => {
    const bg = ctx.win.getComputedStyle(el).backgroundImage;
    if (!bg || bg === 'none') return;
    for (const layer of splitTop(bg)) {
      const u = urlOf(layer);
      if (u) urls.add(u);
    }
  });
  await Promise.all(
    [...urls].map(async (u) => {
      ctx.loaded.set(u, await loadImage(u, ctx));
    }),
  );
}

// ---------------------------------------------------------------------------
// Tokens (custom properties de cor em :root)
// ---------------------------------------------------------------------------

function collectTokens(ctx: Ctx): NToken[] {
  const names = new Set<string>();
  const visit = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      const sr = rule as CSSStyleRule;
      if (sr.selectorText && /(^|,)\s*(:root|html)\s*(,|$)/.test(sr.selectorText)) {
        for (let i = 0; i < sr.style.length; i++) if (sr.style[i].startsWith('--')) names.add(sr.style[i]);
      }
      const nested = (rule as CSSGroupingRule).cssRules;
      if (nested) visit(nested);
    }
  };
  for (const sheet of Array.from(ctx.doc.styleSheets)) {
    try {
      visit(sheet.cssRules);
    } catch {
      /* folha de outra origem: ignorada */
    }
  }
  const rootCs = ctx.win.getComputedStyle(ctx.doc.documentElement);
  const tokens: NToken[] = [];
  for (const cssName of names) {
    const value = rootCs.getPropertyValue(cssName).trim();
    if (!value || !(ctx.win as any).CSS?.supports('color', value)) continue;
    const color = parseColor(value, ctx);
    if (!color) continue;
    const bare = cssName.replace(/^--/, '');
    const i = bare.indexOf('-');
    tokens.push({ cssName, name: i > 0 ? `${bare.slice(0, i)}/${bare.slice(i + 1)}` : bare, color });
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// Entrada
// ---------------------------------------------------------------------------

export async function serializeDocument(win: Window, opts: CaptureOptions): Promise<NDocument> {
  const doc = win.document;
  const canvas = doc.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx: Ctx = {
    t: makeT(opts.lang ?? detectLang(win.navigator)),
    win,
    doc,
    opts,
    images: {},
    loaded: new Map(),
    warnings: new Set(),
    meta: new WeakMap(),
    inlineCache: new WeakMap(),
    probe: canvas.getContext('2d', { willReadFrequently: true } as any) as CanvasRenderingContext2D | null,
    colorCache: new Map(),
    imageSeq: 0,
  };

  await prefetchImages(ctx);

  const html = doc.documentElement;
  const body = doc.body;
  const vw = html.clientWidth || win.innerWidth;
  const vh = win.innerHeight;
  const pageH = Math.max(vh, html.scrollHeight, body.scrollHeight);

  const htmlBg = parseColor(win.getComputedStyle(html).backgroundColor, ctx);
  const bodyCs = win.getComputedStyle(body);
  const bodyBg = parseColor(bodyCs.backgroundColor, ctx);
  const canvasColor = htmlBg || bodyBg || { r: 1, g: 1, b: 1, a: 1 };

  const bodyNode = serializeElement(body, ctx) as NFrame | null;
  const root: NFrame = {
    type: 'FRAME',
    name: doc.title?.trim() || ctx.t('layerPrototype'),
    x: 0,
    y: 0,
    w: vw,
    h: pageH,
    fills: [{ type: 'SOLID', color: canvasColor }],
    clip: true,
    children: [],
    sizingH: 'FIXED',
    sizingV: 'FIXED',
  };

  if (bodyNode && bodyNode.type === 'FRAME') {
    // O fundo do body "propaga" para a página quando o html não tem fundo.
    if (!htmlBg && bodyBg) bodyNode.fills = bodyNode.fills.filter((f) => f.type !== 'SOLID');
    const flush = near(bodyNode.x, 0) && near(bodyNode.y, 0) && near(bodyNode.w, vw);
    if (flush) {
      // Body sem margem: o próprio frame da página assume o layout e os filhos do body.
      root.fills.push(...bodyNode.fills);
      root.stroke = bodyNode.stroke;
      root.strokesInLayout = bodyNode.strokesInLayout;
      root.effects = bodyNode.effects;
      root.children = bodyNode.children;
      if (bodyNode.layout) {
        root.layout = { ...bodyNode.layout };
        if (root.layout.mode === 'VERTICAL' && root.layout.primary === 'MIN' && near(bodyNode.h, pageH) && ctx.meta.get(bodyNode)?.hugV) {
          root.sizingV = 'HUG';
        }
      }
    } else {
      bodyNode.sizingH = 'FIXED';
      bodyNode.sizingV = 'FIXED';
      root.children = [bodyNode];
    }
  }

  return {
    format: NORTE_FORMAT,
    version: NORTE_VERSION,
    name: root.name,
    viewport: { width: vw, height: vh, label: opts.viewportLabel },
    root,
    tokens: collectTokens(ctx),
    images: ctx.images,
    warnings: [...ctx.warnings],
  };
}
