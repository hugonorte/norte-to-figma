/**
 * Resolve a lista CSS de font-family + peso/itálico para uma FontName disponível no Figma,
 * e carrega tudo antes da construção (o Figma exige loadFontAsync antes de editar texto).
 */
import type { NNode, NTextStyle } from '../shared/types';

const FALLBACK_FAMILY = 'Inter';

const GENERIC: Record<string, string[]> = {
  'sans-serif': ['Inter'],
  'system-ui': ['Inter'],
  'ui-sans-serif': ['Inter'],
  '-apple-system': ['SF Pro Text', 'SF Pro', 'Inter'],
  blinkmacsystemfont: ['SF Pro Text', 'SF Pro', 'Inter'],
  serif: ['Georgia', 'Times New Roman', 'Noto Serif', 'Merriweather'],
  'ui-serif': ['Georgia', 'Noto Serif'],
  monospace: ['JetBrains Mono', 'Roboto Mono', 'Source Code Pro', 'Consolas', 'Menlo'],
  'ui-monospace': ['SF Mono', 'JetBrains Mono', 'Roboto Mono', 'Menlo', 'Consolas'],
  sfmono: ['SF Mono', 'Roboto Mono'],
  'sfmono-regular': ['SF Mono', 'Roboto Mono'],
  cursive: ['Caveat'],
  fantasy: ['Inter'],
};

const WEIGHTS: [string, number][] = [
  ['hairline', 100], ['thin', 100], ['extralight', 200], ['ultralight', 200],
  ['semibold', 600], ['demibold', 600], ['extrabold', 800], ['ultrabold', 800],
  ['black', 900], ['heavy', 900], ['light', 300], ['medium', 500], ['bold', 700],
  ['regular', 400], ['normal', 400], ['book', 400], ['roman', 400],
];

function weightOf(style: string): number {
  const k = style.toLowerCase().replace(/[\s_-]/g, '');
  for (const [kw, w] of WEIGHTS) if (k.includes(kw)) return w;
  return 400;
}

const isItalic = (style: string) => /italic|oblique/i.test(style);
const key = (f: FontName) => `${f.family}::${f.style}`;

export class FontResolver {
  private families = new Map<string, { family: string; styles: string[] }>();
  private failed = new Set<string>();
  private cache = new Map<string, FontName>();

  static async create(): Promise<FontResolver> {
    const r = new FontResolver();
    const list = await figma.listAvailableFontsAsync();
    for (const f of list) {
      const k = f.fontName.family.toLowerCase();
      const entry = r.families.get(k) || { family: f.fontName.family, styles: [] };
      entry.styles.push(f.fontName.style);
      r.families.set(k, entry);
    }
    return r;
  }

  private pick(family: string, weight: number, italic: boolean): FontName | null {
    const entry = this.families.get(family.toLowerCase());
    if (!entry) return null;
    let best: { style: string; score: number } | null = null;
    for (const style of entry.styles) {
      let score = Math.abs(weightOf(style) - weight);
      if (isItalic(style) !== italic) score += 1000;
      if (/condensed|expanded|narrow|wide|display|caption/i.test(style)) score += 50;
      if (!best || score < best.score) best = { style, score };
    }
    if (!best) return null;
    const font = { family: entry.family, style: best.style };
    return this.failed.has(key(font)) ? null : font;
  }

  resolve(s: Pick<NTextStyle, 'fontFamilies' | 'fontWeight' | 'italic'>): FontName {
    const ck = `${s.fontFamilies.join('|')}::${s.fontWeight}::${s.italic}`;
    const cached = this.cache.get(ck);
    if (cached && !this.failed.has(key(cached))) return cached;
    let font: FontName | null = null;
    for (const fam of s.fontFamilies) {
      const candidates = GENERIC[fam.toLowerCase()] || [fam];
      for (const c of candidates) {
        font = this.pick(c, s.fontWeight, s.italic);
        if (font) break;
      }
      if (font) break;
    }
    font = font || this.pick(FALLBACK_FAMILY, s.fontWeight, s.italic) || { family: FALLBACK_FAMILY, style: 'Regular' };
    this.cache.set(ck, font);
    return font;
  }

  /** Carrega todas as fontes usadas; as que falharem caem para Inter. Retorna avisos. */
  async preload(roots: NNode[]): Promise<string[]> {
    const needed = new Map<string, FontName>();
    const add = (s: NTextStyle) => {
      const f = this.resolve(s);
      needed.set(key(f), f);
      if (s.fontFamilies.length && !s.fontFamilies.some((fam) => this.families.has(fam.toLowerCase()) || GENERIC[fam.toLowerCase()])) {
        missing.add(s.fontFamilies[0]);
      }
    };
    const missing = new Set<string>();
    const visit = (n: NNode) => {
      if (n.type === 'TEXT') {
        add(n.style);
        n.segments.forEach((seg) => add(seg.style));
      } else if (n.type === 'FRAME') n.children.forEach(visit);
    };
    roots.forEach(visit);
    needed.set(key({ family: FALLBACK_FAMILY, style: 'Regular' }), { family: FALLBACK_FAMILY, style: 'Regular' });

    await Promise.all(
      [...needed.values()].map(async (f) => {
        try {
          await figma.loadFontAsync(f);
        } catch {
          this.failed.add(key(f));
        }
      }),
    );
    if (this.failed.size) {
      // Fontes que falharam: limpa o cache e garante que os substitutos estejam carregados.
      this.cache.clear();
      const retry = new Map<string, FontName>();
      const revisit = (n: NNode) => {
        if (n.type === 'TEXT') {
          [n.style, ...n.segments.map((s) => s.style)].forEach((s) => {
            const f = this.resolve(s);
            retry.set(key(f), f);
          });
        } else if (n.type === 'FRAME') n.children.forEach(revisit);
      };
      roots.forEach(revisit);
      for (const f of retry.values()) {
        try {
          await figma.loadFontAsync(f);
        } catch {
          this.failed.add(key(f));
        }
      }
    }
    return [...missing].map((m) => `Fonte "${m}" não está disponível no Figma; foi substituída.`);
  }
}
