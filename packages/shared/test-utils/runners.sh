#!/bin/bash
# Suite runners for run-all.sh (`pnpm test:unit`, also the CI unit-tests job). Source
# it; don't execute it.
#
# Two phases. The run_* helpers called from run-all.sh only REGISTER a suite (and its
# files, into RAN, for require_registered). run_suites at the bottom then runs them all
# in two concurrent lanes (LANES; SLZ_UNIT_LANES picks some). The node harness run is
# bounded by its few longest files (real hubs booting); the app-config run and the
# package runs, back to back, fit beside it. More lanes only fight over the same cores:
# measured on a 10-core Mac, three lanes stretched the app-config run from 68s alone to
# 264s. CI runs each lane as its own job instead, on its own runner.
# Every lane's output is captured and printed grouped, one lane after the other, so
# CI logs stay readable.
#
# Every suite counts into PASS/FAIL and names what failed in FAILED (down to the file,
# for the vitest runs), so the caller decides the exit status (see print_summary). All
# are strict: a non-zero test exit counts as FAIL, and so does a vitest report that does
# not hold exactly one result per registered file.
#
# Bash 3.2 compatible (macOS /bin/bash): no associative arrays, no `wait -n`.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT_DIR" || exit 1
TEST_UTILS="packages/shared/test-utils"

# No suite inherits the caller's SlayZone wiring, home or hub port block
# (caller-env.ts): run from a task terminal, its live hub/relay/task vars reached the
# user's real hub through the CLI suites, and a CLI fallback test (no hub address)
# reads the hub target under $HOME and probes the desktop app's fixed port. Before any
# lane starts: strip every SLAYZONE_* (bar the documented opt-in knobs), move HOME to a
# throwaway dir and the hub port block off the shipped one, so every suite and
# everything it spawns starts clean. The values come from isolateFromCaller itself,
# the one rule every runner config also applies. Fail closed: no values, no run.
if ! CALLER_ISOLATION=$(node --no-warnings -e '
  import("./packages/shared/test-utils/caller-env.ts").then((m) => {
    const r = m.isolateFromCaller(process.env, { cleanupOnExit: false })
    for (const key of [...r.removed, ...r.unset]) console.log(`-${key}`)
    for (const [key, value] of Object.entries(r.set)) console.log(`+${key}=${value}`)
  })') || [ -z "$CALLER_ISOLATION" ]; then
  echo "runners.sh: cannot isolate the run from the caller env (caller-env.ts)" >&2
  exit 2
fi
while IFS= read -r _line; do
  case "$_line" in
    -*) unset "${_line#-}" ;;
    +*) _line="${_line#+}"; export "${_line%%=*}=${_line#*=}" ;;
  esac
done <<<"$CALLER_ISOLATION"
unset CALLER_ISOLATION _line
SLZ_TEST_HOME="$HOME"
trap '[ -n "$SLZ_TEST_HOME" ] && rm -rf "$SLZ_TEST_HOME"' EXIT

PASS=0
FAIL=0
FAILED=()
RAN=()
SKIPPED=()
# Files skipped as part of a whole package (skip_package_tests): registered, but not
# listed one by one in the summary.
SKIPPED_FILES=()
# Package dirs whose test file listing failed (run_suites); require_registered skips them.
LIST_FAILED_DIRS=()

# SLZ_UNIT_DRY=1: register every suite but run none, so require_registered can check in
# seconds that every test file is registered (`pnpm test:unit:registered`, a lint step).
dry_run() { [ "${SLZ_UNIT_DRY:-}" = 1 ]; }

# ---------------------------------------------------------------------------------------
# Registration (called from run-all.sh, in its order)
# ---------------------------------------------------------------------------------------

# Node-environment suites, run together in ONE vitest invocation under
# vitest.harness.config.ts — parallel forks, one fresh module graph per file.
# run_harness: Electron's node (ELECTRON_RUN_AS_NODE=1), so better-sqlite3's native ABI
#   matches. The default for node suites.
# run_harness_node: PLAIN node, same config, its own (small) invocation. Only for a file
#   that must not run inside the Electron binary — say why next to the registration.
# run_harness_solo: Electron's node, same config, but ALONE: after both lanes are done,
#   one file at a time. Only for a suite whose real multi-process windows (a hub and
#   computers booting, upgrading, reconnecting within seconds) a saturated machine
#   misses: next to ~20 other suites it measured the CPU, not the code. Say why next to
#   the registration. Part of the harness lane (skipped when only the app lane runs).
# Usage: run_harness <file> / run_harness_node <file> / run_harness_solo <file>
HARNESS_FILES=()
HARNESS_NODE_FILES=()
HARNESS_SOLO_FILES=()
run_harness() {
  RAN+=("$1")
  HARNESS_FILES+=("$1")
}
run_harness_node() {
  RAN+=("$1")
  HARNESS_NODE_FILES+=("$1")
}
run_harness_solo() {
  RAN+=("$1")
  HARNESS_SOLO_FILES+=("$1")
}

# Suites under the app's vitest config (jsdom + react plugin with the renderer build's
# React Compiler setup + '@' alias). Every group registered here runs in ONE vitest
# invocation; the label names the group a failing file belongs to. Explicit paths
# override vitest's default include glob, so only these run (no sweep of the harness
# *.test.ts). Usage: run_vitest_files <label> <file>...
APP_VITEST_FILES=()
APP_VITEST_LABELS=()
run_vitest_files() {
  local label="$1" file
  shift
  for file in "$@"; do
    RAN+=("$file")
    APP_VITEST_FILES+=("$file")
    APP_VITEST_LABELS+=("$label")
  done
}

# A package's own `test` script (own vitest config / runner). Registers exactly the
# files its vitest run collects (package_test_files, resolved in parallel by
# run_suites), so a new test file there needs no edit here.
# Usage: run_package_tests <dir> <workspace-name>
PACKAGE_DIRS=()
PACKAGE_NAMES=()
run_package_tests() {
  PACKAGE_DIRS+=("$1")
  PACKAGE_NAMES+=("$2")
}

# A package whose `test` script runs jest (React Native components under jest-expo: the
# mobile app). Same contract as run_package_tests: its run is one suite, and exactly the
# files its jest run collects are registered (jest_package_test_files).
# Usage: run_jest_package_tests <dir> <workspace-name>
JEST_PACKAGE_DIRS=()
JEST_PACKAGE_NAMES=()
run_jest_package_tests() {
  JEST_PACKAGE_DIRS+=("$1")
  JEST_PACKAGE_NAMES+=("$2")
}

# Live third-party API suites (run-all.sh gates them on their token): real modules,
# none of the harness mocks. Usage: run_test_no_loader <file>
INTEGRATION_FILES=()
run_test_no_loader() {
  RAN+=("$1")
  INTEGRATION_FILES+=("$1")
}

# Visible exclusion. Usage: skip_suite <path> <reason>. Counts as skipped, not passed,
# and satisfies require_registered.
skip_suite() {
  echo ""
  echo "=== $1 (SKIPPED: $2) ==="
  SKIPPED+=("$1")
}

# skip_suite for a whole package's own test run; its collected files count as skipped.
# Usage: skip_package_tests <dir> <workspace-name> <reason>
skip_package_tests() {
  local file
  skip_suite "$1 (own vitest config)" "$3"
  while IFS= read -r file; do SKIPPED_FILES+=("$file"); done < <(package_test_files "$2")
}

# The exact test files a package's own vitest run collects, repo-relative. Read from
# vitest itself rather than assumed from the directory: a package config may exclude
# files (shared/platform excludes its Electron-node suites), and those must still be
# registered file-by-file. A listing that fails is an error (non-zero exit, the lister's
# output on stderr), never an empty list: swallowed, it read as "every file of this
# package is UNREGISTERED", pointing at registration when the package's vitest could not
# even load.
# Listing never touches vitest's fs module cache (--fsModuleCache=false): listers run in
# parallel with each other and with the lanes, and a cache whose _metadata.json holds an
# old lockfile hash is cleared (rm -r) and recreated by EVERY process that opens it, with
# no lock — two at once fail with ENOTEMPTY. Discovery transforms only the configs, so it
# loses nothing by skipping the cache. Usage: package_test_files <workspace-name>
package_test_files() {
  list_test_files "$1" file vitest list --filesOnly --json --fsModuleCache=false
}

# The same for a jest package: the files `jest --listTests` collects (absolute paths),
# repo-relative. Usage: jest_package_test_files <workspace-name>
jest_package_test_files() {
  list_test_files "$1" "" jest --listTests --json
}

# Runs a lister in a package; prints the files of its JSON array output, repo-relative,
# one per line. <key>: the entry field holding the path ("" = the entry is the path).
# Usage: list_test_files <workspace-name> <key> <command...>
list_test_files() {
  local name="$1" key="$2" out err status=0
  shift 2
  err=$(mktemp "${TMPDIR:-/tmp}/slz-list.XXXXXX")
  # --reporter=silent: stdout is parsed as JSON, so it must hold only the lister's
  # output. pnpm's own warnings go to stdout (pnpm 12.23 prints "Unsupported engine"
  # there when node is older than engines.node); its errors still reach stderr.
  out=$(pnpm --reporter=silent --filter "$name" exec "$@" 2>"$err") || status=$?
  if [ "$status" = 0 ]; then
    printf '%s' "$out" | node -e 'let s = ""
      process.stdin.on("data", (d) => (s += d)).on("end", () => {
        const [root, key] = process.argv.slice(1)
        for (const e of JSON.parse(s)) console.log(require("path").relative(root, key ? e[key] : e))
      })' "$ROOT_DIR" "$key" 2>>"$err" || status=$?
  fi
  if [ "$status" != 0 ]; then
    echo "listing the test files of $name failed (exit $status: $*):" >&2
    tail -n 40 "$err" >&2
  fi
  rm -f "$err"
  return "$status"
}

# ---------------------------------------------------------------------------------------
# Execution (inside a lane: a background subshell whose stdout is that lane's log).
# A suite's verdict goes to the lane's results file as "PASS|FAIL<TAB><label>" lines;
# the parent shell turns them into PASS/FAIL/FAILED once the lane is done.
# ---------------------------------------------------------------------------------------

record() { printf '%s\t%s\n' "$1" "$2" >>"$LANE_RESULTS"; }

# One vitest invocation over an explicit file list, then check-vitest-report.mjs: the
# report must hold exactly one result per registered file, and each failing file is
# recorded by name (as "<label>: <file>"). The file list comes from <list>, one per
# line; <labels>, when not empty, holds a per-file group label on the same line number.
# Usage: vitest_suite <label> <list> <labels|""> <report.json> <command...>
vitest_suite() {
  local label="$1" list="$2" labels="$3" json="$4" ok=1 matched=1 failed file group
  shift 4
  echo ""
  echo "=== $label: $(wc -l <"$list" | tr -d ' ') files ==="
  # Files reach vitest as arguments; read into an array so paths stay single words.
  local files=()
  while IFS= read -r file; do files+=("$file"); done <"$list"
  "$@" --reporter=default --reporter=json --outputFile.json="$json" "${files[@]}" || ok=0
  if ! failed=$(node "$TEST_UTILS/check-vitest-report.mjs" "$json" "$list"); then
    echo "$label: the vitest report does not match the registered files (above)" >&2
    matched=0
  fi
  if [ "$ok" = 1 ] && [ "$matched" = 1 ]; then
    record PASS "$label"
    return 0
  fi
  [ "$matched" = 1 ] || record FAIL "$label: report does not match the registered files"
  if [ -z "$failed" ]; then
    # Non-zero exit with every file green: an unhandled error or a globalSetup failure.
    # The log above says which.
    [ "$ok" = 1 ] || record FAIL "$label"
    return 0
  fi
  while IFS= read -r file; do
    group="$label"
    if [ -n "$labels" ]; then
      group=$(awk -v f="$file" 'NR == FNR { if ($0 == f) n = FNR; next } FNR == n { print; exit }' "$list" "$labels")
    fi
    record FAIL "$group: $file"
  done <<<"$failed"
}

# Runs <command...> as one suite; its exit status is the verdict.
# Usage: command_suite <label> <command...>
command_suite() {
  local label="$1"
  shift
  echo ""
  echo "=== $label ==="
  if "$@"; then record PASS "$label"; else record FAIL "$label"; fi
}

# Writes the given lines to <file>, one per line (nothing for an empty list).
# Usage: write_list <file> <line>...
write_list() {
  local file="$1"
  shift
  : >"$file"
  [ "$#" -gt 0 ] && printf '%s\n' "$@" >"$file"
  return 0
}

# Usage: package_test <workspace-name> [<file relative to the package>...]
# Every package `test` script ends in `vitest run` or `jest`, so the worker cap
# (LANE_WORKER_ARGS, see lane_workers) is appended to that command; both take --maxWorkers=<n>.
package_test() {
  (set -o pipefail; pnpm --filter "$1" test ${LANE_WORKER_ARGS[@]+"${LANE_WORKER_ARGS[@]}"} "${@:2}" 2>&1 | grep -v 'npm warn\|ExperimentalWarning')
}

integration_test() {
  (set -o pipefail; ELECTRON_RUN_AS_NODE=1 npx electron --import tsx/esm "$1" 2>&1 | grep -v 'npm warn\|Migration\|ExperimentalWarning\|--trace-warnings\|--import')
}

# Lane: the node harness suites. The plain-node run follows the Electron one in this
# SAME lane on purpose: both runs' globalSetup rebuilds the hub/computer/cli bins into
# the same dist/, which must never happen while the other run's suites spawn them.
lane_harness() {
  if [ "${#HARNESS_FILES[@]}" -gt 0 ]; then
    vitest_suite "vitest (node harness suites, Electron's node)" "$WORK/harness.list" "" "$HARNESS_JSON" \
      env ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron ./node_modules/vitest/vitest.mjs run \
      --config "$TEST_UTILS/vitest.harness.config.ts" ${LANE_WORKER_ARGS[@]+"${LANE_WORKER_ARGS[@]}"}
  fi
  if [ "${#HARNESS_NODE_FILES[@]}" -gt 0 ]; then
    vitest_suite "vitest (node harness suites, plain node)" "$WORK/harness-node.list" "" "$WORK/harness-node.json" \
      env -u ELECTRON_RUN_AS_NODE node ./node_modules/vitest/vitest.mjs run \
      --config "$TEST_UTILS/vitest.harness.config.ts" ${LANE_WORKER_ARGS[@]+"${LANE_WORKER_ARGS[@]}"}
  fi
}

# Lane: every run_vitest_files group, in one invocation under the app's config; then
# every package's own test run and the live integration suites, in order.
lane_app_and_packages() {
  local i file
  if [ "${#APP_VITEST_FILES[@]}" -gt 0 ]; then
    vitest_suite "vitest (app config)" "$WORK/app.list" "$WORK/app.labels" "$WORK/app.json" \
      ./node_modules/.bin/vitest run --config packages/apps/app/vitest.config.ts --exclude '**/.claude/worktrees/**' \
      ${LANE_WORKER_ARGS[@]+"${LANE_WORKER_ARGS[@]}"}
  fi
  for i in "${!PACKAGE_NAMES[@]}"; do
    # With SLZ_UNIT_ONLY: only its listed files (space-separated, package-relative).
    # shellcheck disable=SC2086
    command_suite "${PACKAGE_DIRS[$i]} (own vitest config)" package_test "${PACKAGE_NAMES[$i]}" ${PACKAGE_ONLY[$i]:-}
  done
  for i in "${!JEST_PACKAGE_NAMES[@]}"; do
    command_suite "${JEST_PACKAGE_DIRS[$i]} (jest)" package_test "${JEST_PACKAGE_NAMES[$i]}"
  done
  for file in ${INTEGRATION_FILES[@]+"${INTEGRATION_FILES[@]}"}; do
    command_suite "$file (integration)" integration_test "$file"
  done
}

# TERMs <pid> and every descendant (children first found, then the parent).
kill_tree() {
  local child
  for child in $(pgrep -P "$1"); do kill_tree "$child"; done
  kill -TERM "$1" 2>/dev/null || true
}

LANES=(lane_harness lane_app_and_packages)

# SLZ_UNIT_LANES=<lane>[,<lane>] runs only those lanes, named without the `lane_`
# prefix (harness, app_and_packages): CI runs each lane as its own job, on its own
# runner. Every suite is still registered, so require_registered checks them all.
# Prints the selected lanes, one per line; an unknown name is an error.
selected_lanes() {
  local want
  if [ -z "${SLZ_UNIT_LANES:-}" ]; then
    printf '%s\n' "${LANES[@]}"
    return 0
  fi
  for want in ${SLZ_UNIT_LANES//,/ }; do
    if ! printf '%s\n' "${LANES[@]}" | grep -qxF -- "lane_$want"; then
      echo "SLZ_UNIT_LANES: unknown lane '$want' (lanes: ${LANES[*]#lane_})" >&2
      return 1
    fi
    echo "lane_$want"
  done
}

# SLZ_UNIT_WORKERS: how many test workers the run may keep busy at once, summed over
# every lane that runs concurrently (vitest forks / jest workers; a harness worker's
# hub and computer children come on top).
#   unset   half the cores (min 2): `pnpm test:unit`. The machine stays usable; at one
#           worker per core per lane, a 10-core Mac sat at load ~100-200 with its fans
#           maxed for the whole run.
#   <n>     n workers.
#   all     no cap: every run keeps its own config's count, one per core per lane
#           (`pnpm test:unit:fast`, CI — one lane per runner there).
# Split over the concurrent lanes by lane_weight, each lane at least 1. The cap reaches
# each run as --maxWorkers=<n> (LANE_WORKER_ARGS), never as VITEST_MAX_WORKERS: vitest
# applies that env var after --no-file-parallelism, so it would parallelise the solo
# suites, which must run one at a time.
# Prints one count per given lane, in order ("" = no cap).
# Usage: lane_workers <lane>...
lane_workers() {
  local budget="${SLZ_UNIT_WORKERS:-}" cores lane total=0 n
  if [ "$budget" = all ]; then
    for lane in "$@"; do echo ""; done
    return 0
  fi
  if [ -z "$budget" ]; then
    cores=$(node -p 'require("os").availableParallelism()')
    budget=$((cores / 2))
    [ "$budget" -ge 2 ] || budget=2
  elif ! [[ "$budget" =~ ^[1-9][0-9]*$ ]]; then
    echo "SLZ_UNIT_WORKERS: '$budget' is not a positive integer or 'all'" >&2
    return 1
  fi
  for lane in "$@"; do total=$((total + $(lane_weight "$lane"))); done
  for lane in "$@"; do
    # Rounded share of the budget.
    n=$(((2 * budget * $(lane_weight "$lane") + total) / (2 * total)))
    [ "$n" -ge 1 ] || n=1
    echo "$n"
  done
}

# A lane's share of the worker budget: its worker-seconds with few workers (measured on
# a 10-core Mac, 2 workers per lane: harness ~2100, app config + packages ~1400). Equal
# shares starved the harness: its workers mostly wait on the hubs, computers and git
# they spawn, so its wall time follows its worker count (1070 s at 2 vs 380 s at 10).
lane_weight() {
  case "$1" in
    lane_harness) echo 3 ;;
    *) echo 2 ;;
  esac
}

# SLZ_UNIT_ONLY=<file>: run only the test files listed in <file> (repo-relative, one per
# line), each in the lane and runner it is registered with above — the review
# regression suite (`pnpm test:review-regressions`, review-regressions.mjs) is one such
# list. A listed file nobody registered fails the run; registration is still checked
# for every file (require_registered). Usage: apply_only (from run_suites)
PACKAGE_ONLY=()
apply_only() {
  [ -n "${SLZ_UNIT_ONLY:-}" ] || return 0
  local file i dir kept_names=() kept_dirs=() kept_only=() rel files keep=() keep_labels=()
  local listed=()
  while IFS= read -r file; do [ -n "$file" ] && listed+=("$file"); done <"$SLZ_UNIT_ONLY"
  is_listed() { printf '%s\n' "${listed[@]}" | grep -qxF -- "$1"; }
  keep=()
  for file in ${HARNESS_FILES[@]+"${HARNESS_FILES[@]}"}; do is_listed "$file" && keep+=("$file"); done
  HARNESS_FILES=(${keep[@]+"${keep[@]}"})
  keep=()
  for file in ${HARNESS_NODE_FILES[@]+"${HARNESS_NODE_FILES[@]}"}; do is_listed "$file" && keep+=("$file"); done
  HARNESS_NODE_FILES=(${keep[@]+"${keep[@]}"})
  keep=()
  for file in ${HARNESS_SOLO_FILES[@]+"${HARNESS_SOLO_FILES[@]}"}; do is_listed "$file" && keep+=("$file"); done
  HARNESS_SOLO_FILES=(${keep[@]+"${keep[@]}"})
  keep=()
  for i in "${!APP_VITEST_FILES[@]}"; do
    if is_listed "${APP_VITEST_FILES[$i]}"; then
      keep+=("${APP_VITEST_FILES[$i]}")
      keep_labels+=("${APP_VITEST_LABELS[$i]}")
    fi
  done
  APP_VITEST_FILES=(${keep[@]+"${keep[@]}"})
  APP_VITEST_LABELS=(${keep_labels[@]+"${keep_labels[@]}"})
  for i in "${!PACKAGE_NAMES[@]}"; do
    dir="${PACKAGE_DIRS[$i]}"
    files=""
    for file in "${listed[@]}"; do
      case "$file" in "$dir"/*) files="$files ${file#"$dir"/}" ;; esac
    done
    if [ -n "$files" ]; then
      kept_names+=("${PACKAGE_NAMES[$i]}")
      kept_dirs+=("$dir")
      kept_only+=("${files# }")
    fi
  done
  PACKAGE_NAMES=(${kept_names[@]+"${kept_names[@]}"})
  PACKAGE_DIRS=(${kept_dirs[@]+"${kept_dirs[@]}"})
  PACKAGE_ONLY=(${kept_only[@]+"${kept_only[@]}"})
  JEST_PACKAGE_NAMES=()
  JEST_PACKAGE_DIRS=()
  keep=()
  for file in ${INTEGRATION_FILES[@]+"${INTEGRATION_FILES[@]}"}; do is_listed "$file" && keep+=("$file"); done
  INTEGRATION_FILES=(${keep[@]+"${keep[@]}"})
  # Every listed file runs somewhere: registered file by file, or in a package run.
  for file in "${listed[@]}"; do
    if printf '%s\n' ${HARNESS_FILES[@]+"${HARNESS_FILES[@]}"} ${HARNESS_NODE_FILES[@]+"${HARNESS_NODE_FILES[@]}"} \
      ${HARNESS_SOLO_FILES[@]+"${HARNESS_SOLO_FILES[@]}"} \
      ${APP_VITEST_FILES[@]+"${APP_VITEST_FILES[@]}"} ${INTEGRATION_FILES[@]+"${INTEGRATION_FILES[@]}"} | grep -qxF -- "$file"; then
      continue
    fi
    rel=0
    for dir in ${PACKAGE_DIRS[@]+"${PACKAGE_DIRS[@]}"}; do
      case "$file" in "$dir"/*) rel=1 ;; esac
    done
    if [ "$rel" = 0 ] || [ ! -f "$file" ]; then
      echo "SLZ_UNIT_ONLY: $file is not a registered test file" >&2
      FAIL=$((FAIL + 1))
      FAILED+=("not registered: $file")
    fi
  done
}

# Runs everything registered above, then folds each lane's verdicts into PASS / FAIL /
# FAILED. SLZ_UNIT_JSON=<path> keeps the Electron harness run's JSON report (per-file
# test counts and durations). Usage: run_suites
run_suites() {
  local i j lane status verdict label file selected workers started=$SECONDS
  local list_pids=() list_files=() list_dirs=() lane_pids=() lanes=()
  selected=$(selected_lanes) || exit 2
  while IFS= read -r lane; do lanes+=("$lane"); done <<<"$selected"
  local lane_counts=()
  workers=$(lane_workers "${lanes[@]}") || exit 2
  while IFS= read -r lane; do lane_counts+=("$lane"); done <<<"$workers"
  WORK=$(mktemp -d "${TMPDIR:-/tmp}/slz-unit.XXXXXX")
  HARNESS_JSON="${SLZ_UNIT_JSON:-$WORK/harness.json}"

  # Each package's file list (one `vitest list` or `jest --listTests` each, ~2s apiece)
  # resolves in the background, alongside the lanes; RAN needs them only for
  # require_registered.
  for i in "${!PACKAGE_NAMES[@]}"; do
    list_files+=("$WORK/package.$i.files")
    list_dirs+=("${PACKAGE_DIRS[$i]}")
    package_test_files "${PACKAGE_NAMES[$i]}" >"$WORK/package.$i.files" 2>"$WORK/package.$i.files.err" &
    list_pids+=($!)
  done
  for i in "${!JEST_PACKAGE_NAMES[@]}"; do
    list_files+=("$WORK/package.jest.$i.files")
    list_dirs+=("${JEST_PACKAGE_DIRS[$i]}")
    jest_package_test_files "${JEST_PACKAGE_NAMES[$i]}" >"$WORK/package.jest.$i.files" 2>"$WORK/package.jest.$i.files.err" &
    list_pids+=($!)
  done

  # After the package listings above started: they register every package's files.
  dry_run || apply_only
  if ! dry_run; then
    write_list "$WORK/harness.list" ${HARNESS_FILES[@]+"${HARNESS_FILES[@]}"}
    write_list "$WORK/harness-node.list" ${HARNESS_NODE_FILES[@]+"${HARNESS_NODE_FILES[@]}"}
    write_list "$WORK/harness-solo.list" ${HARNESS_SOLO_FILES[@]+"${HARNESS_SOLO_FILES[@]}"}
    write_list "$WORK/app.list" ${APP_VITEST_FILES[@]+"${APP_VITEST_FILES[@]}"}
    write_list "$WORK/app.labels" ${APP_VITEST_LABELS[@]+"${APP_VITEST_LABELS[@]}"}

    # Background jobs of a non-interactive shell ignore SIGINT: on Ctrl-C (or TERM),
    # stop every lane's process tree explicitly, then exit.
    trap 'trap - INT TERM; for i in "${lane_pids[@]}" "${list_pids[@]}"; do kill_tree "$i"; done; exit 130' INT TERM
    echo ""
    echo "=== running ${#lanes[@]} lanes concurrently: ${lanes[*]} ==="
    for i in "${!lanes[@]}"; do
      echo "    ${lanes[$i]}: ${lane_counts[$i]:-uncapped} workers (SLZ_UNIT_WORKERS=${SLZ_UNIT_WORKERS:-default})"
    done
    for i in "${!lanes[@]}"; do
      lane="${lanes[$i]}"
      : >"$WORK/$lane.results"
      (
        set +e
        LANE_RESULTS="$WORK/$lane.results"
        LANE_WORKER_ARGS=()
        [ -z "${lane_counts[$i]}" ] || LANE_WORKER_ARGS=("--maxWorkers=${lane_counts[$i]}")
        "$lane"
      ) >"$WORK/$lane.log" 2>&1 &
      lane_pids+=($!)
    done

    # Print each lane's log as soon as it (and every lane before it) is done.
    for i in "${!lanes[@]}"; do
      lane="${lanes[$i]}"
      status=0
      wait "${lane_pids[$i]}" || status=$?
      echo ""
      echo "################ $lane (done at $((SECONDS - started))s) ################"
      cat "$WORK/$lane.log"
      [ "$status" = 0 ] || printf 'FAIL\t%s (lane exited %s)\n' "$lane" "$status" >>"$WORK/$lane.results"
      while IFS="	" read -r verdict label; do
        if [ "$verdict" = PASS ]; then
          PASS=$((PASS + 1))
        else
          FAIL=$((FAIL + 1))
          FAILED+=("$label")
        fi
      done <"$WORK/$lane.results"
    done
    trap - INT TERM
    echo ""
    echo "All lanes done in $((SECONDS - started))s"

    # The harness lane's solo suites (run_harness_solo): now, with nothing else running.
    if [ "${#HARNESS_SOLO_FILES[@]}" -gt 0 ] && printf '%s\n' "${lanes[@]}" | grep -qxF lane_harness; then
      : >"$WORK/solo.results"
      (
        set +e
        LANE_RESULTS="$WORK/solo.results"
        vitest_suite "vitest (node harness suites, Electron's node, alone)" "$WORK/harness-solo.list" "" \
          "$WORK/harness-solo.json" \
          env ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron ./node_modules/vitest/vitest.mjs run \
          --config "$TEST_UTILS/vitest.harness.config.ts" --maxWorkers=1 --no-file-parallelism
      )
      while IFS="	" read -r verdict label; do
        if [ "$verdict" = PASS ]; then
          PASS=$((PASS + 1))
        else
          FAIL=$((FAIL + 1))
          FAILED+=("$label")
        fi
      done <"$WORK/solo.results"
      echo "Solo suites done at $((SECONDS - started))s"
    fi
  fi

  # A package whose listing failed is ONE failure, named, with the lister's output; its
  # files are then not reported UNREGISTERED one by one (LIST_FAILED_DIRS): nothing is
  # known about them.
  for j in "${!list_pids[@]}"; do
    if wait "${list_pids[$j]}"; then
      while IFS= read -r file; do RAN+=("$file"); done <"${list_files[$j]}"
    else
      echo "" >&2
      cat "${list_files[$j]}.err" >&2
      FAIL=$((FAIL + 1))
      FAILED+=("test file listing: ${list_dirs[$j]}")
      LIST_FAILED_DIRS+=("${list_dirs[$j]}")
    fi
  done
  rm -rf "$WORK"
}

# True when <file> lies in a package whose test file listing failed (run_suites).
listing_failed() {
  local dir
  for dir in ${LIST_FAILED_DIRS[@]+"${LIST_FAILED_DIRS[@]}"}; do
    case "$1" in "$dir"/*) return 0 ;; esac
  done
  return 1
}

# Fails (counts into FAIL) for every test file under the given dirs that was neither
# run nor skipped above (file by file, or as part of a package run).
require_registered() {
  local dir file
  for dir in "$@"; do
    while IFS= read -r file; do
      if listing_failed "$file"; then continue; fi
      # Consume the full list: grep -q closed a large registration pipe early,
      # producing hundreds of misleading printf broken-pipe errors.
      if ! printf '%s\n' "${RAN[@]}" ${SKIPPED[@]+"${SKIPPED[@]}"} ${SKIPPED_FILES[@]+"${SKIPPED_FILES[@]}"} | grep -xF -- "$file" >/dev/null; then
        echo "UNREGISTERED: $file (add it to the suite list, or skip_suite it with a reason)"
        FAIL=$((FAIL + 1))
        FAILED+=("unregistered: $file")
      fi
    done < <(find "$dir" \( -name node_modules -o -name dist \) -prune -o -type f \( -name '*.test.ts' -o -name '*.test.tsx' \) -print | sort)
  done
}

print_summary() {
  echo ""
  echo "=== Summary ==="
  echo "Suites: $PASS passed, $FAIL failed"
  if [ "${#SKIPPED[@]}" -gt 0 ]; then
    echo "Skipped: ${#SKIPPED[@]}"
    printf '  - %s\n' "${SKIPPED[@]}"
  fi
  if [ "${#FAILED[@]}" -gt 0 ]; then
    echo "Failed:"
    printf '  - %s\n' "${FAILED[@]}"
  fi
}
