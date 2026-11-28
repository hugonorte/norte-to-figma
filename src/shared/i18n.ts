/**
 * Textos da interface em português e inglês. Português para quem usa o navegador/Figma em português,
 * inglês para todos os outros. O sandbox do plugin não enxerga o idioma: a UI detecta e envia `lang`.
 */
export type Lang = 'pt' | 'en';

export function detectLang(nav?: { language?: string; languages?: readonly string[] }): Lang {
  const list = [...(nav?.languages || []), nav?.language || ''];
  return list.some((l) => /^pt\b/i.test(l)) ? 'pt' : 'en';
}

type Params = Record<string, string | number>;
type Entry = { pt: string; en: string };

const DICT = {
  // UI estática
  subtitle: { pt: 'Importa um protótipo HTML como camadas editáveis.', en: 'Import an HTML prototype as editable layers.' },
  dropTitle: { pt: 'Solte o arquivo aqui', en: 'Drop your file here' },
  dropHint: { pt: 'ou clique para escolher (.html ou .norte.json)', en: 'or click to choose (.html or .norte.json)' },
  widths: { pt: 'Larguras', en: 'Widths' },
  custom: { pt: 'Personalizada', en: 'Custom' },
  options: { pt: 'Opções', en: 'Options' },
  optAutoLayout: { pt: 'Inferir auto-layout', en: 'Infer auto layout' },
  optVariables: { pt: 'Criar variáveis de cor (:root)', en: 'Create color variables (:root)' },
  optComponents: { pt: 'Componentes (data-figma-component)', en: 'Components (data-figma-component)' },
  optAnimations: { pt: 'Congelar animações no estado final', en: 'Freeze animations at their end state' },
  exportJson: { pt: 'Baixar .norte.json', en: 'Download .norte.json' },
  import: { pt: 'Importar', en: 'Import' },
  cancel: { pt: 'Cancelar', en: 'Cancel' },

  // Arquivo
  notPrototype: {
    pt: '"{name}" não é um protótipo. Use um arquivo .html (ou um .norte.json gerado por este plugin).',
    en: '"{name}" is not a prototype. Use an .html file (or a .norte.json created by this plugin).',
  },
  emptyFile: { pt: '"{name}" está vazio.', en: '"{name}" is empty.' },
  badJson: {
    pt: '"{name}" não é um JSON válido (o arquivo pode estar incompleto ou ter sido editado). Gere de novo com "Baixar .norte.json".',
    en: '"{name}" is not valid JSON (it may be incomplete or edited). Create it again with "Download .norte.json".',
  },
  notNorteJson: {
    pt: '"{name}" não é um arquivo do Norte to Figma. Só são aceitos .norte.json gerados por este plugin.',
    en: '"{name}" is not a Norte to Figma file. Only .norte.json files created by this plugin are accepted.',
  },
  jsonReady: {
    pt: '{n} documento(s) pré-capturado(s). As larguras do arquivo serão usadas.',
    en: '{n} pre-captured document(s). The widths saved in the file will be used.',
  },
  ready: { pt: 'Pronto para importar.', en: 'Ready to import.' },
  readyWidthsMeta: {
    pt: 'Pronto para importar. Larguras definidas no arquivo: {widths} px (você pode mudar).',
    en: 'Ready to import. Widths set in the file: {widths} px (you can change them).',
  },
  readyWidthsMedia: {
    pt: 'Pronto para importar. Larguras sugeridas pelas media queries: {widths} px (você pode mudar).',
    en: 'Ready to import. Widths suggested by the media queries: {widths} px (you can change them).',
  },

  // Progresso
  preparing: { pt: 'Preparando…', en: 'Preparing…' },
  loadingHtml: { pt: 'Carregando o HTML…', en: 'Loading the HTML…' },
  loadingAssets: { pt: 'Carregando fontes e imagens…', en: 'Loading fonts and images…' },
  waitingScripts: { pt: 'Aguardando scripts da página…', en: 'Waiting for page scripts…' },
  readingLayout: { pt: 'Lendo o layout…', en: 'Reading the layout…' },
  creatingLayers: { pt: 'Criando camadas no Figma…', en: 'Creating layers in Figma…' },
  creatingLayersOf: { pt: 'Criando camadas: {label} ({i}/{n})…', en: 'Creating layers: {label} ({i}/{n})…' },
  loadingFonts: { pt: 'Carregando fontes…', en: 'Loading fonts…' },
  findingComponents: { pt: 'Procurando componentes de importações anteriores…', en: 'Looking for components from earlier imports…' },
  creatingVariables: { pt: 'Criando variáveis de cor…', en: 'Creating color variables…' },
  slowCapture: {
    pt: 'Está demorando mais que o normal. Você pode cancelar e tentar com menos larguras.',
    en: 'This is taking longer than usual. You can cancel and try fewer widths.',
  },
  slowBuild: { pt: 'Página grande: o Figma ainda está criando as camadas.', en: 'Large page: Figma is still creating the layers.' },

  // Resultado
  cancelled: { pt: 'Importação cancelada.', en: 'Import cancelled.' },
  jsonSaved: { pt: 'Arquivo .norte.json gerado.', en: '.norte.json file created.' },
  done: { pt: '{n} frame(s) criado(s).', en: '{n} frame(s) created.' },
  warningsTitle: { pt: 'Avisos:', en: 'Warnings:' },
  notifyDone: { pt: 'Norte to Figma: {n} frame(s) importado(s).', en: 'Norte to Figma: {n} frame(s) imported.' },
  notifyFailed: { pt: 'Falha na importação: {message}', en: 'Import failed: {message}' },

  // Erros
  timeout: { pt: 'Tempo esgotado ({s}s) em: {step}.', en: 'Timed out ({s}s) while {step}.' },
  stepLoadHtml: { pt: 'carregar o HTML', en: 'loading the HTML' },
  stepReadLayout: { pt: 'ler o layout renderizado', en: 'reading the rendered layout' },
  noDocument: { pt: 'Não foi possível acessar o documento renderizado.', en: 'Could not access the rendered document.' },
  noWidths: { pt: 'Escolha pelo menos uma largura.', en: 'Choose at least one width.' },

  // Nomes de camadas criadas pelo plugin
  layerIcons: { pt: 'Norte · Ícones', en: 'Norte · Icons' },
  layerIcon: { pt: 'Ícone', en: 'Icon' },
  layerUnavailable: { pt: '(indisponível)', en: '(unavailable)' },
  layerPrototype: { pt: 'Protótipo', en: 'Prototype' },
  layerBorderTop: { pt: 'Borda superior', en: 'Border top' },
  layerBorderRight: { pt: 'Borda direita', en: 'Border right' },
  layerBorderBottom: { pt: 'Borda inferior', en: 'Border bottom' },
  layerBorderLeft: { pt: 'Borda esquerda', en: 'Border left' },

  // Avisos da captura e da construção
  wRepeatingGradient: {
    pt: 'Gradientes "repeating-*" foram convertidos em gradientes simples.',
    en: '"repeating-*" gradients were converted to simple gradients.',
  },
  wBgImages: {
    pt: 'Algumas imagens de fundo não puderam ser baixadas (CORS ou URL relativa).',
    en: 'Some background images could not be downloaded (CORS or relative URL).',
  },
  wImages: {
    pt: 'Algumas imagens não puderam ser baixadas (CORS, http:// ou URL relativa) e viraram placeholders cinza.',
    en: 'Some images could not be downloaded (CORS, http:// or relative URL) and became gray placeholders.',
  },
  wCanvas: { pt: 'Um <canvas> não pôde ser lido (conteúdo de outra origem).', en: 'A <canvas> could not be read (cross-origin content).' },
  wMixedText: { pt: 'Alguns trechos de texto com estilo misto foram simplificados.', en: 'Some mixed-style text runs were simplified.' },
  wSvg: { pt: 'Algum SVG não pôde ser interpretado pelo Figma e virou placeholder.', en: 'An SVG could not be parsed by Figma and became a placeholder.' },
  wNestedComponent: {
    pt: 'Não foi possível criar o componente "{name}" (componentes aninhados em componentes não são suportados).',
    en: 'Could not create the component "{name}" (components nested inside components are not supported).',
  },
  wImageImport: { pt: 'Alguma imagem não pôde ser importada pelo Figma.', en: 'An image could not be imported by Figma.' },
  wFont: {
    pt: 'Fonte "{font}" não está disponível no Figma; foi substituída.',
    en: 'Font "{font}" is not available in Figma and was replaced.',
  },
} satisfies Record<string, Entry>;

export type MsgKey = keyof typeof DICT;
export type T = (key: MsgKey, params?: Params) => string;

export function makeT(lang: Lang): T {
  return (key, params) => {
    const s = (DICT[key] as Entry)[lang] ?? (DICT[key] as Entry).en;
    return params ? s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m)) : s;
  };
}
