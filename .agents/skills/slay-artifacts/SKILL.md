---
name: slay-artifacts
description: "Manage task and view artifacts (files, folders) via the slay CLI"
---

Artifacts are files attached to tasks, owned by the app (some are kept on the computer that ran the chat). Change them ONLY through `slay`: never write their files or SlayZone's databases directly. They can be text files, images, or any binary content. Use artifacts to attach specifications, screenshots, logs, or any reference material to a task.

The `--task` flag defaults to `$SLAYZONE_TASK_ID` for `create`, `upload`, and `mkdir`. Note: `list` requires an explicit task ID argument.

## Files

- `slay tasks artifacts list <taskId> [--json] [--tree]` — list all artifacts for a task.
  - `--tree` shows an indented folder structure

- `slay tasks artifacts read <artifactId>` — output artifact content to stdout.
  - Binary artifacts (images, etc.) are written as raw buffers
  - Text artifacts as UTF-8

- `slay tasks artifacts search <query> [--task <id>] [--all-tasks] [--folder <id>] [--titles-only] [--content-only] [--regex] [--case-sensitive] [--limit <n>] [--max-matches <n>] [--json]` — search artifact titles and file contents.
  - Default: substring match, case-insensitive, scans both titles and contents
  - Requires `--task` (or `$SLAYZONE_TASK_ID`) unless `--all-tasks` is set
  - `--regex` treats query as a JS RegExp; invalid regex exits 1
  - Binary artifacts (images, PDFs, ZIPs) skip content scan automatically
  - Files >5MB skip content scan with a stderr warning
  - Default limit: 50 artifacts, 20 content matches per artifact
  - Human output groups matches by artifact with one line of context above/below; JSON returns `[{ artifactId, taskId, title, matches: [{ type, line?, snippet, contextBefore?, contextAfter? }] }]`

- `slay tasks artifacts create <title> [--task <id>] [--folder <id>] [--copy-from <path>] [--render-mode <mode>] [--open|--no-open] [--json]` — create a new artifact.
  - Content is read from stdin (must be piped — errors on TTY), or from a file via `--copy-from`
  - Opens it in the app's artifact panel; under a chat agent (the chat already shows it inline) only if the user's "Open new artifacts in panel" is on. `--open` / `--no-open` override
  - Render mode is inferred from the title's file extension if not specified (defaults to plain text if no extension)
  - Reference created artifacts in task descriptions via `[title](artifact:<artifact-id>)`

- `slay tasks artifacts upload <sourcePath> [--task <id>] [--title <name>] [--open|--no-open] [--json]` — upload a file from disk as an artifact.
  - Title defaults to the filename
  - Opens like `create`

- `slay tasks artifacts open <artifactId>` — show an existing artifact in its task's artifacts panel (the panel the task already has; never a new one).
  - Only when the user asks to see it. A saved edit already shows in the panel; don't reopen after each update

- `slay tasks artifacts update <artifactId> [--title <name>] [--render-mode <mode>] [--json]` — update artifact metadata.
  - If the title changes and the file extension differs, the file is renamed on disk

- `slay tasks artifacts write <artifactId> [--mutate-version [ref]]` — replace the artifact's content entirely from stdin (pipe required).
  - Default: creates a new version
  - `--mutate-version` (bare): autosave to current version (auto-branches if locked)
  - `--mutate-version <ref>`: bypass lock and mutate the target version in place

- `slay tasks artifacts append <artifactId> [--mutate-version [ref]]` — append to the artifact's content from stdin (pipe required).
  - Versioning behavior same as `write`

- `slay tasks artifacts delete <artifactId>` — delete an artifact and its file.

- `slay tasks artifacts path <artifactId>` — print the artifact's absolute file path on disk.

## HTML prototype controls

An HTML artifact can put controls beside its preview: buttons, sliders or toggles that drive the page while it renders inside a device frame. Wrap them in `<slay-artifact-controls>`; everything else in the document is the screen.

```html
<slay-artifact-controls position="bottom">
  <button data-action="next">Next</button>
  <button data-action="tab" data-value="2">Tab 2</button>
  <label>Qty <input type="range" name="qty" min="1" max="9" value="3"></label>
  <label><input type="checkbox" name="error"> Error state</label>
</slay-artifact-controls>
<script>
  addEventListener('slay:action', (e) => {
    const { action, value } = e.detail // e.g. { action: 'qty', value: 4 }
  })
</script>
```

- `position`: `top`, `bottom` (default), `left` or `right`. Use several elements for several docks; elements with the same position share one dock. They may sit anywhere in the markup.
- Actions: a click on `[data-action]` sends `{ action, value: data-value }`; input on a named field sends `{ action: name, value }` (checkbox → boolean, number/range → number, else string). For custom widgets, dispatch it yourself from inside the controls: `el.dispatchEvent(new CustomEvent('slay:action', { bubbles: true, detail: { action, value } }))`.
- Action names: letters, digits, `-`, `_` (max 64). Values: string, number, boolean or null.
- The screen receives every action as a `slay:action` event on `window`, in every device shown at once.
- The page runs once per screen and once per dock, and the dock copy keeps the screen elements (hidden), so scripts must not assume they run once.
- Plain `<button>`, `<input>` and `<select>` get the app's look; your own CSS for them wins. The dock sizes itself to the controls.
- Outside SlayZone the controls simply render in the page.

## Folders

Artifacts can be organized into folders. Folder operations support cycle detection — you can't move a folder into its own child.

- `slay tasks artifacts mkdir <name> [--task <id>] [--parent <id>] [--json]` — create a folder, optionally nested under a parent.
- `slay tasks artifacts rmdir <folderId> [--json]` — delete a folder.
  - Contained artifacts are moved to root, not deleted
- `slay tasks artifacts mvdir <folderId> --parent <id|"root"> [--json]` — move a folder to a new parent.
  - Use `"root"` to move to top level
- `slay tasks artifacts mv <artifactId> --folder <id|"root"> [--json]` — move an artifact into a folder.
  - Use `"root"` for top level

## Moving to another task

- `slay tasks artifacts move-to-task <destTaskId> [entryIds...] [--all] [--from <taskId>] [--into <folderId>] [--json]` — move artifacts and folders (with everything in them) to another task.
  - Keeps ids, version history and `artifact:<id>` links; files kept on a computer (chat uploads) move there too
  - Entry ids are artifact or folder ids; `--all` moves every top-level entry of `--from` (default: your task)
  - Safe to retry: a retry completes a partly applied move

## Linking between tasks

A link shows another task's artifact or folder in a task: the SAME entry, live (edits, versions and new files in a linked folder show in both), still owned by its own task. Not a copy, and it grants nobody access. Any two tasks can link; parent and subtask are the usual case (a subtask showing its parent's spec, a parent collecting its subtasks' results).

- `slay tasks artifacts link <entryIds...> [--task <id>] [--json]` — show these artifacts/folders (ids or prefixes, of other tasks) in the task (default: your task).
  - Read and write a linked artifact by its id as usual (`read`, `write`, `versions …`): it is the owning task's artifact
- `slay tasks artifacts unlink <entryIds...> [--task <id>] [--json]` — stop showing them (the entries stay in their own task).
- `list <taskId>` prints a Linked section after the task's own; `--json` carries it as `linked: { links, artifacts, folders }`

## Versions

Every artifact has immutable, content-addressed version history. Writes via `write`/`append`/`create` or the app UI create new versions automatically. Versions can be referenced by: integer (`5`), hash prefix (`a1b2`), name (`milestone-1`), relative (`-1`, `-2`), or `HEAD~N`.

- `slay tasks artifacts versions list <artifactId> [--limit <n>] [--offset <n>] [--json]` — list version history, newest first.
  - Default limit: 50

- `slay tasks artifacts versions read <artifactId> <version>` — print content of a specific version to stdout.

- `slay tasks artifacts versions diff <artifactId> <a> [b] [--no-color] [--json]` — diff two versions.
  - `b` defaults to latest
  - Colorized output in TTY

- `slay tasks artifacts versions current <artifactId> [--json]` — print the current (HEAD) version.

- `slay tasks artifacts versions set-current <artifactId> <version> [--json]` — set the current (HEAD) version.
  - Flushes bytes to disk
  - Next UI save branches if the target is locked

- `slay tasks artifacts versions create <artifactId> [--name <name>] [--json]` — create a version from the working copy (no-op if content unchanged).

- `slay tasks artifacts versions rename <artifactId> <version> [newName] [--clear] [--json]` — set, change, or clear a version's name.
  - Use `--clear` or omit `newName` to clear
  - Named versions are protected from `prune`

- `slay tasks artifacts versions prune <artifactId> [--keep-last <n>] [--no-keep-named] [--no-keep-current] [--dry-run] [--json]` — remove old versions.
  - Named and current versions protected by default

## Download / Export

Download artifacts in various formats. Default type is `raw` (original file).

- `slay tasks artifacts download <artifactId> [--type raw|pdf|png|html] [--output <path>] [--browser <path>] [--install-browser] [--json]` — download a single artifact.
- `slay tasks artifacts download --type zip [--task <id>] [--output <path>] [--json]` — download all task artifacts as a ZIP archive (no artifactId needed).

**Available types by render mode:**
| Type | Available for |
|------|--------------|
| raw  | all files |
| pdf  | markdown, code, html, svg, mermaid |
| png  | svg, mermaid |
| html | markdown, code, mermaid |
| zip  | all (task-level) |

`pdf`, `png` and `html` are rendered on the machine running `slay` (from the hub's copy of the artifact). `html` needs nothing else. `pdf` and `png` use a local headless browser: `--browser <path>`, else an installed Chrome, Chromium, Edge or Brave, else Chromium from an earlier `--install-browser`. With none found the command exits 1; rerun with `--install-browser` (downloads headless Chromium, ~100 MB, once, into the user cache) or use `--type html`. `--output` defaults to the current directory with an auto-generated filename.

## Screenshots (HTML artifacts)

- `slay tasks artifacts screenshot <artifactId> [--device <id>] [--screen <index|name>] [--landscape] [--width <px>] [--height <px>] [--scale <n>] [--full-page] [--theme light|dark] [--wait <ms>] [--output <path>] [--browser <path>] [--install-browser] [--json]` — a PNG of an HTML artifact as the preview shows it on a device. Prints the file path.
  - `--device`: a preview device id (default `laptop`, 1440×900): `desktop-1080p`, `desktop-1440p`, `compact-laptop`, `laptop`, `ipad-mini`, `ipad-pro`, `iphone-se`, `iphone-15-pro`, `iphone-15-pro-max`, `pixel-7`, `iphone-duo`, `galaxy-z-fold-5`, `surface-duo`. Brings the device's size, pixel ratio, user agent and touch. `--screen` picks a foldable's screen
  - `--width` / `--height` (CSS px) and `--scale` (pixel ratio) override the device's
  - `--full-page`: the whole page, not just the viewport (the viewport keeps its size, so `100vh` is not stretched)
  - `--theme`: force `prefers-color-scheme`; without it the machine's appearance applies
  - `--wait <ms>`: extra settle time for animations or late rendering
  - `<slay-artifact-controls>` are hidden, as on the preview's screen
  - Rendered on the machine running `slay` by the same local headless browser as `download --type pdf|png` (`--browser` / `--install-browser` as there). The page is not served from the artifact's folder: a relative URL in it does not load
  - Read the PNG back (e.g. your image-reading tool) to check a design

## Piping examples

```bash
echo "Meeting notes from standup" | slay tasks artifacts create "standup-notes.md"
cat report.csv | slay tasks artifacts write <artifactId>
curl -s https://example.com/data.json | slay tasks artifacts append <artifactId>
```

## View artifacts

Views (the user's workspaces in the sidebar: Tasks board, Activity …) own artifacts too, shown in a view's Artifacts and Artifact panels. Use them for what belongs to no one task: an orchestrator's daily brief, a status page, a release checklist. A view is the user's own; name it by its id or its name (any case), or a unique prefix of either.

- `slay views list [--json]` — the user's views: id, name, how many artifacts each has.
- `slay views artifacts list <view> [--json] [--tree]` — a view's artifacts and folders.
- `slay views artifacts create <title> --view <view> [--folder <id>] [--copy-from <path>] [--render-mode <mode>] [--json]` — create one (content from stdin or `--copy-from`).
- `slay views artifacts upload <sourcePath> --view <view> [--title <name>] [--json]`
- `slay views artifacts mkdir <name> --view <view> [--parent <id>] [--json]`
- `slay views artifacts search <query> --view <view> [...]` — same options as for a task, scoped to the view.
- `slay views artifacts download --type zip --view <view>` — the view's artifacts as a ZIP.
- Every artifact-id command works on a view's artifacts exactly as on a task's: `read`, `write`, `append`, `update`, `delete`, `path`, `mv`, `rmdir`, `mvdir`, `download`, `screenshot`, `versions …` (as `slay views artifacts <cmd>` or `slay tasks artifacts <cmd>`).
- `--task` / `$SLAYZONE_TASK_ID` never apply to a view: name it with `--view`. `--all-tasks` searches tasks only. `move-to-task`, `link` and `unlink` are for tasks.
- Deleting a view in the app deletes its artifacts for good.

```bash
# An orchestrator keeps a daily brief in the user's "Command center" view
id=$(slay views artifacts list "Command center" --json | jq -r '.artifacts[] | select(.title=="daily-brief.md") | .id')
if [ -z "$id" ]; then
  slay views artifacts create daily-brief.md --view "Command center" < brief.md
else
  slay views artifacts write "$id" < brief.md   # a new version each day
fi
```
