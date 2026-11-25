"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __defProps = Object.defineProperties;
  var __getOwnPropDescs = Object.getOwnPropertyDescriptors;
  var __getOwnPropSymbols = Object.getOwnPropertySymbols;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __propIsEnum = Object.prototype.propertyIsEnumerable;
  var __defNormalProp = (obj, key2, value) => key2 in obj ? __defProp(obj, key2, { enumerable: true, configurable: true, writable: true, value }) : obj[key2] = value;
  var __spreadValues = (a, b) => {
    for (var prop in b || (b = {}))
      if (__hasOwnProp.call(b, prop))
        __defNormalProp(a, prop, b[prop]);
    if (__getOwnPropSymbols)
      for (var prop of __getOwnPropSymbols(b)) {
        if (__propIsEnum.call(b, prop))
          __defNormalProp(a, prop, b[prop]);
      }
    return a;
  };
  var __spreadProps = (a, b) => __defProps(a, __getOwnPropDescs(b));

  // src/main/fonts.ts
  var FALLBACK_FAMILY = "Inter";
  var GENERIC = {
    "sans-serif": ["Inter"],
    "system-ui": ["Inter"],
    "ui-sans-serif": ["Inter"],
    "-apple-system": ["SF Pro Text", "SF Pro", "Inter"],
    blinkmacsystemfont: ["SF Pro Text", "SF Pro", "Inter"],
    serif: ["Georgia", "Times New Roman", "Noto Serif", "Merriweather"],
    "ui-serif": ["Georgia", "Noto Serif"],
    monospace: ["JetBrains Mono", "Roboto Mono", "Source Code Pro", "Consolas", "Menlo"],
    "ui-monospace": ["SF Mono", "JetBrains Mono", "Roboto Mono", "Menlo", "Consolas"],
    sfmono: ["SF Mono", "Roboto Mono"],
    "sfmono-regular": ["SF Mono", "Roboto Mono"],
    cursive: ["Caveat"],
    fantasy: ["Inter"]
  };
  var WEIGHTS = [
    ["hairline", 100],
    ["thin", 100],
    ["extralight", 200],
    ["ultralight", 200],
    ["semibold", 600],
    ["demibold", 600],
    ["extrabold", 800],
    ["ultrabold", 800],
    ["black", 900],
    ["heavy", 900],
    ["light", 300],
    ["medium", 500],
    ["bold", 700],
    ["regular", 400],
    ["normal", 400],
    ["book", 400],
    ["roman", 400]
  ];
  function weightOf(style) {
    const k = style.toLowerCase().replace(/[\s_-]/g, "");
    for (const [kw, w] of WEIGHTS) if (k.includes(kw)) return w;
    return 400;
  }
  var isItalic = (style) => /italic|oblique/i.test(style);
  var key = (f) => `${f.family}::${f.style}`;
  var FontResolver = class _FontResolver {
    constructor() {
      this.families = /* @__PURE__ */ new Map();
      this.failed = /* @__PURE__ */ new Set();
      this.cache = /* @__PURE__ */ new Map();
    }
    static async create() {
      const r = new _FontResolver();
      const list = await figma.listAvailableFontsAsync();
      for (const f of list) {
        const k = f.fontName.family.toLowerCase();
        const entry = r.families.get(k) || { family: f.fontName.family, styles: [] };
        entry.styles.push(f.fontName.style);
        r.families.set(k, entry);
      }
      return r;
    }
    pick(family, weight, italic) {
      const entry = this.families.get(family.toLowerCase());
      if (!entry) return null;
      let best = null;
      for (const style of entry.styles) {
        let score = Math.abs(weightOf(style) - weight);
        if (isItalic(style) !== italic) score += 1e3;
        if (/condensed|expanded|narrow|wide|display|caption/i.test(style)) score += 50;
        if (!best || score < best.score) best = { style, score };
      }
      if (!best) return null;
      const font = { family: entry.family, style: best.style };
      return this.failed.has(key(font)) ? null : font;
    }
    resolve(s) {
      const ck = `${s.fontFamilies.join("|")}::${s.fontWeight}::${s.italic}`;
      const cached = this.cache.get(ck);
      if (cached && !this.failed.has(key(cached))) return cached;
      let font = null;
      for (const fam of s.fontFamilies) {
        const candidates = GENERIC[fam.toLowerCase()] || [fam];
        for (const c of candidates) {
          font = this.pick(c, s.fontWeight, s.italic);
          if (font) break;
        }
        if (font) break;
      }
      font = font || this.pick(FALLBACK_FAMILY, s.fontWeight, s.italic) || { family: FALLBACK_FAMILY, style: "Regular" };
      this.cache.set(ck, font);
      return font;
    }
    /** Carrega todas as fontes usadas; as que falharem caem para Inter. Retorna avisos. */
    async preload(roots) {
      const needed = /* @__PURE__ */ new Map();
      const add = (s) => {
        const f = this.resolve(s);
        needed.set(key(f), f);
        if (s.fontFamilies.length && !s.fontFamilies.some((fam) => this.families.has(fam.toLowerCase()) || GENERIC[fam.toLowerCase()])) {
          missing.add(s.fontFamilies[0]);
        }
      };
      const missing = /* @__PURE__ */ new Set();
      const visit = (n) => {
        if (n.type === "TEXT") {
          add(n.style);
          n.segments.forEach((seg) => add(seg.style));
        } else if (n.type === "FRAME") n.children.forEach(visit);
      };
      roots.forEach(visit);
      needed.set(key({ family: FALLBACK_FAMILY, style: "Regular" }), { family: FALLBACK_FAMILY, style: "Regular" });
      await Promise.all(
        [...needed.values()].map(async (f) => {
          try {
            await figma.loadFontAsync(f);
          } catch (e) {
            this.failed.add(key(f));
          }
        })
      );
      if (this.failed.size) {
        this.cache.clear();
        const retry = /* @__PURE__ */ new Map();
        const revisit = (n) => {
          if (n.type === "TEXT") {
            [n.style, ...n.segments.map((s) => s.style)].forEach((s) => {
              const f = this.resolve(s);
              retry.set(key(f), f);
            });
          } else if (n.type === "FRAME") n.children.forEach(revisit);
        };
        roots.forEach(revisit);
        for (const f of retry.values()) {
          try {
            await figma.loadFontAsync(f);
          } catch (e) {
            this.failed.add(key(f));
          }
        }
      }
      return [...missing].map((m) => `Fonte "${m}" n\xE3o est\xE1 dispon\xEDvel no Figma; foi substitu\xEDda.`);
    }
  };

  // src/main/build.ts
  var colorKey = (c) => [c.r, c.g, c.b, c.a].map((v) => Math.round(v * 255)).join(",");
  function solid(color, ctx) {
    const paint = { type: "SOLID", color: { r: color.r, g: color.g, b: color.b }, opacity: color.a };
    const v = ctx.variables.get(colorKey(color));
    if (v) return figma.variables.setBoundVariableForPaint(__spreadProps(__spreadValues({}, paint), { opacity: 1 }), "color", v);
    return paint;
  }
  function toPaint(p, ctx) {
    if (p.type === "SOLID") return solid(p.color, ctx);
    if (p.type === "IMAGE") {
      const hash = ctx.images.get(p.imageId);
      return hash ? { type: "IMAGE", imageHash: hash, scaleMode: p.scaleMode } : null;
    }
    return {
      type: p.type,
      gradientTransform: p.transform,
      gradientStops: p.stops.map((s) => ({ position: s.position, color: __spreadValues({}, s.color) }))
    };
  }
  function paints(list, ctx) {
    return list.map((p) => toPaint(p, ctx)).filter((p) => !!p);
  }
  function applyBox(node, n, ctx) {
    node.fills = paints(n.fills, ctx);
    node.clipsContent = n.clip;
    if (n.stroke) {
      node.strokes = [solid(n.stroke.color, ctx)];
      node.strokeAlign = "INSIDE";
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
      node.effects = n.effects.map((e) => {
        if (e.type === "DROP_SHADOW" || e.type === "INNER_SHADOW") {
          return __spreadValues({
            type: e.type,
            color: __spreadValues({}, e.color),
            offset: { x: e.x, y: e.y },
            radius: e.blur,
            spread: e.spread,
            visible: true,
            blendMode: "NORMAL"
          }, e.type === "DROP_SHADOW" ? { showShadowBehindNode: false } : {});
        }
        return { type: e.type, radius: e.radius, visible: true };
      });
    }
  }
  function isAuto(node) {
    return !!node && "layoutMode" in node && node.layoutMode !== "NONE";
  }
  function place(node, n, parent, parentN) {
    const auto = isAuto(parent);
    if (auto && n.absolute) node.layoutPositioning = "ABSOLUTE";
    if (!auto || n.absolute) {
      node.x = n.x - (parentN ? parentN.x : 0);
      node.y = n.y - (parentN ? parentN.y : 0);
    }
  }
  function applySizing(node, n, parent) {
    const inFlow = isAuto(parent) && !n.absolute;
    const selfAuto = isAuto(node);
    const fix = (s) => {
      if (s === "FILL" && !inFlow) return "FIXED";
      if (s === "HUG" && !selfAuto && node.type !== "TEXT") return "FIXED";
      return s;
    };
    const h = fix(n.sizingH);
    const v = fix(n.sizingV);
    if (node.type === "TEXT") {
      node.textAutoResize = h === "HUG" ? "WIDTH_AND_HEIGHT" : v === "HUG" ? "HEIGHT" : "NONE";
      if (!inFlow) return;
    } else if (!inFlow && !selfAuto) return;
    try {
      node.layoutSizingHorizontal = h;
    } catch (e) {
    }
    try {
      node.layoutSizingVertical = v;
    } catch (e) {
    }
  }
  function styleText(node, s, ctx, start, end) {
    const font = ctx.fonts.resolve(s);
    const fill = [solid(s.color, ctx)];
    const spacing = { unit: "PIXELS", value: s.letterSpacing };
    if (start === void 0 || end === void 0) {
      node.fontName = font;
      node.fontSize = Math.max(1, s.fontSize);
      node.fills = fill;
      node.letterSpacing = spacing;
      node.textDecoration = s.decoration;
      node.textCase = s.textCase;
      if (s.href) node.setRangeHyperlink(0, node.characters.length, { type: "URL", value: s.href });
      return;
    }
    node.setRangeFontName(start, end, font);
    node.setRangeFontSize(start, end, Math.max(1, s.fontSize));
    node.setRangeFills(start, end, fill);
    node.setRangeLetterSpacing(start, end, spacing);
    node.setRangeTextDecoration(start, end, s.decoration);
    node.setRangeTextCase(start, end, s.textCase);
    if (s.href) node.setRangeHyperlink(start, end, { type: "URL", value: s.href });
  }
  function buildText(n, ctx) {
    const t = figma.createText();
    t.fontName = ctx.fonts.resolve(n.style);
    t.characters = n.characters;
    styleText(t, n.style, ctx);
    for (const seg of n.segments) {
      try {
        styleText(t, seg.style, ctx, seg.start, seg.end);
      } catch (e) {
        ctx.warnings.add("Alguns trechos de texto com estilo misto foram simplificados.");
      }
    }
    t.lineHeight = n.lineHeight ? { unit: "PIXELS", value: n.lineHeight } : { unit: "AUTO" };
    t.textAlignHorizontal = n.align;
    if (n.truncate) t.textTruncation = "ENDING";
    if (n.name) t.name = n.name;
    t.resize(Math.max(1, n.w), Math.max(1, n.h));
    return t;
  }
  function buildSvg(n, ctx) {
    let f;
    try {
      f = figma.createNodeFromSvg(n.svg);
      f.fills = [];
    } catch (e) {
      f = figma.createFrame();
      f.fills = [{ type: "SOLID", color: { r: 0.85, g: 0.85, b: 0.88 } }];
      ctx.warnings.add("Algum SVG n\xE3o p\xF4de ser interpretado pelo Figma e virou placeholder.");
    }
    f.name = n.name;
    f.clipsContent = false;
    f.resize(Math.max(0.01, n.w), Math.max(0.01, n.h));
    return f;
  }
  function signature(node) {
    const kids = "children" in node ? node.children.map(signature).join(",") : "";
    return `${node.type}[${kids}]`;
  }
  function copyOverrides(src, dst) {
    if (src.type === "TEXT" && dst.type === "TEXT" && src.characters !== dst.characters) {
      try {
        dst.characters = src.characters;
      } catch (e) {
      }
    }
    if ("fills" in src && "fills" in dst && src.type !== "TEXT") {
      try {
        if (JSON.stringify(src.fills) !== JSON.stringify(dst.fills)) dst.fills = src.fills;
      } catch (e) {
      }
    }
    if ("children" in src && "children" in dst) {
      const a = src.children;
      const b = dst.children;
      a.forEach((c, i) => b[i] && copyOverrides(c, b[i]));
    }
  }
  function toComponent(frame, name, ctx) {
    const existing = ctx.components.get(name);
    if (!existing) {
      const sig = signature(frame);
      try {
        const comp = figma.createComponentFromNode(frame);
        comp.name = name;
        ctx.components.set(name, { node: comp, signature: sig });
        return comp;
      } catch (e) {
        ctx.warnings.add(`N\xE3o foi poss\xEDvel criar o componente "${name}" (componentes aninhados em componentes n\xE3o s\xE3o suportados).`);
        return frame;
      }
    }
    if (existing.signature !== signature(frame) || !frame.parent) return frame;
    const parent = frame.parent;
    const inst = existing.node.createInstance();
    parent.insertChild(parent.children.indexOf(frame), inst);
    if (isAuto(parent) && frame.layoutPositioning !== "ABSOLUTE") {
      inst.resize(frame.width, frame.height);
      try {
        inst.layoutSizingHorizontal = frame.layoutSizingHorizontal;
        inst.layoutSizingVertical = frame.layoutSizingVertical;
      } catch (e) {
      }
    } else {
      if (frame.layoutPositioning === "ABSOLUTE") inst.layoutPositioning = "ABSOLUTE";
      inst.x = frame.x;
      inst.y = frame.y;
      inst.resize(frame.width, frame.height);
    }
    copyOverrides(frame, inst);
    frame.remove();
    return inst;
  }
  function buildNode(n, parent, parentN, ctx) {
    if (n.type === "TEXT") {
      const t = buildText(n, ctx);
      parent == null ? void 0 : parent.appendChild(t);
      place(t, n, parent, parentN);
      applySizing(t, n, parent);
      if (n.opacity !== void 0) t.opacity = n.opacity;
      return t;
    }
    if (n.type === "SVG") {
      const s = buildSvg(n, ctx);
      parent == null ? void 0 : parent.appendChild(s);
      place(s, n, parent, parentN);
      applySizing(s, n, parent);
      if (n.opacity !== void 0) s.opacity = n.opacity;
      return s;
    }
    const f = figma.createFrame();
    f.name = n.name;
    applyBox(f, n, ctx);
    if (n.opacity !== void 0) f.opacity = n.opacity;
    parent == null ? void 0 : parent.appendChild(f);
    place(f, n, parent, parentN);
    if (n.layout && ctx.options.autoLayout) {
      const L = n.layout;
      f.layoutMode = L.mode;
      f.primaryAxisSizingMode = "FIXED";
      f.counterAxisSizingMode = "FIXED";
      if (L.wrap) {
        f.layoutWrap = "WRAP";
        f.counterAxisSpacing = L.crossGap;
      }
      f.itemSpacing = L.gap;
      [f.paddingTop, f.paddingRight, f.paddingBottom, f.paddingLeft] = L.padding;
      f.primaryAxisAlignItems = L.primary;
      f.counterAxisAlignItems = L.counter === "BASELINE" && L.mode === "VERTICAL" ? "MIN" : L.counter;
    }
    f.resize(Math.max(0.01, n.w), Math.max(0.01, n.h));
    for (const c of n.children) buildNode(c, f, n, ctx);
    applySizing(f, n, parent);
    if (n.component && ctx.options.components) return toComponent(f, n.component, ctx);
    return f;
  }
  async function ensureVariables(docs, ctx) {
    const tokens = docs.flatMap((d) => d.tokens || []);
    if (!tokens.length) return;
    const COLLECTION = "Norte tokens";
    const collections = await figma.variables.getLocalVariableCollectionsAsync();
    const col = collections.find((c) => c.name === COLLECTION) || figma.variables.createVariableCollection(COLLECTION);
    const modeId = col.modes[0].modeId;
    const existing = /* @__PURE__ */ new Map();
    for (const v of await figma.variables.getLocalVariablesAsync("COLOR")) {
      if (v.variableCollectionId === col.id) existing.set(v.name, v);
    }
    for (const t of tokens) {
      let v = existing.get(t.name);
      if (!v) {
        v = figma.variables.createVariable(t.name, col, "COLOR");
        existing.set(t.name, v);
      }
      v.setValueForMode(modeId, __spreadValues({}, t.color));
      try {
        v.setVariableCodeSyntax("WEB", `var(${t.cssName})`);
      } catch (e) {
      }
      const k = colorKey(t.color);
      if (!ctx.variables.has(k)) ctx.variables.set(k, v);
    }
  }
  async function buildDocuments(docs, options, progress) {
    progress("Carregando fontes\u2026");
    const fonts = await FontResolver.create();
    const ctx = {
      options,
      fonts,
      images: /* @__PURE__ */ new Map(),
      variables: /* @__PURE__ */ new Map(),
      components: /* @__PURE__ */ new Map(),
      warnings: new Set(docs.flatMap((d) => d.warnings || []))
    };
    (await fonts.preload(docs.map((d) => d.root))).forEach((w) => ctx.warnings.add(w));
    if (options.colorVariables) {
      progress("Criando vari\xE1veis de cor\u2026");
      await ensureVariables(docs, ctx);
    }
    const created = [];
    const center = figma.viewport.center;
    const totalW = docs.reduce((s, d) => s + d.root.w, 0) + 120 * (docs.length - 1);
    let x = Math.round(center.x - totalW / 2);
    const y = Math.round(center.y - Math.max(...docs.map((d) => Math.min(d.root.h, 900))) / 2);
    for (const doc of docs) {
      progress(`Construindo ${doc.viewport.label} (${doc.viewport.width}px)\u2026`);
      for (const [id, b64] of Object.entries(doc.images || {})) {
        try {
          ctx.images.set(id, figma.createImage(figma.base64Decode(b64)).hash);
        } catch (e) {
          ctx.warnings.add("Alguma imagem n\xE3o p\xF4de ser importada pelo Figma.");
        }
      }
      const root = buildNode(doc.root, null, null, ctx);
      if (root.type === "FRAME" && isAuto(root)) {
        try {
          root.layoutSizingVertical = doc.root.sizingV === "HUG" ? "HUG" : "FIXED";
        } catch (e) {
        }
      }
      root.name = docs.length > 1 ? `${doc.name} \u2014 ${doc.viewport.label}` : doc.name;
      figma.currentPage.appendChild(root);
      root.x = x;
      root.y = y;
      x += root.width + 120;
      created.push(root);
      ctx.images.clear();
    }
    figma.currentPage.selection = created;
    figma.viewport.scrollAndZoomIntoView(created);
    return { nodes: created, warnings: [...ctx.warnings] };
  }

  // src/main/code.ts
  figma.showUI(__html__, { width: 340, height: 600, themeColors: true });
  var post = (msg) => figma.ui.postMessage(msg);
  figma.ui.onmessage = async (msg) => {
    if (msg.type === "resize") {
      figma.ui.resize(msg.width, msg.height);
      return;
    }
    if (msg.type === "notify") {
      figma.notify(msg.message, { error: !!msg.error });
      return;
    }
    if (msg.type === "build") {
      try {
        const { nodes, warnings } = await buildDocuments(msg.documents, msg.options, (m) => post({ type: "progress", message: m }));
        const summary = `${nodes.length} frame(s) criado(s).` + (warnings.length ? `

Avisos:
\u2022 ${warnings.join("\n\u2022 ")}` : "");
        post({ type: "done", message: summary });
        figma.notify(`Norte to Figma: ${nodes.length} frame(s) importado(s).`);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        post({ type: "error", message });
        figma.notify(`Falha na importa\xE7\xE3o: ${message}`, { error: true });
      }
    }
  };
})();
