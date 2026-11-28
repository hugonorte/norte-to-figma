# Changelog

All notable changes to Norte to Figma are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
The version is the one in `package.json`; each release is tagged `vX.Y.Z` in this repository.

## [Unreleased]

## [1.0.1] - 2026-11-28

### Fixed

- The import no longer fails with `in setRangeHyperlink: Unsupported or invalid hyperlink url` when the HTML has
  placeholder links such as `<a href="#">` ([#2](https://github.com/hugonorte/norte-to-figma/issues/2)).
  - Only `http(s):`, `mailto:` and `tel:` links become Figma hyperlinks. Fragment links (`#`, `#section`),
    `javascript:` and relative URLs are imported as plain text. Inside the plugin's iframe these resolve to
    `about:srcdoc#…`, which Figma rejects.
  - A link that Figma still rejects is skipped, so one bad link can no longer abort the whole import.

### Added

- Claude Code skill `figma-ready-prototype`. This repository is now a Claude Code plugin marketplace
  (`/plugin marketplace add hugonorte/norte-to-figma`), and the README explains how to install the skill without the CLI.
- Regression fixture `prototypes/teste-links.html`, which covers every kind of link.

## [1.0.0] - 2026-11-28

First version submitted to the Figma Community
(plugin id `1708512448319239241`, https://www.figma.com/community/plugin/1708512448319239241).

### Added

- Import an HTML prototype as native Figma layers: frames with auto layout (direction, gap, padding, alignment,
  Space between, Wrap, Fill/Hug), text with mixed styles and links, SVG vectors, image fills, shadows, blurs,
  borders and corner radii.
- Color variables from `:root` custom properties, bound to the fills that use them ("Norte tokens" collection).
- Components and instances from `data-figma-component`, with overrides for text, text styles, fills, strokes,
  radii, effects and padding. Icons inside components become swappable icon components. Repeated imports reuse the
  existing components instead of duplicating them.
- One frame per width (Desktop, Tablet, Mobile, custom), with the media queries applied. The widths are
  preselected from `<meta name="figma-widths">` or from the media queries.
- Font icons (Font Awesome, Glyphicons and similar, via `::before`/`::after`) imported as 2x images.
- Progress with the current step, elapsed time, a slow-step notice and Cancel. Time limits on every step.
- Interface in English and Portuguese, picked automatically from the browser/Figma language.
- `.norte.json` export and import, and `capture.js` to capture a live page from the browser console.

[Unreleased]: https://github.com/hugonorte/norte-to-figma/compare/v1.0.1...HEAD
[1.0.1]: https://github.com/hugonorte/norte-to-figma/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/hugonorte/norte-to-figma/releases/tag/v1.0.0
