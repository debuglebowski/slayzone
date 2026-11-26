import {
  test,
  expect,
  seed,
  goHome,
  clickProject,
  resetApp,
  createIsolatedGitRepo,
  openTaskById
} from '../fixtures/electron'
import { execSync } from 'child_process'
import { writeFileSync, mkdirSync } from 'fs'
import path from 'path'

let gitDir: string
let WORKTREE_DIR: string
let WORKTREE_PATH: string

function git(cmd: string, cwd = gitDir) {
  return execSync(cmd, { cwd, encoding: 'utf-8', stdio: 'pipe' })
}

function getMainBranch(): string {
  try {
    const branches = git('git branch')
    return branches.includes('main') ? 'main' : 'master'
  } catch {
    return 'main'
  }
}

function resetRepo() {
  // Lazy-init: when only a subset of describes run (Playwright workers / grep),
  // the first describe's beforeAll may be skipped, leaving gitDir undefined.
  if (!gitDir) initGitDir()
  try {
    git('git merge --abort')
  } catch {
    /* ignore */
  }
  try {
    git(`git checkout ${getMainBranch()}`)
  } catch {
    /* ignore */
  }
  // Remove worktree dir first, then prune, then delete branch
  try {
    execSync(`rm -rf "${WORKTREE_DIR}"`)
  } catch {
    /* ignore */
  }
  try {
    git('git worktree prune')
  } catch {
    /* ignore */
  }
  try {
    git('git branch -D test-branch')
  } catch {
    /* ignore */
  }
  try {
    git('git checkout -- .')
  } catch {
    /* ignore */
  }
  try {
    git('git clean -fd')
  } catch {
    /* ignore */
  }
  // Remove test artifacts that may have been merged onto main
  try {
    const tracked = git('git ls-files').split('\n')
    const artifacts = tracked.filter((f) => f.startsWith('feature-') || f === 'base.txt')
    if (artifacts.length > 0) {
      git(`git rm -f ${artifacts.join(' ')}`)
      git('git commit -m "cleanup test artifacts"')
    }
  } catch {
    /* ignore */
  }
}

function initGitDir() {
  gitDir = createIsolatedGitRepo('merge')
  WORKTREE_DIR = path.join(gitDir, 'worktrees')
  WORKTREE_PATH = path.join(WORKTREE_DIR, 'test-branch')
}

async function ensureGitPanelVisible(page: import('@playwright/test').Page, taskId: string) {
  // Scoped to THIS task's pane: during a tab switch the previous task's pane is still
  // on screen, and its Git toggle (hidden a moment later) would take the click.
  const pane = page.locator(`[data-task-pane-id="${taskId}"]:not([inert])`)
  const target = pane.locator('[data-testid="task-git-panel"]:visible').last()
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (await target.isVisible().catch(() => false)) return
    // Prefer the header PanelToggle "Git" button — a deterministic, focus-
    // independent open. The old blind Meta+g retry could land a press, miss
    // the short visibility window while the panel mounted, and the next
    // attempt's press would toggle it straight back off. By role: a task page kept
    // mounted `invisible` (visibility: hidden) has its own Git toggle, which `:visible`
    // still matches but the accessibility tree leaves out.
    const gitToggle = page.getByRole('button', { name: /^Git(?:\s|$)/ }).first()
    await gitToggle.click({ trial: true, timeout: 4000 }).then(() => console.log('DBG trial ok'), (e: Error) => console.log('DBG trial', e.message.slice(0, 3000)))
    if (await gitToggle.isVisible().catch(() => false)) {
      // Bounded: the electron page has no actionTimeout, so an unbounded click on a
      // button that never becomes clickable would eat the whole hook.
      await gitToggle.click({ timeout: 3_000 }).catch(() => {})
    } else {
      await page.keyboard.press('Escape').catch(() => {})
      await page
        .locator('#root')
        .click({ position: { x: 16, y: 16 } })
        .catch(() => {})
      await page.keyboard.press('Meta+g')
    }
    // Wait generously for the mount before concluding the attempt failed —
    // re-triggering too early is what used to toggle the panel back off.
    const appeared = await target
      .waitFor({ state: 'visible', timeout: 3_000 })
      .then(() => true)
      .catch(() => false)
    if (appeared) return
  }
  await expect(target).toBeVisible({ timeout: 5_000 })
}

/** Create test-branch with a unique file commit, checkout main, create worktree */
let branchCounter = 0
function setupCleanBranch() {
  branchCounter++
  const main = getMainBranch()
  const filename = `feature-${branchCounter}.txt`
  git(`git checkout -b test-branch`)
  writeFileSync(path.join(gitDir, filename), `feature content ${branchCounter}\n`)
  git(`git add ${filename}`)
  git(`git commit -m "add ${filename}"`)
  git(`git checkout ${main}`)
  mkdirSync(WORKTREE_DIR, { recursive: true })
  git(`git worktree add "${WORKTREE_PATH}" test-branch`)
}

/** Create conflicting changes: base.txt differs on main and test-branch */
function setupConflict() {
  const main = getMainBranch()
  writeFileSync(path.join(gitDir, 'base.txt'), 'original\n')
  git('git add base.txt')
  try {
    git('git commit -m "base"')
  } catch {
    /* already committed */
  }

  git('git checkout -b test-branch')
  writeFileSync(path.join(gitDir, 'base.txt'), 'branch version\n')
  git('git add base.txt')
  git('git commit -m "branch change"')

  git(`git checkout ${main}`)
  writeFileSync(path.join(gitDir, 'base.txt'), 'main version\n')
  git('git add base.txt')
  git('git commit -m "main change"')

  mkdirSync(WORKTREE_DIR, { recursive: true })
  git(`git worktree add "${WORKTREE_PATH}" test-branch`)
}

// ── Clean merge (API) ───────────────────────────────────────────────

/** The task whose checkout the direct API calls below touch (their path scope, §9 Phase 7b). */
let scopeTaskId = ''
/** The project the init describe's direct read names. */
let scopeProjectId = ''

test.describe('Clean merge', () => {
  let taskId: string

  test.beforeAll(async ({ mainWindow }) => {
    await resetApp(mainWindow)
    initGitDir()
    resetRepo()
    setupCleanBranch()

    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'Clean Merge', color: '#10b981', path: gitDir })
    const t = await s.createTask({ projectId: p.id, title: 'Clean merge task', status: 'todo' })
    scopeTaskId = t.id
    taskId = t.id
    await mainWindow.evaluate((d) => window.getTrpcVanillaClient().task.update.mutate(d), {
      id: taskId,
      worktreePath: WORKTREE_PATH,
      worktreeParentBranch: getMainBranch()
    })
    await s.refreshData()

    // Open the task deterministically by id (see openTaskById) — the prior
    // goHome→clickProject→click-card open flaked under full-suite load.
    await openTaskById(mainWindow, taskId)
  })

  test('clean merge via API returns success', async ({ mainWindow }) => {
    const result = await mainWindow.evaluate(
      ({ pp, wp, parent, tid }) =>
        window.getTrpcVanillaClient().worktrees.mergeWithAI.mutate({
          target: { taskId: tid },
          projectPath: pp,
          worktreePath: wp,
          parentBranch: parent,
          sourceBranch: 'test-branch'
        }),
      { pp: gitDir, wp: WORKTREE_PATH, parent: getMainBranch(), tid: scopeTaskId }
    )
    expect(result.success).toBe(true)
  })

  test('feature file is merged onto main', () => {
    const log = git('git log --oneline')
    expect(log).toContain('feature')
    // At least one feature-*.txt should exist on main after merge
    const files = git('git ls-files').split('\n')
    expect(files.some((f) => f.startsWith('feature-'))).toBe(true)
  })
})

// ── Clean merge (UI) ────────────────────────────────────────────────

test.describe('Clean merge UI', () => {
  let taskId: string

  test.beforeAll(async ({ mainWindow }) => {
    resetRepo()
    setupCleanBranch()

    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'UI Merge', color: '#f59e0b', path: gitDir })
    const t = await s.createTask({ projectId: p.id, title: 'Merge UI task', status: 'todo' })
    scopeTaskId = t.id
    taskId = t.id
    await mainWindow.evaluate((d) => window.getTrpcVanillaClient().task.update.mutate(d), {
      id: taskId,
      worktreePath: WORKTREE_PATH,
      worktreeParentBranch: getMainBranch()
    })
    await s.refreshData()

    // Open the task deterministically by id (see openTaskById) — the prior
    // goHome→clickProject→click-card open flaked under full-suite load.
    await openTaskById(mainWindow, taskId)

    // Toggle git panel on (general tab — shows merge controls)
    await ensureGitPanelVisible(mainWindow, taskId)
  })

  test('merge via UI completes and merges feature commit onto parent branch', async ({
    mainWindow
  }) => {
    const main = getMainBranch()
    await mainWindow.getByRole('button', { name: new RegExp(`Merge to ${main}`) }).click()
    await mainWindow.getByRole('button', { name: 'Merge & delete' }).click()

    await expect
      .poll(
        async () => {
          const task = await mainWindow.evaluate(
            (id) => window.getTrpcVanillaClient().task.get.query({ id }),
            taskId
          )
          const files = git('git ls-files').split('\n')
          return {
            status: task?.status ?? null,
            mergeState: task?.merge_state ?? null,
            merged: files.some((f) => f.startsWith('feature-'))
          }
        },
        { timeout: 12_000 }
      )
      .toMatchObject({ status: 'todo', mergeState: null, merged: true })
  })
})

// ── Merge with uncommitted changes ──────────────────────────────────

test.describe('Merge with uncommitted changes', () => {
  test.beforeAll(async ({ mainWindow }) => {
    resetRepo()
    setupCleanBranch()

    // Modify tracked file in worktree (unstaged change)
    writeFileSync(path.join(WORKTREE_PATH, 'README.md'), '# test\nmodified\n')

    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'Dirty Merge', color: '#ef4444', path: gitDir })
    const t = await s.createTask({ projectId: p.id, title: 'Dirty merge task', status: 'todo' })
    scopeTaskId = t.id
    await mainWindow.evaluate((d) => window.getTrpcVanillaClient().task.update.mutate(d), {
      id: t.id,
      worktreePath: WORKTREE_PATH,
      worktreeParentBranch: getMainBranch()
    })
    await s.refreshData()
  })

  test('returns resolving with commit step when uncommitted changes', async ({ mainWindow }) => {
    const result = await mainWindow.evaluate(
      ({ pp, wp, parent, tid }) =>
        window.getTrpcVanillaClient().worktrees.mergeWithAI.mutate({
          target: { taskId: tid },
          projectPath: pp,
          worktreePath: wp,
          parentBranch: parent,
          sourceBranch: 'test-branch'
        }),
      { pp: gitDir, wp: WORKTREE_PATH, parent: getMainBranch(), tid: scopeTaskId }
    )

    expect(result.resolving).toBe(true)
    expect(result.prompt).toContain('Step 1')
    expect(result.prompt).toMatch(/[Cc]ommit uncommitted/)

    // Clean up merge state
    try {
      git('git merge --abort')
    } catch {
      /* ignore */
    }
  })
})

// ── Merge with conflicts ────────────────────────────────────────────

test.describe('Merge with conflicts', () => {
  test.beforeAll(async ({ mainWindow }) => {
    resetRepo()
    setupConflict()

    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'Conflict Test', color: '#dc2626', path: gitDir })
    const t = await s.createTask({ projectId: p.id, title: 'Conflict task', status: 'todo' })
    scopeTaskId = t.id
    await mainWindow.evaluate((d) => window.getTrpcVanillaClient().task.update.mutate(d), {
      id: t.id,
      worktreePath: WORKTREE_PATH,
      worktreeParentBranch: getMainBranch()
    })
    await s.refreshData()
  })

  test('returns conflicted files and resolution prompt', async ({ mainWindow }) => {
    const result = await mainWindow.evaluate(
      ({ pp, wp, parent, tid }) =>
        window.getTrpcVanillaClient().worktrees.mergeWithAI.mutate({
          target: { taskId: tid },
          projectPath: pp,
          worktreePath: wp,
          parentBranch: parent,
          sourceBranch: 'test-branch'
        }),
      { pp: gitDir, wp: WORKTREE_PATH, parent: getMainBranch(), tid: scopeTaskId }
    )

    expect(result.resolving).toBe(true)
    expect(result.conflictedFiles).toContain('base.txt')
    expect(result.prompt).toContain('Resolve merge conflicts')
    expect(result.prompt).toContain('base.txt')
  })

  test('isMergeInProgress returns true after conflict', async ({ mainWindow }) => {
    const inProgress = await mainWindow.evaluate(
      ({ pp, tid }) =>
        window
          .getTrpcVanillaClient()
          .worktrees.isMergeInProgress.query({ path: pp, target: { taskId: tid } }),
      { pp: gitDir, tid: scopeTaskId }
    )
    expect(inProgress).toBe(true)
  })

  test('abort merge clears state', async ({ mainWindow }) => {
    await mainWindow.evaluate(
      ({ pp, tid }) =>
        window
          .getTrpcVanillaClient()
          .worktrees.abortMerge.mutate({ path: pp, target: { taskId: tid } }),
      { pp: gitDir, tid: scopeTaskId }
    )

    const inProgress = await mainWindow.evaluate(
      ({ pp, tid }) =>
        window
          .getTrpcVanillaClient()
          .worktrees.isMergeInProgress.query({ path: pp, target: { taskId: tid } }),
      { pp: gitDir, tid: scopeTaskId }
    )
    expect(inProgress).toBe(false)

    const conflicted = await mainWindow.evaluate(
      ({ pp, tid }) =>
        window
          .getTrpcVanillaClient()
          .worktrees.getConflictedFiles.query({ path: pp, target: { taskId: tid } }),
      { pp: gitDir, tid: scopeTaskId }
    )
    expect(conflicted).toEqual([])
  })
})

// ── Merge with conflicts + uncommitted changes ──────────────────────

test.describe('Merge with conflicts and uncommitted changes', () => {
  test.beforeAll(async ({ mainWindow }) => {
    resetRepo()
    setupConflict()

    // Modify tracked file in worktree (unstaged change)
    writeFileSync(path.join(WORKTREE_PATH, 'README.md'), '# test\nmodified\n')

    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'Both Issues', color: '#7c3aed', path: gitDir })
    const t = await s.createTask({ projectId: p.id, title: 'Both merge task', status: 'todo' })
    scopeTaskId = t.id
    await mainWindow.evaluate((d) => window.getTrpcVanillaClient().task.update.mutate(d), {
      id: t.id,
      worktreePath: WORKTREE_PATH,
      worktreeParentBranch: getMainBranch()
    })
    await s.refreshData()
  })

  test('prompt has both commit and conflict resolution steps', async ({ mainWindow }) => {
    const result = await mainWindow.evaluate(
      ({ pp, wp, parent, tid }) =>
        window.getTrpcVanillaClient().worktrees.mergeWithAI.mutate({
          target: { taskId: tid },
          projectPath: pp,
          worktreePath: wp,
          parentBranch: parent,
          sourceBranch: 'test-branch'
        }),
      { pp: gitDir, wp: WORKTREE_PATH, parent: getMainBranch(), tid: scopeTaskId }
    )

    expect(result.resolving).toBe(true)
    expect(result.prompt).toContain('Step 1')
    expect(result.prompt).toMatch(/commit/i)
    expect(result.prompt).toContain('Step 2')
    expect(result.prompt).toContain('Resolve merge conflicts')
    expect(result.conflictedFiles!.length).toBeGreaterThan(0)

    // Clean up merge state
    try {
      git('git merge --abort')
    } catch {
      /* ignore */
    }
  })
})

// ── Git init ────────────────────────────────────────────────────────

// QUARANTINED 2026-05-16 (revisit): passes in isolation, fails after Merge
// describes in full-suite — `task-git-panel:visible` never appears for the
// fresh NO_GIT project, even with ensureGitPanelVisible retry. Active-tab
// switch may race the Meta+g press.
test.describe('Git init', () => {
  // Must be outside any git repo for isGitRepo to return false
  const NO_GIT_DIR = path.join('/tmp', 'slayzone-e2e-no-git')
  let projectAbbrev: string

  test.beforeAll(async ({ mainWindow }) => {
    // Create a directory outside any git repo
    try {
      execSync(`rm -rf "${NO_GIT_DIR}"`)
    } catch {
      /* ignore */
    }
    mkdirSync(NO_GIT_DIR, { recursive: true })

    const s = seed(mainWindow)
    const p = await s.createProject({ name: 'Init Test', color: '#06b6d4', path: NO_GIT_DIR })
    projectAbbrev = p.name.slice(0, 2).toUpperCase()
    const initTask = await s.createTask({ projectId: p.id, title: 'Init task', status: 'todo' })
    scopeProjectId = p.id
    await s.refreshData()

    await goHome(mainWindow)
    await clickProject(mainWindow, projectAbbrev)
    await expect(mainWindow.getByText('Init task').first()).toBeVisible({ timeout: 5_000 })
    await mainWindow.getByText('Init task').first().click()
    await expect(mainWindow.locator('[data-testid="agent-trigger"]:visible').first()).toBeVisible({
      timeout: 5_000
    })

    // Toggle git panel on (general tab — shows git init controls). Use the
    // retry helper since full-suite pollution can leave focus on the prior
    // tab's panel.
    await ensureGitPanelVisible(mainWindow, initTask.id)
    await expect(mainWindow.getByText('Not a git repository')).toBeVisible({ timeout: 5_000 })
  })

  test.afterAll(() => {
    try {
      execSync(`rm -rf "${NO_GIT_DIR}"`)
    } catch {
      /* ignore */
    }
  })

  test('shows "Not a git repository" and init button', async ({ mainWindow }) => {
    await expect(mainWindow.getByText('Not a git repository')).toBeVisible()
    await expect(mainWindow.getByRole('button', { name: 'Initialize Git' })).toBeVisible()
  })

  test('initialize git creates repo', async ({ mainWindow }) => {
    await mainWindow.getByRole('button', { name: 'Initialize Git' }).click()

    // Init button should be gone, "Not a git repository" should be gone
    await expect(mainWindow.getByRole('button', { name: 'Initialize Git' })).not.toBeVisible()
    await expect(mainWindow.getByText('Not a git repository')).not.toBeVisible()

    // Verify via API
    const isRepo = await mainWindow.evaluate(
      ({ p, pid }) =>
        window
          .getTrpcVanillaClient()
          .worktrees.isGitRepo.query({ path: p, target: { projectId: pid } }),
      { p: NO_GIT_DIR, pid: scopeProjectId }
    )
    expect(isRepo).toBe(true)
  })
})
