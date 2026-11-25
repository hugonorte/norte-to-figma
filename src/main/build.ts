/**
 * Construtor: transforma NDocument em nós nativos do Figma.
 * Roda no sandbox principal do plugin (sem DOM).
 */
import type { BuildOptions, NDocument, NFrame, NNode, NPaint, NSvg, NText, NTextStyle, RGBA } from '../shared/types';
import { FontResolver } from './fonts';

interface Ctx {
  options: BuildOptions;
  fonts: FontResolver;
  images: Map<string, string>; // imageId -> hash
  variables: Map<string, Variable>; // chave de cor -> variável
  components: Map<string, { node: ComponentNode; signature: string }>;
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
    return hash ? { type: 'IMAGE', imageHash: hash, scaleMode: p.scaleMode } : null;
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
  const h = fix(n.sizingH);
  const v = fix(n.sizingV);
  if (node.type === 'TEXT') {
    node.textAutoResize = h === 'HUG' ? 'WIDTH_AND_HEIGHT' : v === 'HUG' ? 'HEIGHT' : 'NONE';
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
    if (s.href) node.setRangeHyperlink(0, node.characters.length, { type: 'URL', value: s.href });
    return;
  }
  node.setRangeFontName(start, end, font);
  node.setRangeFontSize(start, end, Math.max(1, s.fontSize));
  node.setRangeFills(start, end, fill);
  node.setRangeLetterSpacing(start, end, spacing);
  node.setRangeTextDecoration(start, end, s.decoration);
  node.setRangeTextCase(start, end, s.textCase);
  if (s.href) node.setRangeHyperlink(start, end, { type: 'URL', value: s.href });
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
      ctx.warnings.add('Alguns trechos de texto com estilo misto foram simplificados.');
    }
  }
  t.lineHeight = n.lineHeight ? { unit: 'PIXELS', value: n.lineHeight } : { unit: 'AUTO' };
  t.textAlignHorizontal = n.align;
  if (n.truncate) t.textTruncation = 'ENDING';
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
    ctx.warnings.add('Algum SVG não pôde ser interpretado pelo Figma e virou placeholder.');
  }
  f.name = n.name;
  f.clipsContent = false;
  f.resize(Math.max(0.01, n.w), Math.max(0.01, n.h));
  return f;
}

function signature(node: SceneNode): string {
  const kids = 'children' in node ? (node as ChildrenMixin).children.map(signature).join(',') : '';
  return `${node.type}[${kids}]`;
}

/** Copia textos e preenchimentos de `src` para a instância `dst` (mesma estrutura). */
function copyOverrides(src: SceneNode, dst: SceneNode) {
  if (src.type === 'TEXT' && dst.type === 'TEXT' && src.characters !== dst.characters) {
    try {
      dst.characters = src.characters;
    } catch {
      /* fonte não carregada */
    }
  }
  if ('fills' in src && 'fills' in dst && src.type !== 'TEXT') {
    try {
      if (JSON.stringify(src.fills) !== JSON.stringify(dst.fills)) (dst as FrameNode).fills = src.fills as Paint[];
    } catch {
      /* fills mistos */
    }
  }
  if ('children' in src && 'children' in dst) {
    const a = (src as ChildrenMixin).children;
    const b = (dst as ChildrenMixin).children;
    a.forEach((c, i) => b[i] && copyOverrides(c, b[i]));
  }
}

function toComponent(frame: FrameNode, name: string, ctx: Ctx): SceneNode {
  const existing = ctx.components.get(name);
  if (!existing) {
    const sig = signature(frame);
    try {
      const comp = figma.createComponentFromNode(frame);
      comp.name = name;
      ctx.components.set(name, { node: comp, signature: sig });
      return comp;
    } catch {
      ctx.warnings.add(`Não foi possível criar o componente "${name}" (componentes aninhados em componentes não são suportados).`);
      return frame;
    }
  }
  if (existing.signature !== signature(frame) || !frame.parent) return frame;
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
  copyOverrides(frame, inst);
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
    const s = buildSvg(n, ctx);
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
  }
  f.resize(Math.max(0.01, n.w), Math.max(0.01, n.h));

  for (const c of n.children) buildNode(c, f, n, ctx);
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
  progress('Carregando fontes…');
  const fonts = await FontResolver.create();
  const ctx: Ctx = {
    options,
    fonts,
    images: new Map(),
    variables: new Map(),
    components: new Map(),
    warnings: new Set(docs.flatMap((d) => d.warnings || [])),
  };
  (await fonts.preload(docs.map((d) => d.root))).forEach((w) => ctx.warnings.add(w));

  if (options.colorVariables) {
    progress('Criando variáveis de cor…');
    await ensureVariables(docs, ctx);
  }

  const created: SceneNode[] = [];
  const center = figma.viewport.center;
  const totalW = docs.reduce((s, d) => s + d.root.w, 0) + 120 * (docs.length - 1);
  let x = Math.round(center.x - totalW / 2);
  const y = Math.round(center.y - Math.max(...docs.map((d) => Math.min(d.root.h, 900))) / 2);

  for (const doc of docs) {
    progress(`Construindo ${doc.viewport.label} (${doc.viewport.width}px)…`);
    for (const [id, b64] of Object.entries(doc.images || {})) {
      try {
        ctx.images.set(id, figma.createImage(figma.base64Decode(b64)).hash);
      } catch {
        ctx.warnings.add('Alguma imagem não pôde ser importada pelo Figma.');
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

  figma.currentPage.selection = created;
  figma.viewport.scrollAndZoomIntoView(created);
  return { nodes: created, warnings: [...ctx.warnings] };
}
