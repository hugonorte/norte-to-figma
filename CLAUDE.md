# norte_to_figma — instruções para o Claude

Este projeto é um plugin do Figma que importa protótipos HTML como camadas nativas e editáveis
(frames com auto-layout, textos com estilos, variáveis de cor, componentes). O fluxo de uso é:

1. O usuário pede um protótipo no chat.
2. O Claude escreve o HTML em `prototypes/<slug>.html` seguindo as convenções abaixo e o publica como artefato
   (o artefato é o mesmo arquivo, então o que o usuário vê é exatamente o que será importado).
3. O Claude valida a captura: `node scripts/test-capture.mjs prototypes/<slug>.html [largura]`
   e confere no resumo se as seções principais saíram com auto-layout (`[→ ...]` / `[↓ ...]`), não `[absoluto]`.
4. O usuário importa o `.html` no plugin **Norte to Figma** (Figma no navegador ou Desktop) e escolhe as larguras.

As convenções abaixo também são distribuídas como skill do Claude Code, em
`plugins/norte-to-figma/skills/figma-ready-prototype/SKILL.md` (em inglês). Ao mudar uma convenção aqui,
atualize a skill também, e suba a `version` em `plugins/norte-to-figma/.claude-plugin/plugin.json` e em
`.claude-plugin/marketplace.json`.

## Convenções de protótipo ("Figma-ready")

O plugin lê o layout real renderizado pelo Chromium. Quanto mais o HTML seguir isto, mais o resultado
fica idêntico e idiomático no Figma:

**Arquivo**
- Um único `.html` autocontido: CSS em `<style>`, sem build, sem caminhos relativos para assets.
- `<meta charset="utf-8">` e um `<title>`, que vira o nome do frame no Figma.
- `body { margin: 0 }` e um contêiner raiz. Responsividade com media queries: o plugin renderiza em cada largura escolhida.
- `<meta name="figma-widths" content="1440,768,390">` com as larguras em que o protótipo foi pensado: o plugin já abre
  com elas marcadas. Sem a meta, ele sugere pelas media queries (sem media query = só Desktop).

**Layout → auto-layout**
- Use **flexbox com `gap`** para todo espaçamento entre irmãos. Margens entre irmãos funcionam, mas viram padding geométrico ou posição absoluta.
- `padding` vira padding do auto-layout; `justify-content` / `align-items` viram os alinhamentos.
  `space-between` vira Space between; `flex-wrap: wrap` vira Wrap.
- `flex: 1` em irmãos de mesmo tamanho vira Fill. Proporções diferentes (`flex: 2` vs `flex: 1`) viram larguras fixas, porque o Figma não tem pesos.
- Grid simples (colunas iguais) funciona. Evite `grid-area`/spans complexos, `float`, `transform`, margens negativas e `position: sticky`.
- `position: absolute` vira filho Absolute dentro do auto-layout (bom para badges e indicadores).

**Cores e tokens**
- Declare as cores como custom properties em `:root` (`--color-primary`, `--color-text-muted`...). Elas viram variáveis
  na coleção "Norte tokens" (`color/primary`...), e os preenchimentos com a mesma cor ficam ligados à variável.

**Texto**
- Cada texto no seu elemento (`<h1>`, `<p>`, `<span>`). Negrito, itálico, cor e links inline viram estilos mistos no mesmo nó de texto.
- Prefira fontes do Google Fonts (Inter, Roboto, Manrope, IBM Plex...), que existem no Figma.
- `::before` / `::after` com `content` **não** são importados (exceção: ícone de fonte num elemento vazio, que vira imagem).
  Os marcadores de `<ul>`/`<ol>` também não: use bullets explícitos.
- `<img>` com largura e altura fixas sem `object-fit` estica a imagem (como no navegador). Use `object-fit: cover` para recortar.

**Ícones e imagens**
- Ícones como `<svg>` inline com `stroke/fill="currentColor"` viram vetores editáveis.
- Imagens: data URI ou URLs absolutas com CORS (ex.: images.unsplash.com). As outras viram placeholders.

**Atributos `data-figma-*`**
- `data-figma-name="Sidebar"`: nome da camada (senão usa a tag + 1ª classe).
- `data-figma-component="Button / Primary"`: a 1ª ocorrência vira componente e as demais com a mesma estrutura viram
  instâncias (com overrides de texto e preenchimento). Use em itens repetidos (botões, cards, linhas de lista, itens de menu).
  Não aninhe componentes dentro de componentes.
- `data-figma-layout="none"`: força posicionamento absoluto nesse contêiner.
- `data-figma-ignore`: não importa o elemento.

**Estado**
- O protótipo deve abrir já no estado final. Nada de animações de entrada por scroll nem `opacity: 0` inicial.
  Animações CSS simples são congeladas no estado final pelo plugin.
- Scripts são permitidos (o HTML roda de verdade), mas o que é importado é o DOM depois de carregado.

## Desenvolvimento

- `npm run build` (ou `npm run watch`) gera `dist/`. O manifest aponta para `dist/code.js` e `dist/ui.html`.
- `npm run typecheck` checa os tipos.
- Estrutura: `src/capture/serializer.ts` (DOM → formato norte, roda num navegador), `src/main/` (formato norte → nós do Figma,
  roda no sandbox do plugin), `src/ui/` (UI do plugin, que renderiza o HTML num iframe oculto), `src/shared/types.ts` (contrato).
