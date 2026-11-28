# Norte to Figma

Plugin do Figma que transforma um protótipo HTML em camadas **nativas e editáveis**:
frames com auto-layout, textos com estilos mistos, vetores SVG, imagens, variáveis de cor e componentes/instâncias.

**Figma plugin:** https://www.figma.com/community/plugin/1708512448319239241

## Claude skill: figma-ready prototypes

This repository is also a **Claude Code plugin marketplace**. It ships the skill **`figma-ready-prototype`**, which
teaches Claude to write HTML prototypes that import cleanly into Figma with Norte to Figma (auto layout, color
variables, components, breakpoints). Skill source:
[`plugins/norte-to-figma/skills/figma-ready-prototype/SKILL.md`](plugins/norte-to-figma/skills/figma-ready-prototype/SKILL.md).

**Install in Claude Code (terminal)** — send these as two separate messages in a Claude Code terminal session:

```
/plugin marketplace add hugonorte/norte-to-figma
/plugin install norte-to-figma@norte-to-figma
```

The same from a shell: `claude plugin marketplace add hugonorte/norte-to-figma` and then
`claude plugin install norte-to-figma@norte-to-figma`. After installing, just ask for a prototype ("create a landing
page prototype for Figma"), or call the skill explicitly with `/norte-to-figma:figma-ready-prototype`.

**Install in the VS Code / JetBrains extension, or without the `claude` CLI** — the `/plugin` commands are not
available there. Ask Claude: *"Install the skill from https://github.com/hugonorte/norte-to-figma"*, or copy the skill
folder yourself (below). The skill is then available in every project as `/figma-ready-prototype`; open a new
conversation if it does not show up.

**Instructions for Claude Code, when a user asks to "install the skill from this repository":** if the `claude` CLI is
available in the shell, run the two `claude plugin …` commands above. Otherwise install it as a personal skill by
copying the folder `plugins/norte-to-figma/skills/figma-ready-prototype` to `~/.claude/skills/figma-ready-prototype`
(if that folder already exists, replace it), then tell the user to open a new conversation:

```bash
# macOS / Linux / Git Bash on Windows
git clone --depth 1 https://github.com/hugonorte/norte-to-figma.git "${TMPDIR:-/tmp}/norte-to-figma"
mkdir -p ~/.claude/skills
rm -rf ~/.claude/skills/figma-ready-prototype
cp -r "${TMPDIR:-/tmp}/norte-to-figma/plugins/norte-to-figma/skills/figma-ready-prototype" ~/.claude/skills/
rm -rf "${TMPDIR:-/tmp}/norte-to-figma"
```

```powershell
# Windows PowerShell
$src = Join-Path $env:TEMP 'norte-to-figma'
git clone --depth 1 https://github.com/hugonorte/norte-to-figma.git $src
$dst = Join-Path $HOME '.claude\skills\figma-ready-prototype'
New-Item -ItemType Directory -Force (Split-Path $dst) | Out-Null
if (Test-Path $dst) { Remove-Item -Recurse -Force $dst }
Copy-Item -Recurse (Join-Path $src 'plugins\norte-to-figma\skills\figma-ready-prototype') $dst
Remove-Item -Recurse -Force $src
```

**claude.ai:** zip the folder `plugins/norte-to-figma/skills/figma-ready-prototype/` and upload it as a custom skill
in the claude.ai settings (Capabilities → Skills).

---

```
Claude (chat) ──► prototypes/tela.html ──► artefato (preview)
                          │
                          ▼
   Plugin "Norte to Figma" (Figma no navegador ou Desktop)
   renderiza o HTML num iframe em 1+ larguras
   ──► mede layout + estilos ──► formato norte (JSON)
   ──► cria frames / auto-layout / textos / variáveis / componentes
```

## Qual formato exportar?

**O próprio `.html` autocontido.** É o formato mais eficiente e o que melhor se encaixa no Figma, porque:

- converter HTML em camadas exige um motor de layout de verdade, e a UI do plugin já roda num Chromium. O plugin
  renderiza o HTML na hora, sem servidor e sem extensão;
- o mesmo arquivo pode ser importado em **várias larguras** (Desktop, Tablet, Mobile), já que as media queries são reavaliadas.
  Um arquivo pré-convertido ficaria preso a uma largura;
- é exatamente o arquivo do artefato, então não existe etapa de exportação nem risco de divergência.

O **`.norte.json`** é o formato intermediário (geometria + estilos já resolvidos, imagens em base64). Use quando:
- quiser capturar uma página **ao vivo** que depende de login ou estado (ex.: uma tela do sistema rodando local):
  cole `dist/capture.js` no console do DevTools e importe o `.norte.json` gerado;
- quiser inspecionar ou depurar a captura (botão **Baixar .norte.json** no plugin).

SVG e imagens **não** servem como formato de troca: viram vetores ou bitmaps planos, sem auto-layout nem texto editável.

## Instalação

**Usuários:** depois de publicado, o plugin fica na Comunidade do Figma e funciona no Figma do navegador e no Desktop,
sem instalar nada. A interface aparece em português ou inglês, conforme o idioma do navegador/Figma.

**Desenvolvimento:** requer Node 18+ e o **Figma Desktop**, porque plugins em desenvolvimento só rodam no app.

```bash
npm install
npm run build
```

No Figma Desktop: **Plugins → Development → Import plugin from manifest…** → selecione `manifest.json` desta pasta.
Depois ele fica em **Plugins → Development → Norte to Figma**.

## Uso

1. Abra o plugin e solte o `.html` (ou `.norte.json`) na área indicada.
2. Escolha as larguras e as opções:
   - **Inferir auto-layout**: converte flex e fluxo de blocos em auto-layout (desligado: tudo posicionado em absoluto).
   - **Criar variáveis de cor**: custom properties de cor em `:root` viram variáveis na coleção "Norte tokens", e os preenchimentos são ligados a elas.
   - **Componentes**: elementos com `data-figma-component` viram componente + instâncias.
   - **Congelar animações**: salta animações e transições CSS para o estado final.
3. **Importar**. Os frames aparecem no centro da tela, lado a lado (um por largura).

## Como o HTML vira Figma

| HTML/CSS | Figma |
|---|---|
| `display:flex` + `gap`, `padding`, `justify-content`, `align-items` | Auto-layout (direção, espaçamento, padding, alinhamentos, Space between, Wrap) |
| Blocos empilhados | Auto-layout vertical (gap inferido da geometria) |
| `flex:1` (iguais), `align-items: stretch`, blocos | Fill container |
| Elementos que se ajustam ao conteúdo | Hug contents |
| `position:absolute/fixed` | Filho Absolute |
| `background-color`, `linear/radial-gradient`, `background-image:url()` | Fills (sólido, gradiente, imagem) |
| `border` (inclusive por lado e tracejada) | Stroke interno (pesos por lado) |
| `border-radius` | Corner radius (por canto) |
| `box-shadow` (inclusive `inset`), `filter: blur`, `backdrop-filter: blur` | Drop/Inner shadow, Layer/Background blur |
| `overflow: hidden` | Clip content |
| Texto com `<b>`, `<em>`, `<a>`, cores | Um nó de texto com estilos por trecho e hyperlinks |
| `text-transform`, `letter-spacing`, `line-height`, `text-align`, ellipsis | Text case, letter spacing, line height, alinhamento, truncamento |
| `<svg>` inline | Vetor editável |
| `<img>`, `<canvas>` | Frame com image fill |
| `<input>`, `<textarea>`, `<select>`, checkbox/radio | Frame + texto (valor ou placeholder) |
| `--color-*` em `:root` | Variáveis de cor ligadas aos fills |
| `data-figma-component` | Componente + instâncias com overrides |

Ícones de fonte (Font Awesome, Glyphicons, Material Icons via `::before`/`::after` num elemento vazio) viram imagens 2x
do glifo, desenhadas com a fonte que a página carregou.

Limitações conhecidas: outros pseudo-elementos (`::before/::after` com texto ou decoração), marcadores de lista, `transform` (rotação),
fontes que não existem no Figma (substituídas por Inter, com aviso) e imagens sem CORS (viram placeholder).
Convenções para obter o melhor resultado estão em [CLAUDE.md](CLAUDE.md).

## Testar a captura sem o Figma

```bash
node scripts/test-capture.mjs prototypes/exemplo-dashboard.html 1440
```

Renderiza no Edge/Chrome headless, roda o mesmo serializador do plugin, imprime a árvore com o auto-layout
inferido e salva o `.norte.json` em `.test-output/`.

## Publicação

Material do anúncio (ícone, capa, textos em inglês, respostas de segurança de dados) em [publish/](publish/LISTING.md).
Histórico de versões em [CHANGELOG.md](CHANGELOG.md).

### Como lançar uma versão

O Figma publica a partir dos arquivos locais (`manifest.json` + `dist/`), pelo Figma Desktop. O GitHub guarda o
histórico. Versionamento semântico: correção = `x.y.Z`, recurso compatível = `x.Y.0`, mudança incompatível = `X.0.0`.

1. Bug: abra uma issue descrevendo como reproduzir, o esperado, o que acontece e a causa.
2. Corrija, rode `npm run typecheck`, `npm run build` e o teste headless; para bugs, acrescente um protótipo de
   regressão em `prototypes/teste-*.html`. Teste no Figma Desktop pelo plugin de desenvolvimento.
3. `npm version X.Y.Z --no-git-tag-version` e uma entrada nova no `CHANGELOG.md` (citando a issue).
4. Commit `fix: … (#N)` com `Fixes #N` no corpo, tag anotada `vX.Y.Z`, `git push origin main --follow-tags`.
5. No GitHub, crie a Release a partir da tag, com a entrada do CHANGELOG como notas.
6. No Figma Desktop: **Plugins → Development → Manage plugins in development → … → Publish new version**, com as
   mesmas notas.

## Estrutura

```
manifest.json            manifest do plugin (aponta para dist/)
build.mjs                build com esbuild (UI com script inline)
src/shared/types.ts      formato norte (contrato entre captura e construção)
src/shared/i18n.ts       textos da interface em português e inglês
src/capture/serializer.ts DOM renderizado → formato norte (inferência de auto-layout)
src/capture/capture.ts   versão "console do DevTools" da captura
src/ui/                  UI do plugin (renderiza o HTML num iframe oculto)
src/main/                sandbox do plugin: fontes, variáveis, construção dos nós
prototypes/              protótipos gerados pelo Claude
scripts/test-capture.mjs teste headless da captura
```
