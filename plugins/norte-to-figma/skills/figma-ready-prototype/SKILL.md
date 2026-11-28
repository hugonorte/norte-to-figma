---
name: figma-ready-prototype
description: Write HTML prototypes that import cleanly into Figma with the Norte to Figma plugin (auto layout, color variables, components, breakpoints). Use whenever the user asks for an HTML prototype, mockup, landing page, screen or UI that they want to bring into Figma, or mentions Norte to Figma.
---

# Figma-ready HTML prototypes (Norte to Figma)

The user will import the HTML you write into Figma with the **Norte to Figma** plugin
(https://www.figma.com/community/plugin/1708512448319239241). The plugin renders the page in the browser,
reads the real layout and rebuilds it as native Figma layers. The closer the HTML follows these rules,
the more the result looks identical in Figma **and** is idiomatic (auto layout, variables, components)
instead of a pile of absolutely positioned boxes.

## Workflow

1. Write **one self-contained `.html` file** (default: `prototypes/<slug>.html` in the current project, unless the
   user names another place). If the environment can show a preview of the file, show the same file, so what the
   user sees is exactly what will be imported.
2. Before finishing, check the file against the checklist at the end of this skill.
3. Tell the user how to import it: open **Norte to Figma** in Figma (browser or desktop), drop the `.html` file,
   keep the preselected widths and click **Import**.

## File

- Single file: CSS in a `<style>` tag, no build step, no relative paths to local assets.
- Include `<meta charset="utf-8">` and a `<title>`; the title becomes the frame name in Figma.
- `body { margin: 0 }` and one root container.
- Declare the widths the design is meant for, so the plugin opens with them selected:
  `<meta name="figma-widths" content="1440,768,390">` (one frame is created per width).
  Use only `1440` for desktop-only designs.
- Responsiveness with **media queries** (`max-width`/`min-width` in px). The plugin renders the page again at every
  width, so each breakpoint becomes its own frame.

## Layout → auto layout

- Use **flexbox with `gap`** for all spacing between siblings. Margins between siblings still work, but they turn
  into geometric padding or absolute positioning.
- `padding` becomes auto-layout padding (borders are handled for you); `justify-content` / `align-items` become the
  alignment. `space-between` becomes *Space between*; `flex-wrap: wrap` becomes *Wrap*.
- `flex: 1` on equal siblings becomes *Fill container*. Different ratios (`flex: 2` vs `flex: 1`) become fixed widths,
  because Figma has no flex weights.
- Simple grids are fine, but they are imported with absolute positions; prefer flex rows (with `flex-wrap`) for card
  grids.
- Avoid `grid-area` and complex spans, `float`, `transform`, negative margins and `position: sticky`.
- `position: absolute` becomes an *Absolute* child inside auto layout. Good for badges, dots and counters.

## Colors and tokens

- Declare colors as custom properties in `:root` (`--color-primary`, `--color-text`, `--color-muted`,
  `--color-border`, `--color-surface`, `--color-bg`...) and use them everywhere with `var(...)`.
  They become variables in the "Norte tokens" collection (`color/primary`...), and every fill with that color is
  bound to the variable.

## Text

- Put each piece of text in its own element (`<h1>`, `<p>`, `<span>`, `<a>`). Bold, italic, color and links inside a
  paragraph become mixed styles in one text layer.
- Use Google Fonts families that exist in Figma (Inter, Roboto, Manrope, IBM Plex Sans/Mono, Poppins, Montserrat,
  DM Sans...). Other fonts are replaced by Inter.
- `::before` / `::after` content is **not** imported (except font icons on empty elements). Do not use them for text,
  decorations or bullets. List markers of `<ul>`/`<ol>` are not imported either: write bullets as real elements.
- `text-overflow: ellipsis` with `white-space: nowrap` becomes truncated text.

## Icons and images

- Icons: inline `<svg>` with `stroke="currentColor"` or `fill="currentColor"`. They become editable vectors, and inside
  components they become swappable icon components. (Icon fonts such as Font Awesome also work, but they are imported
  as images, not vectors.)
- Images: absolute `https://` URLs that allow CORS (for example `images.unsplash.com`) or data URIs.
  `http://` images and hosts without CORS become gray placeholders.
- Use `object-fit: cover` on `<img>` with fixed width and height when the image should be cropped; without
  `object-fit` the image is stretched, as in the browser.

## `data-figma-*` attributes

- `data-figma-name="Sidebar"`: layer name (otherwise the tag + first class is used). Name the main sections.
- `data-figma-component="Button / Primary"`: the first occurrence becomes a component and the following ones with the
  same structure become instances, with their own texts, colors and icons as overrides. Use it on repeated items:
  buttons, cards, list rows, menu items, badges. Repeated items with the same name must have the same element
  structure (icons may differ). Do not nest components inside components.
- `data-figma-layout="none"`: force absolute positioning inside that container.
- `data-figma-ignore`: do not import the element.

## State

- The page must open in its final state: no scroll-triggered entrance animations and no initial `opacity: 0`.
  Simple CSS animations are frozen at their end state by the plugin.
- Scripts are allowed (the HTML really runs), but what is imported is the DOM shortly after load. Content inserted
  more than a few seconds later is not captured.

## Checklist before handing over

- [ ] One `.html` file, `<meta charset>`, `<title>`, `<meta name="figma-widths">`, `body { margin: 0 }`.
- [ ] Spacing with flex + `gap`; no floats, transforms, negative margins or sticky.
- [ ] All colors come from `:root` custom properties.
- [ ] Repeated items have `data-figma-component` and identical structure; main sections have `data-figma-name`.
- [ ] Icons are inline SVG with `currentColor`; images use https URLs with CORS or data URIs.
- [ ] No text, bullets or decorations in `::before`/`::after`; no initial hidden state.
- [ ] Media queries match the widths declared in `figma-widths`.
