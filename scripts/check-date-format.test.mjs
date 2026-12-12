/**
 * Tests for scripts/check-date-format.mjs (`pnpm lint:date-format`): user-facing dates
 * go through `@slayzone/date-format`; formatting in the runtime's default locale
 * (Electron says en-US whatever the region) or with date-fns' English patterns fails.
 *
 * Run with: vitest, packages/shared/test-utils/vitest.harness.config.ts (see run-all.sh).
 */
import { test, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'check-date-format.mjs')

/** Runs the guard over a fixture repo of `files` (repo-relative path → content). */
function check(files) {
  const root = mkdtempSync(join(tmpdir(), 'date-format-'))
  try {
    for (const [rel, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, rel)), { recursive: true })
      writeFileSync(join(root, rel), content)
    }
    const r = spawnSync(process.execPath, [GUARD, root], { encoding: 'utf8' })
    return { code: r.status, out: r.stdout + r.stderr }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const FILE = 'packages/domains/x/src/client/A.tsx'

test('the shared formatters, numbers and explicit-locale parsing pass', () => {
  const r = check({
    [FILE]: `import { formatDateTime, formatTime } from '@slayzone/date-format'
import { addDays, isToday, parseISO } from 'date-fns'
const a = formatDateTime(new Date(at))
const b = tokens.toLocaleString()
const b2 = counts.toLocaleString() + candidate.toLocaleString() + format.toLocaleString()
const c = contextTokens.toLocaleString('en-US')
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
const pt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric' })
const words = new Intl.RelativeTimeFormat('en', { numeric: 'always' })
const order = new Intl.DateTimeFormat(locale, { day: 'numeric' })\n`
  })
  expect(r.out).toContain('date formatting: all through @slayzone/date-format')
  expect(r.code).toBe(0)
})

test.each([
  ['toLocaleDateString', 'const a = new Date(x).toLocaleDateString()'],
  [
    'toLocaleDateString with undefined',
    "const a = d.toLocaleDateString(undefined, { month: 'short' })"
  ],
  ['toLocaleTimeString', "const a = new Date(ts).toLocaleTimeString([], { hour: '2-digit' })"],
  ['toLocaleString on a new Date', 'const a = new Date(row.lastSeenAt).toLocaleString()'],
  ['toLocaleString on a date variable', 'const full = date.toLocaleString()'],
  ['toLocaleString with date options', "const m = x.toLocaleString('default', { month: 'short' })"],
  [
    'Intl.DateTimeFormat, no locale',
    "const f = new Intl.DateTimeFormat(undefined, { hour: 'numeric' })"
  ],
  ['Intl.DateTimeFormat, []', "const f = new Intl.DateTimeFormat([], { hour: 'numeric' })"],
  ['Intl.DateTimeFormat()', 'const f = new Intl.DateTimeFormat().format(d)'],
  ['Intl.RelativeTimeFormat, no locale', 'const f = new Intl.RelativeTimeFormat(undefined)'],
  ['date-fns format', "import { format, isToday } from 'date-fns'"],
  ['date-fns formatDistanceToNowStrict', "import { formatDistanceToNowStrict } from 'date-fns'"],
  ['date-fns format, multi-line', "import {\n  addDays,\n  format\n} from 'date-fns'"],
  ['date-fns subpath', "import { format } from 'date-fns/format'"]
])('%s fails, named by file and line', (_name, line) => {
  const r = check({ [FILE]: `const x = 1\n${line}\n` })
  expect(r.code).toBe(1)
  expect(r.out).toContain(`${FILE}:2`)
})

test('the formatter package itself, tests and e2e are not scanned', () => {
  const bad = 'const a = new Date(x).toLocaleDateString()\n'
  const r = check({
    'packages/shared/date-format/src/format.ts': bad,
    'packages/domains/x/src/a.test.ts': bad,
    'packages/apps/app/e2e/a.spec.ts': bad
  })
  expect(r.code).toBe(0)
})
