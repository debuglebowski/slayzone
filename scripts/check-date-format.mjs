#!/usr/bin/env node
// Every user-facing date and time formats in the user's region, through
// `@slayzone/date-format` (formatDate / formatTime / formatDateTime / formatRelative …).
// Electron's renderer reports en-US whatever the macOS region says, so anything that
// formats in the runtime's default locale shows "Dec 10, 2:00 PM" to someone whose
// clock reads 14:00. This guard refuses, outside that package:
//
//   - `.toLocaleDateString(` / `.toLocaleTimeString(` — any arguments;
//   - `.toLocaleString(` on a date (`new Date(…)`, a `date`/`…At`/`…time` name) or with
//     date options (`month`, `hour`, …) — numbers (`tokens.toLocaleString()`) pass;
//   - `Intl.DateTimeFormat` / `Intl.RelativeTimeFormat` with no locale, `undefined`,
//     `[]` or 'default' (`Intl.DateTimeFormat().resolvedOptions().timeZone` passes: it
//     asks the zone, it formats nothing). An explicit locale ('en-US' to read a time
//     zone's parts, 'en' for English words) is a decision and passes;
//   - date-fns' formatting functions (`format`, `formatDistance*`, `formatRelative`,
//     `intlFormat*`, `lightFormat`): English patterns. A data value such as a due date's
//     `yyyy-MM-dd` is `toLocalIsoDate` from the same package.
//
// A file that must do it anyway goes in ALLOWLIST with why; an allowlist entry that no
// longer matches fails too, so the list cannot rot. Tests and e2e specs are not scanned.
//
// Usage: node scripts/check-date-format.mjs [repo root]  (`pnpm lint:date-format`)
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url)))

/** Repo-relative file → why it may format dates on its own. */
const ALLOWLIST = {}

/** The formatter package: the one place `Intl` date formats are built. */
const OWNER = 'packages/shared/date-format/'

const SKIP_DIRS = new Set(['node_modules', 'dist', 'out', 'build', 'e2e', '.turbo', '.git'])
const isScanned = (name) =>
  /\.(ts|tsx|mts|cts|js|jsx|mjs)$/.test(name) &&
  !/\.(test|spec)\.[cm]?[jt]sx?$/.test(name) &&
  !/\.d\.ts$/.test(name)

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue
    const path = join(dir, name)
    const st = statSync(path)
    if (st.isDirectory()) yield* walk(path)
    else if (isScanned(name)) yield path
  }
}

/** The argument text of the call whose `(` is at `open` (balanced parens). */
function argsAt(source, open) {
  let depth = 1
  let i = open + 1
  for (; i < source.length && depth > 0; i++) {
    if (source[i] === '(') depth++
    else if (source[i] === ')') depth--
  }
  return source.slice(open + 1, i - 1)
}

const DATE_OPTION =
  /\b(?:year|month|day|weekday|hour|minute|second|era|timeZoneName|dateStyle|timeStyle|hour12|hourCycle)\s*:/
/** A receiver that is a date: `new Date(…)` or a date-ish name right before the dot. */
const DATE_RECEIVER =
  /(?:new\s+Date\s*\((?:[^()]|\([^()]*\))*\)\s*\)?|\b(?:date|d|at|ts|time|timestamp|\w*(?:Date|At|Time|Ts|Timestamp)))\s*$/
const NO_LOCALE = /^\s*(?:$|undefined\b|\[\s*\]|['"]default['"])/
const DATE_FNS_FORMATTERS = new Set([
  'format',
  'formatDistance',
  'formatDistanceStrict',
  'formatDistanceToNow',
  'formatDistanceToNowStrict',
  'formatRelative',
  'intlFormat',
  'intlFormatDistance',
  'lightFormat'
])

/** Line numbers (1-based) of runtime-default or English-pattern date formatting. */
export function findHits(source) {
  const lines = new Set()
  const lineOf = (at) => source.slice(0, at).split('\n').length

  for (const m of source.matchAll(/\.toLocale(Date|Time)?String\s*\(/g)) {
    const open = m.index + m[0].length - 1
    if (m[1]) {
      lines.add(lineOf(m.index))
      continue
    }
    const receiver = source.slice(Math.max(0, m.index - 200), m.index)
    if (DATE_RECEIVER.test(receiver) || DATE_OPTION.test(argsAt(source, open))) {
      lines.add(lineOf(m.index))
    }
  }

  for (const m of source.matchAll(/\bIntl\.(DateTimeFormat|RelativeTimeFormat)\s*\(/g)) {
    const open = m.index + m[0].length - 1
    const args = argsAt(source, open)
    if (!NO_LOCALE.test(args)) continue
    const after = source.slice(open + args.length + 2, open + args.length + 60)
    if (
      m[1] === 'DateTimeFormat' &&
      !args.trim() &&
      /^\s*\.resolvedOptions\(\)\s*\.timeZone\b/.test(after)
    ) {
      continue
    }
    lines.add(lineOf(m.index))
  }

  for (const m of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]date-fns(?:\/[\w-]+)?['"]/g)) {
    const names = m[1].split(',').map((s) =>
      s
        .trim()
        .split(/\s+as\s+/)[0]
        .replace(/^type\s+/, '')
    )
    if (names.some((n) => DATE_FNS_FORMATTERS.has(n)))
      lines.add(lineOf(m.index + m[0].indexOf('{')))
  }
  for (const m of source.matchAll(
    /from\s*['"]date-fns\/(format\w*|intlFormat\w*|lightFormat)['"]/g
  )) {
    lines.add(lineOf(m.index))
  }
  return [...lines].sort((a, b) => a - b)
}

const hits = new Map()
for (const pkgRoot of ['packages']) {
  let dir
  try {
    dir = join(ROOT, pkgRoot)
    statSync(dir)
  } catch {
    continue
  }
  for (const file of walk(dir)) {
    const rel = relative(ROOT, file).replaceAll('\\', '/')
    if (rel.startsWith(OWNER)) continue
    const lines = findHits(readFileSync(file, 'utf8'))
    if (lines.length) hits.set(rel, lines)
  }
}

let fail = false
for (const [file, lines] of [...hits].sort()) {
  if (Object.hasOwn(ALLOWLIST, file)) continue
  fail = true
  console.error(
    `${file}:${lines.join(',')}: a date formatted in the runtime's default locale or a date-fns English pattern. Use formatDate / formatTime / formatDateTime / formatRelative / toLocalIsoDate from '@slayzone/date-format'.`
  )
}
for (const file of Object.keys(ALLOWLIST)) {
  if (hits.has(file)) continue
  fail = true
  console.error(
    `${file}: allowlisted but formats no date on its own any more — remove it from ALLOWLIST.`
  )
}
if (fail) process.exit(1)
console.log('date formatting: all through @slayzone/date-format')
