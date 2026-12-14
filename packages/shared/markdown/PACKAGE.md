# @slayzone/markdown

Shared markdown helpers consumed by `file-editor`, `worktrees`, `task`, and `task-terminals` domains.

## Exports

- `MermaidBlock` — pure-React component that lazy-loads mermaid, caches rendered SVGs (FIFO 50, theme-keyed). With `fill` prop, delegates to `MediaView`.
- `MediaView` — viewer for raster images and SVG strings, dispatched by `source.kind`. SVG renders inline (browser rasterizes vector natively; sidesteps Chromium's `<foreignObject>` block on `<img>`-loaded SVG that breaks mermaid). Raster goes through a canvas `drawImage` + `setTransform` pipeline. Pan/zoom via pointer/wheel/pinch. Fit + Full buttons.
- `mermaidCodeOverride` — drop-in `code` component override for `react-markdown`. Renders mermaid for `language-mermaid` fences and auto-detects bare fences whose body matches mermaid keywords.
- `MERMAID_KEYWORDS` — exported regex used by `mermaidCodeOverride` for auto-detection.
- `GhMarkdown` — `Markdown` wrapped in GitHub-style `prose` typography (PR bodies, review comments, chat text/plans). Its classes are scanned by `@slayzone/theme-css` file-by-file; the rest of this package is not scanned.
- `Markdown` / `GhMarkdown` extensions (`MarkdownExtensions`): `remarkPlugins` (after GFM), `rehypePlugins` (after raw HTML is parsed) and `components` (over the built-in `code`/`a`). Pass stable, module-level values. Chat uses all three for its link chips (`task-terminals` `chat/links/`).
- `Markdown` link hrefs go through `markdownUrlTransform` (`markdown-url.ts`): react-markdown's safe set plus the app schemes `artifact:`, `slayzone:`, `file:` (its default blanked them to `href=""`, a reload of the app). The host opens them — e.g. chat's `chat-link.ts`.

## Usage

```tsx
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { mermaidCodeOverride } from '@slayzone/markdown/client'

<ReactMarkdown
  remarkPlugins={[remarkGfm]}
  components={{ code: mermaidCodeOverride }}
>
  {markdown}
</ReactMarkdown>
```

`MermaidBlock` reads the active theme from the `dark` class on `<html>` (no provider needed; works in detached React roots like ProseMirror NodeViews) and re-renders via `MutationObserver` when it flips. Cached SVGs are theme-keyed, so theme changes pull a fresh render.
