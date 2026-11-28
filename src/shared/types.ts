/**
 * Formato intermediário "norte" (.norte.json).
 *
 * É o contrato entre a captura (que roda num navegador e enxerga o layout real)
 * e o construtor (que roda no sandbox do Figma e cria os nós).
 * Todas as coordenadas estão em px CSS, absolutas em relação ao documento capturado;
 * o construtor converte para coordenadas relativas ao pai.
 */

export const NORTE_FORMAT = 'norte-figma';
export const NORTE_VERSION = 1;

export interface RGBA {
  r: number; // 0..1
  g: number;
  b: number;
  a: number;
}

export interface NColorStop {
  position: number; // 0..1
  color: RGBA;
}

export type NPaint =
  | { type: 'SOLID'; color: RGBA }
  | {
      type: 'GRADIENT_LINEAR' | 'GRADIENT_RADIAL';
      stops: NColorStop[];
      /** Matriz 2x3 no formato do Figma (gradientTransform). */
      transform: [[number, number, number], [number, number, number]];
    }
  | { type: 'IMAGE'; imageId: string; scaleMode: 'FILL' | 'FIT' | 'TILE' | 'CROP' };

export interface NShadow {
  type: 'DROP_SHADOW' | 'INNER_SHADOW';
  color: RGBA;
  x: number;
  y: number;
  blur: number;
  spread: number;
}

export type NEffect = NShadow | { type: 'LAYER_BLUR' | 'BACKGROUND_BLUR'; radius: number };

export type Sizing = 'FIXED' | 'HUG' | 'FILL';
export type Align = 'MIN' | 'CENTER' | 'MAX';

export interface NAutoLayout {
  mode: 'HORIZONTAL' | 'VERTICAL';
  wrap: boolean;
  gap: number;
  /** Espaçamento entre linhas quando wrap = true. */
  crossGap: number;
  padding: [number, number, number, number]; // top, right, bottom, left
  primary: Align | 'SPACE_BETWEEN';
  counter: Align | 'BASELINE';
}

export interface NBase {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  opacity?: number;
  /** Fora do fluxo (position absolute/fixed): ABSOLUTE dentro de pais com auto-layout. */
  absolute?: boolean;
  /** Definido pelo pai: como este nó se dimensiona em cada eixo. */
  sizingH: Sizing;
  sizingV: Sizing;
}

export interface NStroke {
  color: RGBA;
  weights: [number, number, number, number]; // top, right, bottom, left
  dashed: boolean;
}

export interface NFrame extends NBase {
  type: 'FRAME';
  fills: NPaint[];
  stroke?: NStroke;
  /** A borda conta no layout (box-sizing: border-box): o padding já não inclui a espessura do stroke. */
  strokesInLayout?: boolean;
  radius?: [number, number, number, number]; // tl, tr, br, bl
  effects?: NEffect[];
  clip: boolean;
  layout?: NAutoLayout;
  /** data-figma-component: vira componente (1ª ocorrência) ou instância (demais). */
  component?: string;
  children: NNode[];
}

export interface NTextStyle {
  fontFamilies: string[]; // lista CSS, em ordem de preferência
  fontWeight: number;
  italic: boolean;
  fontSize: number;
  color: RGBA;
  letterSpacing: number; // px
  decoration: 'NONE' | 'UNDERLINE' | 'STRIKETHROUGH';
  textCase: 'ORIGINAL' | 'UPPER' | 'LOWER' | 'TITLE';
  href?: string;
}

export interface NTextSegment {
  start: number;
  end: number;
  style: NTextStyle;
}

export interface NText extends NBase {
  type: 'TEXT';
  characters: string;
  style: NTextStyle;
  /** Trechos com estilo diferente do base (negrito, link, cor...). */
  segments: NTextSegment[];
  lineHeight: number | null; // px; null = auto
  align: 'LEFT' | 'CENTER' | 'RIGHT' | 'JUSTIFIED';
  truncate: boolean;
}

export interface NSvg extends NBase {
  type: 'SVG';
  svg: string;
}

export type NNode = NFrame | NText | NSvg;

export interface NToken {
  /** Nome no Figma, ex.: "color/primary". */
  name: string;
  /** Nome original da custom property, ex.: "--color-primary". */
  cssName: string;
  color: RGBA;
}

export interface NDocument {
  format: typeof NORTE_FORMAT;
  version: typeof NORTE_VERSION;
  name: string;
  viewport: { width: number; height: number; label: string };
  root: NFrame;
  /** Cores declaradas como custom properties em :root. */
  tokens: NToken[];
  /** imageId -> bytes em base64 (PNG, JPEG ou GIF). */
  images: Record<string, string>;
  warnings: string[];
}

export interface BuildOptions {
  /** Idioma das mensagens (o sandbox do plugin não enxerga o idioma do navegador). */
  lang?: import('./i18n').Lang;
  autoLayout: boolean;
  colorVariables: boolean;
  components: boolean;
}

/** Mensagens UI -> main. */
export type UiToMain =
  | { type: 'build'; documents: NDocument[]; options: BuildOptions }
  | { type: 'resize'; width: number; height: number }
  | { type: 'notify'; message: string; error?: boolean };

/** Mensagens main -> UI. */
export type MainToUi =
  | { type: 'progress'; message: string }
  | { type: 'done'; message: string }
  | { type: 'error'; message: string };
