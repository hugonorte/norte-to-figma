/**
 * Construtor: transforma NDocument em nós nativos do Figma.
 * Roda no sandbox principal do plugin (sem DOM).
 */
import type { BuildOptions, NDocument, NFrame, NNode, NPaint, NSvg, NText, NTextStyle, RGBA } from '../shared/types';
import { FontResolver } from './fonts';
import { makeT, type T } from '../shared/i18n';

interface Ctx {
  t: T;
  options: BuildOptions;
  fonts: FontResolver;
  images: Map<string, string>; // imageId -> hash
  variables: Map<string, Variable>; // chave de cor -> variável
  /** Por nome: os componentes já existentes (desta importação ou de anteriores), cada um com a sua estrutura. */
  components: Map<string, { node: ComponentNode; signature: string }[]>;
  /** Ícones usados dentro de componentes: desenho normalizado -> componente "Icon / N". */
  icons: Map<string, ComponentNode>;
  /** Instância de ícone criada por nós -> componente do ícone (para o instance swap, sem API assíncrona). */
  iconOf: Map<string, ComponentNode>;
  iconHome: FrameNode | null;
  iconHomeIsNew: boolean;
  /** > 0 enquanto constrói os filhos de um elemento com data-figma-component. */
  componentDepth: number;
  warnings: Set<string>;
}

const colorKey = (c: RGBA) => [c.r, c.g, c.b, c.a].map((v) => Math.round(v * 255)).join(',');

// ---------------------------------------------------------------------------
// Pinturas e efeitos
// ---------------------------------------------------------------------------

function solid(color: RGBA, ctx: Ctx): SolidPaint {
  const paint: SolidPaint = { type: 'SOLID', color: { r: color.r, g: color.g, b: color.b }, opacity: color.a };
  const v = ctx.variables.get(colorKey(color));
  if (v) return figma.variables.setBoundVariableForPaint({ ...paint, opacity: 1 }, 'color', v);
  return paint;
}

function toPaint(p: NPaint, ctx: Ctx): Paint | null {
  if (p.type === 'SOLID') return solid(p.color, ctx);
  if (p.type === 'IMAGE') {
    const hash = ctx.images.get(p.imageId);
    if (!hash) return null;
    // CROP com identidade = imagem esticada exatamente na caixa (object-fit: fill do CSS).
    if (p.scaleMode === 'CROP') return { type: 'IMAGE', imageHash: hash, scaleMode: 'CROP', imageTransform: [[1, 0, 0], [0, 1, 0]] };
    return { type: 'IMAGE', imageHash: hash, scaleMode: p.scaleMode };
  }
  return {
    type: p.type,
    gradientTransform: p.transform as Transform,
    gradientStops: p.stops.map((s) => ({ position: s.position, color: { ...s.color } })),
  };
}

function paints(list: NPaint[], ctx: Ctx): Paint[] {
  return list.map((p) => toPaint(p, ctx)).filter((p): p is Paint => !!p);
}

function applyBox(node: FrameNode, n: NFrame, ctx: Ctx) {
  node.fills = paints(n.fills, ctx);
  node.clipsContent = n.clip;
  if (n.stroke) {
    node.strokes = [solid(n.stroke.color, ctx)];
    node.strokeAlign = 'INSIDE';
    const [t, r, b, l] = n.stroke.weights;
    if (t === r && r === b && b === l) node.strokeWeight = t;
    else {
      node.strokeTopWeight = t;
      node.strokeRightWeight = r;
      node.strokeBottomWeight = b;
      node.strokeLeftWeight = l;
    }
    if (n.stroke.dashed) node.dashPattern = [4, 4];
  }
  if (n.radius) {
    const [tl, tr, br, bl] = n.radius;
    if (tl === tr && tr === br && br === bl) node.cornerRadius = tl;
    else {
      node.topLeftRadius = tl;
      node.topRightRadius = tr;
      node.bottomRightRadius = br;
      node.bottomLeftRadius = bl;
    }
  }
  if (n.effects) {
    node.effects = n.effects.map((e): Effect => {
      if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') {
        return {
          type: e.type,
          color: { ...e.color },
          offset: { x: e.x, y: e.y },
          radius: e.blur,
          spread: e.spread,
          visible: true,
          blendMode: 'NORMAL',
          ...(e.type === 'DROP_SHADOW' ? { showShadowBehindNode: false } : {}),
        } as Effect;
      }
      return { type: e.type, radius: (e as { radius: number }).radius, visible: true } as Effect;
    });
  }
}

// ---------------------------------------------------------------------------
// Dimensionamento e posição
// ---------------------------------------------------------------------------

type Sized = FrameNode | TextNode | ComponentNode | InstanceNode;

function isAuto(node: BaseNode | null): node is FrameNode | ComponentNode | InstanceNode {
  return !!node && 'layoutMode' in node && (node as FrameNode).layoutMode !== 'NONE';
}

function place(node: SceneNode, n: NNode, parent: FrameNode | ComponentNode | null, parentN: NFrame | null) {
  const auto = isAuto(parent);
  if (auto && n.absolute) (node as FrameNode).layoutPositioning = 'ABSOLUTE';
  if (!auto || n.absolute) {
    node.x = n.x - (parentN ? parentN.x : 0);
    node.y = n.y - (parentN ? parentN.y : 0);
  }
}

function applySizing(node: Sized, n: NNode, parent: BaseNode | null) {
  const inFlow = isAuto(parent) && !n.absolute;
  const selfAuto = isAuto(node);
  const fix = (s: NNode['sizingH']): 'FIXED' | 'HUG' | 'FILL' => {
    if (s === 'FILL' && !inFlow) return 'FIXED';
    if (s === 'HUG' && !selfAuto && node.type !== 'TEXT') return 'FIXED';
    return s;
  };
  let h = fix(n.sizingH);
  let v = fix(n.sizingV);
  if (node.type === 'TEXT') {
    if (n.type === 'TEXT' && n.truncate) {
      // Ellipsis: caixa de uma linha com tamanho fixo. Com altura automática, o Figma deixa o texto quebrar e crescer.
      if (h === 'HUG') h = 'FIXED';
      v = 'FIXED';
      node.textAutoResize = 'NONE';
      node.resize(Math.max(1, n.w), Math.max(1, n.h));
      node.textTruncation = 'ENDING';
      node.maxLines = 1;
    } else {
      node.textAutoResize = h === 'HUG' ? 'WIDTH_AND_HEIGHT' : v === 'HUG' ? 'HEIGHT' : 'NONE';
    }
    if (!inFlow) return;
  } else if (!inFlow && !selfAuto) return;
  try {
    node.layoutSizingHorizontal = h;
  } catch {
    /* combinação não suportada pelo Figma: mantém fixo */
  }
  try {
    node.layoutSizingVertical = v;
  } catch {
    /* idem */
  }
}

// ---------------------------------------------------------------------------
// Nós
// ---------------------------------------------------------------------------

function styleText(node: TextNode, s: NTextStyle, ctx: Ctx, start?: number, end?: number) {
  const font = ctx.fonts.resolve(s);
  const fill = [solid(s.color, ctx)];
  const spacing: LetterSpacing = { unit: 'PIXELS', value: s.letterSpacing };
  if (start === undefined || end === undefined) {
    node.fontName = font;
    node.fontSize = Math.max(1, s.fontSize);
    node.fills = fill;
    node.letterSpacing = spacing;
    node.textDecoration = s.decoration;
    node.textCase = s.textCase;
    if (s.href) setLink(node, 0, node.characters.length, s.href);
    return;
  }
  node.setRangeFontName(start, end, font);
  node.setRangeFontSize(start, end, Math.max(1, s.fontSize));
  node.setRangeFills(start, end, fill);
  node.setRangeLetterSpacing(start, end, spacing);
  node.setRangeTextDecoration(start, end, s.decoration);
  node.setRangeTextCase(start, end, s.textCase);
  if (s.href) setLink(node, start, end, s.href);
}

/** Um link que o Figma recusa nunca pode derrubar a importação: o texto fica sem link. */
function setLink(node: TextNode, start: number, end: number, href: string) {
  try {
    node.setRangeHyperlink(start, end, { type: 'URL', value: href });
  } catch {
    /* URL não suportada pelo Figma */
  }
}

function buildText(n: NText, ctx: Ctx): TextNode {
  const t = figma.createText();
  t.fontName = ctx.fonts.resolve(n.style);
  t.characters = n.characters;
  styleText(t, n.style, ctx);
  for (const seg of n.segments) {
    try {
      styleText(t, seg.style, ctx, seg.start, seg.end);
    } catch {
      ctx.warnings.add(ctx.t('wMixedText'));
    }
  }
  t.lineHeight = n.lineHeight ? { unit: 'PIXELS', value: n.lineHeight } : { unit: 'AUTO' };
  t.textAlignHorizontal = n.align;
  if (n.truncate) {
    // text-overflow: ellipsis + nowrap: uma linha só, cortada com "…" (sem maxLines o texto quebra e cresce).
    t.textTruncation = 'ENDING';
    t.maxLines = 1;
  }
  if (n.name) t.name = n.name;
  t.resize(Math.max(1, n.w), Math.max(1, n.h));
  return t;
}

function buildSvg(n: NSvg, ctx: Ctx): FrameNode {
  let f: FrameNode;
  try {
    f = figma.createNodeFromSvg(n.svg);
    f.fills = [];
  } catch {
    f = figma.createFrame();
    f.fills = [{ type: 'SOLID', color: { r: 0.85, g: 0.85, b: 0.88 } }];
    ctx.warnings.add(ctx.t('wSvg'));
  }
  f.name = n.name;
  f.clipsContent = false;
  f.resize(Math.max(0.01, n.w), Math.max(0.01, n.h));
  return f;
}

function signature(node: SceneNode): string {
  // Instâncias (ícones) são trocáveis por instance swap: o conteúdo delas não conta para a estrutura.
  if (node.type === 'INSTANCE') return 'INSTANCE';
  const kids = 'children' in node ? (node as ChildrenMixin).children.map(signature).join(',') : '';
  return `${node.type}[${kids}]`;
}

/** Estrutura interna (só os filhos): igual para o frame original e para o componente criado a partir dele. */
function shape(node: SceneNode): string {
  return 'children' in node ? (node as ChildrenMixin).children.map(signature).join(',') : '';
}

// Propriedades que uma instância pode sobrescrever e que o HTML pode variar entre ocorrências
// (ou entre importações, quando o componente vem de uma importação anterior).
const NODE_OVERRIDES = [
  'fills', 'strokes', 'strokeWeight', 'strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight',
  'strokeAlign', 'dashPattern', 'effects', 'opacity', 'topLeftRadius', 'topRightRadius', 'bottomRightRadius',
  'bottomLeftRadius', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'itemSpacing',
  'counterAxisSpacing', 'clipsContent', 'visible', 'strokesIncludedInLayout',
] as const;
const TEXT_NODE_OVERRIDES = ['textAlignHorizontal', 'textAlignVertical', 'opacity', 'visible'] as const;
const TEXT_SEGMENT_FIELDS = ['fontName', 'fontSize', 'fills', 'lineHeight', 'letterSpacing', 'textDecoration', 'textCase'] as const;

function copyProps(src: SceneNode, dst: SceneNode, keys: readonly string[]) {
  const s = src as unknown as Record<string, unknown>;
  const d = dst as unknown as Record<string, unknown>;
  for (const k of keys) {
    if (!(k in src) || !(k in dst)) continue;
    try {
      const v = s[k];
      if (v === figma.mixed) continue;
      if (JSON.stringify(v) !== JSON.stringify(d[k])) d[k] = v;
    } catch {
      /* propriedade não aplicável a este nó */
    }
  }
}

/** Copia para a instância `dst` tudo o que difere em `src` (mesma estrutura): textos, estilos de texto por trecho e aparência. */
function copyOverrides(src: SceneNode, dst: SceneNode, ctx: Ctx) {
  if (src.type === 'INSTANCE' && dst.type === 'INSTANCE') {
    // Ícone diferente no mesmo lugar: troca o componente do ícone (instance swap).
    const main = ctx.iconOf.get(src.id);
    if (main) {
      try {
        dst.swapComponent(main);
      } catch {
        /* swap não permitido */
      }
    }
  }
  if (src.type === 'TEXT' && dst.type === 'TEXT') {
    if (src.characters !== dst.characters) {
      try {
        dst.characters = src.characters;
      } catch {
        /* fonte não carregada */
      }
    }
    // Estilo por trecho (ex.: um KPI com tendência vermelha numa instância de card verde, um item de menu em negrito).
    try {
      if (dst.characters === src.characters) {
        const setters: Record<string, (s: number, e: number, v: never) => void> = {
          fontName: (s, e, v) => dst.setRangeFontName(s, e, v),
          fontSize: (s, e, v) => dst.setRangeFontSize(s, e, v),
          fills: (s, e, v) => dst.setRangeFills(s, e, v),
          lineHeight: (s, e, v) => dst.setRangeLineHeight(s, e, v),
          letterSpacing: (s, e, v) => dst.setRangeLetterSpacing(s, e, v),
          textDecoration: (s, e, v) => dst.setRangeTextDecoration(s, e, v),
          textCase: (s, e, v) => dst.setRangeTextCase(s, e, v),
        };
        const getters: Record<string, (s: number, e: number) => unknown> = {
          fontName: (s, e) => dst.getRangeFontName(s, e),
          fontSize: (s, e) => dst.getRangeFontSize(s, e),
          fills: (s, e) => dst.getRangeFills(s, e),
          lineHeight: (s, e) => dst.getRangeLineHeight(s, e),
          letterSpacing: (s, e) => dst.getRangeLetterSpacing(s, e),
          textDecoration: (s, e) => dst.getRangeTextDecoration(s, e),
          textCase: (s, e) => dst.getRangeTextCase(s, e),
        };
        for (const seg of src.getStyledTextSegments([...TEXT_SEGMENT_FIELDS])) {
          for (const f of TEXT_SEGMENT_FIELDS) {
            const want = (seg as unknown as Record<string, unknown>)[f];
            const cur = getters[f](seg.start, seg.end);
            if (cur === figma.mixed || JSON.stringify(cur) !== JSON.stringify(want)) {
              try {
                setters[f](seg.start, seg.end, want as never);
              } catch {
                /* fonte não carregada */
              }
            }
          }
        }
      }
    } catch {
      /* faixa inválida */
    }
    // Nome da camada acompanha o texto (senão todas as instâncias ficam com o nome do componente).
    if (src.name !== dst.name) {
      try {
        dst.name = src.name;
      } catch {
        /* nome não sobrescrevível */
      }
    }
    copyProps(src, dst, TEXT_NODE_OVERRIDES);
    return;
  }
  copyProps(src, dst, NODE_OVERRIDES);
  if ('children' in src && 'children' in dst) {
    const a = (src as ChildrenMixin).children;
    const b = (dst as ChildrenMixin).children;
    a.forEach((c, i) => b[i] && copyOverrides(c, b[i], ctx));
  }
}

// ---------------------------------------------------------------------------
// Registro de componentes no arquivo: reimportar reaproveita os componentes já criados
// em vez de duplicá-los.
// ---------------------------------------------------------------------------

const REGISTRY_KEY = 'norte:components';
const ICONS_KEY = 'norte:icons';
const ICON_HOME_KEY = 'norte:iconHome';

function readJson<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(figma.root.getPluginData(key) || 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

/** nome -> ids. Aceita o formato antigo (nome -> id). */
function readRegistry(): Record<string, string[]> {
  const raw = readJson<Record<string, string | string[]>>(REGISTRY_KEY, {});
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw)) out[k] = Array.isArray(v) ? v : [v];
  return out;
}

function registerComponent(name: string, comp: ComponentNode) {
  const reg = readRegistry();
  reg[name] = [...(reg[name] || []).filter((id) => id !== comp.id), comp.id];
  figma.root.setPluginData(REGISTRY_KEY, JSON.stringify(reg));
}

/** Componente realmente presente numa página. Componentes apagados continuam acessíveis pela API (o Figma os guarda para restauração), mas não aparecem em Assets. */
function onPage(node: BaseNode | null): boolean {
  if (!node || node.removed) return false;
  let p: BaseNode | null = node.parent;
  while (p && p.type !== 'PAGE') p = p.parent;
  return !!p;
}

async function loadFontsOf(node: ComponentNode) {
  const fonts = new Map<string, FontName>();
  for (const t of node.findAllWithCriteria({ types: ['TEXT'] })) {
    for (const f of t.getRangeAllFontNames(0, t.characters.length)) fonts.set(`${f.family}|${f.style}`, f);
  }
  await Promise.all([...fonts.values()].map((f) => figma.loadFontAsync(f).catch(() => null)));
}

/** Carrega componentes e ícones de importações anteriores (e as fontes dos textos, para poder sobrescrevê-los). */
async function loadRegisteredComponents(ctx: Ctx) {
  const reg = readRegistry();
  const alive: Record<string, string[]> = {};
  for (const [name, ids] of Object.entries(reg)) {
    for (const id of ids) {
      const node = await figma.getNodeByIdAsync(id);
      if (!node || node.type !== 'COMPONENT' || !onPage(node)) continue;
      (alive[name] ||= []).push(id);
      const list = ctx.components.get(name) || [];
      list.push({ node, signature: shape(node) });
      ctx.components.set(name, list);
      await loadFontsOf(node);
    }
  }
  figma.root.setPluginData(REGISTRY_KEY, JSON.stringify(alive));

  const icons = readJson<Record<string, string>>(ICONS_KEY, {});
  const aliveIcons: Record<string, string> = {};
  for (const [key, id] of Object.entries(icons)) {
    const node = await figma.getNodeByIdAsync(id);
    if (!node || node.type !== 'COMPONENT' || !onPage(node)) continue;
    aliveIcons[key] = id;
    ctx.icons.set(key, node);
  }
  figma.root.setPluginData(ICONS_KEY, JSON.stringify(aliveIcons));

  const homeId = figma.root.getPluginData(ICON_HOME_KEY);
  const home = homeId ? await figma.getNodeByIdAsync(homeId) : null;
  if (home && home.type === 'FRAME' && onPage(home)) ctx.iconHome = home;
}

/** Mesmo desenho, qualquer cor: as cores viram overrides da instância. */
function iconKey(n: NSvg) {
  const svg = n.svg
    .replace(/\s(fill|stroke)="(?!none")[^"]*"/g, ' $1="c"')
    .replace(/\s(fill-opacity|stroke-opacity|opacity)="[^"]*"/g, '');
  return `${Math.round(n.w)}x${Math.round(n.h)}|${svg}`;
}

function iconHome(ctx: Ctx): FrameNode {
  if (ctx.iconHome && onPage(ctx.iconHome)) return ctx.iconHome;
  const home = figma.createFrame();
  home.name = ctx.t('layerIcons');
  home.layoutMode = 'HORIZONTAL';
  home.layoutWrap = 'WRAP';
  home.primaryAxisSizingMode = 'FIXED';
  home.counterAxisSizingMode = 'AUTO';
  home.resize(480, 64);
  home.itemSpacing = 16;
  home.counterAxisSpacing = 16;
  home.paddingTop = home.paddingRight = home.paddingBottom = home.paddingLeft = 16;
  home.cornerRadius = 8;
  home.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
  figma.currentPage.appendChild(home);
  figma.root.setPluginData(ICON_HOME_KEY, home.id);
  ctx.iconHome = home;
  ctx.iconHomeIsNew = true;
  return home;
}

/** Ícone dentro de um componente: instância de um componente "Icon / N" (permite instance swap entre ocorrências). */
function buildIconInstance(n: NSvg, ctx: Ctx): InstanceNode | FrameNode {
  const key = iconKey(n);
  let comp = ctx.icons.get(key);
  if (!comp || !onPage(comp)) {
    const frame = buildSvg(n, ctx);
    iconHome(ctx).appendChild(frame);
    try {
      comp = figma.createComponentFromNode(frame);
    } catch {
      return frame;
    }
    comp.name = `Icon / ${ctx.iconHome!.children.length}`;
    ctx.icons.set(key, comp);
    const icons = readJson<Record<string, string>>(ICONS_KEY, {});
    icons[key] = comp.id;
    figma.root.setPluginData(ICONS_KEY, JSON.stringify(icons));
  }
  const inst = comp.createInstance();
  inst.name = n.name;
  // Cores desta ocorrência (ex.: ícone azul no item ativo, cinza nos demais).
  const own = buildSvg(n, ctx);
  copyOverrides(own, inst, ctx);
  own.remove();
  ctx.iconOf.set(inst.id, comp);
  return inst;
}

function toComponent(frame: FrameNode, name: string, ctx: Ctx): SceneNode {
  const sig = shape(frame);
  const existing = (ctx.components.get(name) || []).find((c) => onPage(c.node) && c.signature === sig);
  if (!existing) {
    // Primeira ocorrência com esta estrutura: vira componente (e entra no registro do arquivo).
    try {
      const comp = figma.createComponentFromNode(frame);
      comp.name = name;
      ctx.components.set(name, [...(ctx.components.get(name) || []), { node: comp, signature: sig }]);
      registerComponent(name, comp);
      return comp;
    } catch {
      ctx.warnings.add(ctx.t('wNestedComponent', { name }));
      return frame;
    }
  }
  if (!frame.parent) return frame;
  const parent = frame.parent as FrameNode;
  const inst = existing.node.createInstance();
  parent.insertChild(parent.children.indexOf(frame), inst);
  if (isAuto(parent) && frame.layoutPositioning !== 'ABSOLUTE') {
    inst.resize(frame.width, frame.height);
    try {
      inst.layoutSizingHorizontal = frame.layoutSizingHorizontal;
      inst.layoutSizingVertical = frame.layoutSizingVertical;
    } catch {
      /* instância sem auto-layout não aceita HUG */
    }
  } else {
    if (frame.layoutPositioning === 'ABSOLUTE') inst.layoutPositioning = 'ABSOLUTE';
    inst.x = frame.x;
    inst.y = frame.y;
    inst.resize(frame.width, frame.height);
  }
  copyOverrides(frame, inst, ctx);
  frame.remove();
  return inst;
}

function buildNode(n: NNode, parent: FrameNode | ComponentNode | null, parentN: NFrame | null, ctx: Ctx): SceneNode {
  if (n.type === 'TEXT') {
    const t = buildText(n, ctx);
    parent?.appendChild(t);
    place(t, n, parent, parentN);
    applySizing(t, n, parent);
    if (n.opacity !== undefined) t.opacity = n.opacity;
    return t;
  }
  if (n.type === 'SVG') {
    const s = ctx.options.components && ctx.componentDepth > 0 ? buildIconInstance(n, ctx) : buildSvg(n, ctx);
    parent?.appendChild(s);
    place(s, n, parent, parentN);
    applySizing(s, n, parent);
    if (n.opacity !== undefined) s.opacity = n.opacity;
    return s;
  }

  const f = figma.createFrame();
  f.name = n.name;
  applyBox(f, n, ctx);
  if (n.opacity !== undefined) f.opacity = n.opacity;
  parent?.appendChild(f);
  place(f, n, parent, parentN);

  if (n.layout && ctx.options.autoLayout) {
    const L = n.layout;
    f.layoutMode = L.mode;
    f.primaryAxisSizingMode = 'FIXED';
    f.counterAxisSizingMode = 'FIXED';
    if (L.wrap) {
      f.layoutWrap = 'WRAP';
      f.counterAxisSpacing = L.crossGap;
    }
    f.itemSpacing = L.gap;
    [f.paddingTop, f.paddingRight, f.paddingBottom, f.paddingLeft] = L.padding;
    f.primaryAxisAlignItems = L.primary;
    f.counterAxisAlignItems = L.counter === 'BASELINE' && L.mode === 'VERTICAL' ? 'MIN' : L.counter;
    if (n.strokesInLayout) f.strokesIncludedInLayout = true;
  }
  f.resize(Math.max(0.01, n.w), Math.max(0.01, n.h));

  const inComponent = !!(n.component && ctx.options.components);
  if (inComponent) ctx.componentDepth++;
  try {
    for (const c of n.children) buildNode(c, f, n, ctx);
  } finally {
    if (inComponent) ctx.componentDepth--;
  }
  applySizing(f, n, parent);

  if (n.component && ctx.options.components) return toComponent(f, n.component, ctx);
  return f;
}

// ---------------------------------------------------------------------------
// Variáveis de cor
// ---------------------------------------------------------------------------

async function ensureVariables(docs: NDocument[], ctx: Ctx) {
  const tokens = docs.flatMap((d) => d.tokens || []);
  if (!tokens.length) return;
  const COLLECTION = 'Norte tokens';
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  const col = collections.find((c) => c.name === COLLECTION) || figma.variables.createVariableCollection(COLLECTION);
  const modeId = col.modes[0].modeId;
  const existing = new Map<string, Variable>();
  for (const v of await figma.variables.getLocalVariablesAsync('COLOR')) {
    if (v.variableCollectionId === col.id) existing.set(v.name, v);
  }
  for (const t of tokens) {
    let v = existing.get(t.name);
    if (!v) {
      v = figma.variables.createVariable(t.name, col, 'COLOR');
      existing.set(t.name, v);
    }
    v.setValueForMode(modeId, { ...t.color });
    try {
      v.setVariableCodeSyntax('WEB', `var(${t.cssName})`);
    } catch {
      /* API antiga */
    }
    const k = colorKey(t.color);
    if (!ctx.variables.has(k)) ctx.variables.set(k, v);
  }
}

// ---------------------------------------------------------------------------
// Entrada
// ---------------------------------------------------------------------------

export async function buildDocuments(
  docs: NDocument[],
  options: BuildOptions,
  progress: (msg: string) => void,
): Promise<{ nodes: SceneNode[]; warnings: string[] }> {
  const t = makeT(options.lang ?? 'en');
  progress(t('loadingFonts'));
  const fonts = await FontResolver.create();
  const ctx: Ctx = {
    t,
    options,
    fonts,
    images: new Map(),
    variables: new Map(),
    components: new Map(),
    icons: new Map(),
    iconOf: new Map(),
    iconHome: null,
    iconHomeIsNew: false,
    componentDepth: 0,
    warnings: new Set(docs.flatMap((d) => d.warnings || [])),
  };
  (await fonts.preload(docs.map((d) => d.root))).forEach((font) => ctx.warnings.add(t('wFont', { font })));

  if (options.components) {
    progress(t('findingComponents'));
    await loadRegisteredComponents(ctx);
  }

  if (options.colorVariables) {
    progress(t('creatingVariables'));
    await ensureVariables(docs, ctx);
  }

  const created: SceneNode[] = [];
  // Página vazia: centraliza na tela. Com conteúdo: à direita de tudo, alinhado ao topo,
  // para nunca cobrir frames que já existem.
  let x: number;
  let y: number;
  const existing = figma.currentPage.children.filter((n) => n.visible);
  if (existing.length) {
    x = Math.round(Math.max(...existing.map((n) => n.x + n.width)) + 120);
    y = Math.round(Math.min(...existing.map((n) => n.y)));
  } else {
    const center = figma.viewport.center;
    const totalW = docs.reduce((s, d) => s + d.root.w, 0) + 120 * (docs.length - 1);
    x = Math.round(center.x - totalW / 2);
    y = Math.round(center.y - Math.max(...docs.map((d) => Math.min(d.root.h, 900))) / 2);
  }

  for (const doc of docs) {
    progress(docs.length > 1 ? t('creatingLayersOf', { label: doc.viewport.label, i: docs.indexOf(doc) + 1, n: docs.length }) : t('creatingLayers'));
    // Cede a vez para a UI receber o progresso antes do trecho síncrono de construção.
    await new Promise((r) => setTimeout(r, 0));
    for (const [id, b64] of Object.entries(doc.images || {})) {
      try {
        ctx.images.set(id, figma.createImage(figma.base64Decode(b64)).hash);
      } catch {
        ctx.warnings.add(t('wImageImport'));
      }
    }
    const root = buildNode(doc.root, null, null, ctx) as FrameNode;
    if (root.type === 'FRAME' && isAuto(root)) {
      try {
        root.layoutSizingVertical = doc.root.sizingV === 'HUG' ? 'HUG' : 'FIXED';
      } catch {
        /* mantém fixo */
      }
    }
    root.name = docs.length > 1 ? `${doc.name} — ${doc.viewport.label}` : doc.name;
    figma.currentPage.appendChild(root);
    root.x = x;
    root.y = y;
    x += root.width + 120;
    created.push(root);
    // Libera os ids de imagem entre documentos (ids se repetem: img1, img2...).
    ctx.images.clear();
  }

  // Ícones novos: o frame "Norte · Ícones" fica logo acima da importação.
  if (ctx.iconHome && ctx.iconHomeIsNew && created.length) {
    ctx.iconHome.x = created[0].x;
    ctx.iconHome.y = created[0].y - ctx.iconHome.height - 80;
  }

  figma.currentPage.selection = created;
  figma.viewport.scrollAndZoomIntoView(created);
  return { nodes: created, warnings: [...ctx.warnings] };
}
