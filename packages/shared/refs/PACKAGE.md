# @slayzone/refs

References to things inside SlayZone (a task, an artifact, a PR…) written in text, and how text surfaces show them. Surfaces only find references; the app decides what they show and where a click goes.

## Grammar (`.`, dependency-free — also the phone app)

| Form | Example | Kinds |
| --- | --- | --- |
| prefixed | `task:1a2b3c4d`, `panel:git`, `pr:12`, `commit:4f5e6d7` | task, artifact, project, process, tag, view, automation, panel, pr, commit |
| scheme | `slayzone://task/1a2b3c4d` (a link's href) | all |
| uuid | a bare UUID | task |
| url | `https://github.com/o/r/pull/12`, `…/commit/<sha>` | pr, commit |

- `findRefs(text)` → `RefMatch[]` (kind, ref, repo?, start, end, form). Hex ids need ≥ 6 digits.
- `splitRefs(text)` → text/ref segments, never inside code.
- `remarkRefs()` → remark plugin: prose refs become links carrying `data-ref-*` (skips code, links, raw `<a>/<code>`).
- `refOfHref`, `refHref`, `refText`, `resolveIdRef(ref, ids)` (exact id, else the one id a prefix picks out).

## Client (`./client`)

- `RefRendererContext` — the app's renderer: one chip per kind (domain chips composed in the app's `AppRefs`). `Ref` renders through it; unknown → the text as written.
- `RefOpenerContext` — the app's navigation for a reference (`opts`: `background`, `taskId` that owns it, `hubId`).
- `RefScopeContext` — where references are shown from (`taskId`, `hubId`, `repoPath`): a bare `pr:12` is the task's repo, `panel:git` its panel.
- `RefSuggestContext` — the composer's `@` suggestions.
- `RefChip`, `RefDot` — the shared chip look (hover card optional).
- `RefText` (plain text), `RefAnchor` (react-markdown `a`) — text surfaces.

`@slayzone/markdown`'s `Markdown` applies `remarkRefs` + `RefAnchor` by default (`refs={false}` opts out).
