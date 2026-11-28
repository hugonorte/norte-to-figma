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
      return [...missing];
    }
  };

  // src/shared/i18n.ts
  var DICT = {
    // UI estática
    subtitle: { pt: "Importa um prot\xF3tipo HTML como camadas edit\xE1veis.", en: "Import an HTML prototype as editable layers." },
    dropTitle: { pt: "Solte o arquivo aqui", en: "Drop your file here" },
    dropHint: { pt: "ou clique para escolher (.html ou .norte.json)", en: "or click to choose (.html or .norte.json)" },
    widths: { pt: "Larguras", en: "Widths" },
    custom: { pt: "Personalizada", en: "Custom" },
    options: { pt: "Op\xE7\xF5es", en: "Options" },
    optAutoLayout: { pt: "Inferir auto-layout", en: "Infer auto layout" },
    optVariables: { pt: "Criar vari\xE1veis de cor (:root)", en: "Create color variables (:root)" },
    optComponents: { pt: "Componentes (data-figma-component)", en: "Components (data-figma-component)" },
    optAnimations: { pt: "Congelar anima\xE7\xF5es no estado final", en: "Freeze animations at their end state" },
    exportJson: { pt: "Baixar .norte.json", en: "Download .norte.json" },
    import: { pt: "Importar", en: "Import" },
    cancel: { pt: "Cancelar", en: "Cancel" },
    // Arquivo
    notPrototype: {
      pt: '"{name}" n\xE3o \xE9 um prot\xF3tipo. Use um arquivo .html (ou um .norte.json gerado por este plugin).',
      en: '"{name}" is not a prototype. Use an .html file (or a .norte.json created by this plugin).'
    },
    emptyFile: { pt: '"{name}" est\xE1 vazio.', en: '"{name}" is empty.' },
    badJson: {
      pt: '"{name}" n\xE3o \xE9 um JSON v\xE1lido (o arquivo pode estar incompleto ou ter sido editado). Gere de novo com "Baixar .norte.json".',
      en: '"{name}" is not valid JSON (it may be incomplete or edited). Create it again with "Download .norte.json".'
    },
    notNorteJson: {
      pt: '"{name}" n\xE3o \xE9 um arquivo do Norte to Figma. S\xF3 s\xE3o aceitos .norte.json gerados por este plugin.',
      en: '"{name}" is not a Norte to Figma file. Only .norte.json files created by this plugin are accepted.'
    },
    jsonReady: {
      pt: "{n} documento(s) pr\xE9-capturado(s). As larguras do arquivo ser\xE3o usadas.",
      en: "{n} pre-captured document(s). The widths saved in the file will be used."
    },
    ready: { pt: "Pronto para importar.", en: "Ready to import." },
    readyWidthsMeta: {
      pt: "Pronto para importar. Larguras definidas no arquivo: {widths} px (voc\xEA pode mudar).",
      en: "Ready to import. Widths set in the file: {widths} px (you can change them)."
    },
    readyWidthsMedia: {
      pt: "Pronto para importar. Larguras sugeridas pelas media queries: {widths} px (voc\xEA pode mudar).",
      en: "Ready to import. Widths suggested by the media queries: {widths} px (you can change them)."
    },
    // Progresso
    preparing: { pt: "Preparando\u2026", en: "Preparing\u2026" },
    loadingHtml: { pt: "Carregando o HTML\u2026", en: "Loading the HTML\u2026" },
    loadingAssets: { pt: "Carregando fontes e imagens\u2026", en: "Loading fonts and images\u2026" },
    waitingScripts: { pt: "Aguardando scripts da p\xE1gina\u2026", en: "Waiting for page scripts\u2026" },
    readingLayout: { pt: "Lendo o layout\u2026", en: "Reading the layout\u2026" },
    creatingLayers: { pt: "Criando camadas no Figma\u2026", en: "Creating layers in Figma\u2026" },
    creatingLayersOf: { pt: "Criando camadas: {label} ({i}/{n})\u2026", en: "Creating layers: {label} ({i}/{n})\u2026" },
    loadingFonts: { pt: "Carregando fontes\u2026", en: "Loading fonts\u2026" },
    findingComponents: { pt: "Procurando componentes de importa\xE7\xF5es anteriores\u2026", en: "Looking for components from earlier imports\u2026" },
    creatingVariables: { pt: "Criando vari\xE1veis de cor\u2026", en: "Creating color variables\u2026" },
    slowCapture: {
      pt: "Est\xE1 demorando mais que o normal. Voc\xEA pode cancelar e tentar com menos larguras.",
      en: "This is taking longer than usual. You can cancel and try fewer widths."
    },
    slowBuild: { pt: "P\xE1gina grande: o Figma ainda est\xE1 criando as camadas.", en: "Large page: Figma is still creating the layers." },
    // Resultado
    cancelled: { pt: "Importa\xE7\xE3o cancelada.", en: "Import cancelled." },
    jsonSaved: { pt: "Arquivo .norte.json gerado.", en: ".norte.json file created." },
    done: { pt: "{n} frame(s) criado(s).", en: "{n} frame(s) created." },
    warningsTitle: { pt: "Avisos:", en: "Warnings:" },
    notifyDone: { pt: "Norte to Figma: {n} frame(s) importado(s).", en: "Norte to Figma: {n} frame(s) imported." },
    notifyFailed: { pt: "Falha na importa\xE7\xE3o: {message}", en: "Import failed: {message}" },
    // Erros
    timeout: { pt: "Tempo esgotado ({s}s) em: {step}.", en: "Timed out ({s}s) while {step}." },
    stepLoadHtml: { pt: "carregar o HTML", en: "loading the HTML" },
    stepReadLayout: { pt: "ler o layout renderizado", en: "reading the rendered layout" },
    noDocument: { pt: "N\xE3o foi poss\xEDvel acessar o documento renderizado.", en: "Could not access the rendered document." },
    noWidths: { pt: "Escolha pelo menos uma largura.", en: "Choose at least one width." },
    // Nomes de camadas criadas pelo plugin
    layerIcons: { pt: "Norte \xB7 \xCDcones", en: "Norte \xB7 Icons" },
    layerIcon: { pt: "\xCDcone", en: "Icon" },
    layerUnavailable: { pt: "(indispon\xEDvel)", en: "(unavailable)" },
    layerPrototype: { pt: "Prot\xF3tipo", en: "Prototype" },
    layerBorderTop: { pt: "Borda superior", en: "Border top" },
    layerBorderRight: { pt: "Borda direita", en: "Border right" },
    layerBorderBottom: { pt: "Borda inferior", en: "Border bottom" },
    layerBorderLeft: { pt: "Borda esquerda", en: "Border left" },
    // Avisos da captura e da construção
    wRepeatingGradient: {
      pt: 'Gradientes "repeating-*" foram convertidos em gradientes simples.',
      en: '"repeating-*" gradients were converted to simple gradients.'
    },
    wBgImages: {
      pt: "Algumas imagens de fundo n\xE3o puderam ser baixadas (CORS ou URL relativa).",
      en: "Some background images could not be downloaded (CORS or relative URL)."
    },
    wImages: {
      pt: "Algumas imagens n\xE3o puderam ser baixadas (CORS, http:// ou URL relativa) e viraram placeholders cinza.",
      en: "Some images could not be downloaded (CORS, http:// or relative URL) and became gray placeholders."
    },
    wCanvas: { pt: "Um <canvas> n\xE3o p\xF4de ser lido (conte\xFAdo de outra origem).", en: "A <canvas> could not be read (cross-origin content)." },
    wMixedText: { pt: "Alguns trechos de texto com estilo misto foram simplificados.", en: "Some mixed-style text runs were simplified." },
    wSvg: { pt: "Algum SVG n\xE3o p\xF4de ser interpretado pelo Figma e virou placeholder.", en: "An SVG could not be parsed by Figma and became a placeholder." },
    wNestedComponent: {
      pt: 'N\xE3o foi poss\xEDvel criar o componente "{name}" (componentes aninhados em componentes n\xE3o s\xE3o suportados).',
      en: 'Could not create the component "{name}" (components nested inside components are not supported).'
    },
    wImageImport: { pt: "Alguma imagem n\xE3o p\xF4de ser importada pelo Figma.", en: "An image could not be imported by Figma." },
    wFont: {
      pt: 'Fonte "{font}" n\xE3o est\xE1 dispon\xEDvel no Figma; foi substitu\xEDda.',
      en: 'Font "{font}" is not available in Figma and was replaced.'
    }
  };
  function makeT(lang) {
    return (key2, params) => {
      var _a;
      const s = (_a = DICT[key2][lang]) != null ? _a : DICT[key2].en;
      return params ? s.replace(/\{(\w+)\}/g, (m, k) => k in params ? String(params[k]) : m) : s;
    };
  }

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
      if (!hash) return null;
      if (p.scaleMode === "CROP") return { type: "IMAGE", imageHash: hash, scaleMode: "CROP", imageTransform: [[1, 0, 0], [0, 1, 0]] };
      return { type: "IMAGE", imageHash: hash, scaleMode: p.scaleMode };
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
    let h = fix(n.sizingH);
    let v = fix(n.sizingV);
    if (node.type === "TEXT") {
      if (n.type === "TEXT" && n.truncate) {
        if (h === "HUG") h = "FIXED";
        v = "FIXED";
        node.textAutoResize = "NONE";
        node.resize(Math.max(1, n.w), Math.max(1, n.h));
        node.textTruncation = "ENDING";
        node.maxLines = 1;
      } else {
        node.textAutoResize = h === "HUG" ? "WIDTH_AND_HEIGHT" : v === "HUG" ? "HEIGHT" : "NONE";
      }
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
  function setLink(node, start, end, href) {
    try {
      node.setRangeHyperlink(start, end, { type: "URL", value: href });
    } catch (e) {
    }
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
        ctx.warnings.add(ctx.t("wMixedText"));
      }
    }
    t.lineHeight = n.lineHeight ? { unit: "PIXELS", value: n.lineHeight } : { unit: "AUTO" };
    t.textAlignHorizontal = n.align;
    if (n.truncate) {
      t.textTruncation = "ENDING";
      t.maxLines = 1;
    }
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
      ctx.warnings.add(ctx.t("wSvg"));
    }
    f.name = n.name;
    f.clipsContent = false;
    f.resize(Math.max(0.01, n.w), Math.max(0.01, n.h));
    return f;
  }
  function signature(node) {
    if (node.type === "INSTANCE") return "INSTANCE";
    const kids = "children" in node ? node.children.map(signature).join(",") : "";
    return `${node.type}[${kids}]`;
  }
  function shape(node) {
    return "children" in node ? node.children.map(signature).join(",") : "";
  }
  var NODE_OVERRIDES = [
    "fills",
    "strokes",
    "strokeWeight",
    "strokeTopWeight",
    "strokeRightWeight",
    "strokeBottomWeight",
    "strokeLeftWeight",
    "strokeAlign",
    "dashPattern",
    "effects",
    "opacity",
    "topLeftRadius",
    "topRightRadius",
    "bottomRightRadius",
    "bottomLeftRadius",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "itemSpacing",
    "counterAxisSpacing",
    "clipsContent",
    "visible",
    "strokesIncludedInLayout"
  ];
  var TEXT_NODE_OVERRIDES = ["textAlignHorizontal", "textAlignVertical", "opacity", "visible"];
  var TEXT_SEGMENT_FIELDS = ["fontName", "fontSize", "fills", "lineHeight", "letterSpacing", "textDecoration", "textCase"];
  function copyProps(src, dst, keys) {
    const s = src;
    const d = dst;
    for (const k of keys) {
      if (!(k in src) || !(k in dst)) continue;
      try {
        const v = s[k];
        if (v === figma.mixed) continue;
        if (JSON.stringify(v) !== JSON.stringify(d[k])) d[k] = v;
      } catch (e) {
      }
    }
  }
  function copyOverrides(src, dst, ctx) {
    if (src.type === "INSTANCE" && dst.type === "INSTANCE") {
      const main = ctx.iconOf.get(src.id);
      if (main) {
        try {
          dst.swapComponent(main);
        } catch (e) {
        }
      }
    }
    if (src.type === "TEXT" && dst.type === "TEXT") {
      if (src.characters !== dst.characters) {
        try {
          dst.characters = src.characters;
        } catch (e) {
        }
      }
      try {
        if (dst.characters === src.characters) {
          const setters = {
            fontName: (s, e, v) => dst.setRangeFontName(s, e, v),
            fontSize: (s, e, v) => dst.setRangeFontSize(s, e, v),
            fills: (s, e, v) => dst.setRangeFills(s, e, v),
            lineHeight: (s, e, v) => dst.setRangeLineHeight(s, e, v),
            letterSpacing: (s, e, v) => dst.setRangeLetterSpacing(s, e, v),
            textDecoration: (s, e, v) => dst.setRangeTextDecoration(s, e, v),
            textCase: (s, e, v) => dst.setRangeTextCase(s, e, v)
          };
          const getters = {
            fontName: (s, e) => dst.getRangeFontName(s, e),
            fontSize: (s, e) => dst.getRangeFontSize(s, e),
            fills: (s, e) => dst.getRangeFills(s, e),
            lineHeight: (s, e) => dst.getRangeLineHeight(s, e),
            letterSpacing: (s, e) => dst.getRangeLetterSpacing(s, e),
            textDecoration: (s, e) => dst.getRangeTextDecoration(s, e),
            textCase: (s, e) => dst.getRangeTextCase(s, e)
          };
          for (const seg of src.getStyledTextSegments([...TEXT_SEGMENT_FIELDS])) {
            for (const f of TEXT_SEGMENT_FIELDS) {
              const want = seg[f];
              const cur = getters[f](seg.start, seg.end);
              if (cur === figma.mixed || JSON.stringify(cur) !== JSON.stringify(want)) {
                try {
                  setters[f](seg.start, seg.end, want);
                } catch (e) {
                }
              }
            }
          }
        }
      } catch (e) {
      }
      if (src.name !== dst.name) {
        try {
          dst.name = src.name;
        } catch (e) {
        }
      }
      copyProps(src, dst, TEXT_NODE_OVERRIDES);
      return;
    }
    copyProps(src, dst, NODE_OVERRIDES);
    if ("children" in src && "children" in dst) {
      const a = src.children;
      const b = dst.children;
      a.forEach((c, i) => b[i] && copyOverrides(c, b[i], ctx));
    }
  }
  var REGISTRY_KEY = "norte:components";
  var ICONS_KEY = "norte:icons";
  var ICON_HOME_KEY = "norte:iconHome";
  function readJson(key2, fallback) {
    var _a;
    try {
      return (_a = JSON.parse(figma.root.getPluginData(key2) || "null")) != null ? _a : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function readRegistry() {
    const raw = readJson(REGISTRY_KEY, {});
    const out = {};
    for (const [k, v] of Object.entries(raw)) out[k] = Array.isArray(v) ? v : [v];
    return out;
  }
  function registerComponent(name, comp) {
    const reg = readRegistry();
    reg[name] = [...(reg[name] || []).filter((id) => id !== comp.id), comp.id];
    figma.root.setPluginData(REGISTRY_KEY, JSON.stringify(reg));
  }
  function onPage(node) {
    if (!node || node.removed) return false;
    let p = node.parent;
    while (p && p.type !== "PAGE") p = p.parent;
    return !!p;
  }
  async function loadFontsOf(node) {
    const fonts = /* @__PURE__ */ new Map();
    for (const t of node.findAllWithCriteria({ types: ["TEXT"] })) {
      for (const f of t.getRangeAllFontNames(0, t.characters.length)) fonts.set(`${f.family}|${f.style}`, f);
    }
    await Promise.all([...fonts.values()].map((f) => figma.loadFontAsync(f).catch(() => null)));
  }
  async function loadRegisteredComponents(ctx) {
    const reg = readRegistry();
    const alive = {};
    for (const [name, ids] of Object.entries(reg)) {
      for (const id of ids) {
        const node = await figma.getNodeByIdAsync(id);
        if (!node || node.type !== "COMPONENT" || !onPage(node)) continue;
        (alive[name] || (alive[name] = [])).push(id);
        const list = ctx.components.get(name) || [];
        list.push({ node, signature: shape(node) });
        ctx.components.set(name, list);
        await loadFontsOf(node);
      }
    }
    figma.root.setPluginData(REGISTRY_KEY, JSON.stringify(alive));
    const icons = readJson(ICONS_KEY, {});
    const aliveIcons = {};
    for (const [key2, id] of Object.entries(icons)) {
      const node = await figma.getNodeByIdAsync(id);
      if (!node || node.type !== "COMPONENT" || !onPage(node)) continue;
      aliveIcons[key2] = id;
      ctx.icons.set(key2, node);
    }
    figma.root.setPluginData(ICONS_KEY, JSON.stringify(aliveIcons));
    const homeId = figma.root.getPluginData(ICON_HOME_KEY);
    const home = homeId ? await figma.getNodeByIdAsync(homeId) : null;
    if (home && home.type === "FRAME" && onPage(home)) ctx.iconHome = home;
  }
  function iconKey(n) {
    const svg = n.svg.replace(/\s(fill|stroke)="(?!none")[^"]*"/g, ' $1="c"').replace(/\s(fill-opacity|stroke-opacity|opacity)="[^"]*"/g, "");
    return `${Math.round(n.w)}x${Math.round(n.h)}|${svg}`;
  }
  function iconHome(ctx) {
    if (ctx.iconHome && onPage(ctx.iconHome)) return ctx.iconHome;
    const home = figma.createFrame();
    home.name = ctx.t("layerIcons");
    home.layoutMode = "HORIZONTAL";
    home.layoutWrap = "WRAP";
    home.primaryAxisSizingMode = "FIXED";
    home.counterAxisSizingMode = "AUTO";
    home.resize(480, 64);
    home.itemSpacing = 16;
    home.counterAxisSpacing = 16;
    home.paddingTop = home.paddingRight = home.paddingBottom = home.paddingLeft = 16;
    home.cornerRadius = 8;
    home.fills = [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }];
    figma.currentPage.appendChild(home);
    figma.root.setPluginData(ICON_HOME_KEY, home.id);
    ctx.iconHome = home;
    ctx.iconHomeIsNew = true;
    return home;
  }
  function buildIconInstance(n, ctx) {
    const key2 = iconKey(n);
    let comp = ctx.icons.get(key2);
    if (!comp || !onPage(comp)) {
      const frame = buildSvg(n, ctx);
      iconHome(ctx).appendChild(frame);
      try {
        comp = figma.createComponentFromNode(frame);
      } catch (e) {
        return frame;
      }
      comp.name = `Icon / ${ctx.iconHome.children.length}`;
      ctx.icons.set(key2, comp);
      const icons = readJson(ICONS_KEY, {});
      icons[key2] = comp.id;
      figma.root.setPluginData(ICONS_KEY, JSON.stringify(icons));
    }
    const inst = comp.createInstance();
    inst.name = n.name;
    const own = buildSvg(n, ctx);
    copyOverrides(own, inst, ctx);
    own.remove();
    ctx.iconOf.set(inst.id, comp);
    return inst;
  }
  function toComponent(frame, name, ctx) {
    const sig = shape(frame);
    const existing = (ctx.components.get(name) || []).find((c) => onPage(c.node) && c.signature === sig);
    if (!existing) {
      try {
        const comp = figma.createComponentFromNode(frame);
        comp.name = name;
        ctx.components.set(name, [...ctx.components.get(name) || [], { node: comp, signature: sig }]);
        registerComponent(name, comp);
        return comp;
      } catch (e) {
        ctx.warnings.add(ctx.t("wNestedComponent", { name }));
        return frame;
      }
    }
    if (!frame.parent) return frame;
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
    copyOverrides(frame, inst, ctx);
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
      const s = ctx.options.components && ctx.componentDepth > 0 ? buildIconInstance(n, ctx) : buildSvg(n, ctx);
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
    var _a;
    const t = makeT((_a = options.lang) != null ? _a : "en");
    progress(t("loadingFonts"));
    const fonts = await FontResolver.create();
    const ctx = {
      t,
      options,
      fonts,
      images: /* @__PURE__ */ new Map(),
      variables: /* @__PURE__ */ new Map(),
      components: /* @__PURE__ */ new Map(),
      icons: /* @__PURE__ */ new Map(),
      iconOf: /* @__PURE__ */ new Map(),
      iconHome: null,
      iconHomeIsNew: false,
      componentDepth: 0,
      warnings: new Set(docs.flatMap((d) => d.warnings || []))
    };
    (await fonts.preload(docs.map((d) => d.root))).forEach((font) => ctx.warnings.add(t("wFont", { font })));
    if (options.components) {
      progress(t("findingComponents"));
      await loadRegisteredComponents(ctx);
    }
    if (options.colorVariables) {
      progress(t("creatingVariables"));
      await ensureVariables(docs, ctx);
    }
    const created = [];
    let x;
    let y;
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
      progress(docs.length > 1 ? t("creatingLayersOf", { label: doc.viewport.label, i: docs.indexOf(doc) + 1, n: docs.length }) : t("creatingLayers"));
      await new Promise((r) => setTimeout(r, 0));
      for (const [id, b64] of Object.entries(doc.images || {})) {
        try {
          ctx.images.set(id, figma.createImage(figma.base64Decode(b64)).hash);
        } catch (e) {
          ctx.warnings.add(t("wImageImport"));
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
    if (ctx.iconHome && ctx.iconHomeIsNew && created.length) {
      ctx.iconHome.x = created[0].x;
      ctx.iconHome.y = created[0].y - ctx.iconHome.height - 80;
    }
    figma.currentPage.selection = created;
    figma.viewport.scrollAndZoomIntoView(created);
    return { nodes: created, warnings: [...ctx.warnings] };
  }

  // src/main/code.ts
  figma.showUI(__html__, { width: 340, height: 600, themeColors: true });
  var post = (msg) => figma.ui.postMessage(msg);
  figma.ui.onmessage = async (msg) => {
    var _a;
    if (msg.type === "resize") {
      figma.ui.resize(msg.width, msg.height);
      return;
    }
    if (msg.type === "notify") {
      figma.notify(msg.message, { error: !!msg.error });
      return;
    }
    if (msg.type === "build") {
      const t = makeT((_a = msg.options.lang) != null ? _a : "en");
      try {
        const { nodes, warnings } = await buildDocuments(msg.documents, msg.options, (m) => post({ type: "progress", message: m }));
        const summary = t("done", { n: nodes.length }) + (warnings.length ? `

${t("warningsTitle")}
\u2022 ${warnings.join("\n\u2022 ")}` : "");
        post({ type: "done", message: summary });
        figma.notify(t("notifyDone", { n: nodes.length }));
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        post({ type: "error", message });
        figma.notify(t("notifyFailed", { message }), { error: true });
      }
    }
  };
})();
