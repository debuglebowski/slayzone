import type { Page } from '@playwright/test'

/**
 * Patch the tab store for a tree-sidebar spec. Since spaces (docs/plans/
 * spaces-and-views.md, phase 3) the project tree's display settings are its Projects
 * block's, in the shown space (with spaces off, the default, the plain tree's): `tree*` keys (and `treeShowAllProjects`, the block's
 * `projects`) go there through `updateActiveProjectsBlock`; everything else
 * (`sidebarView`, `tabs`, `treeOpenProjects`, …) is set on the store as is.
 */
export async function patchTreeStore(page: Page, patch: Record<string, unknown>): Promise<void> {
  await page.evaluate((p) => {
    type Store = {
      setState: (s: unknown) => void
      getState: () => {
        updateActiveProjectsBlock: (u: {
          projects?: 'all' | 'active'
          display?: Record<string, unknown>
        }) => void
      }
    }
    const store = (window as unknown as { __slayzone_tabStore?: Store }).__slayzone_tabStore
    if (!store) throw new Error('__slayzone_tabStore not exposed')
    const ui = new Set(['treeOpenProjects'])
    const display: Record<string, unknown> = {}
    const rest: Record<string, unknown> = {}
    let projects: 'all' | 'active' | undefined
    for (const [key, value] of Object.entries(p)) {
      if (key === 'treeShowAllProjects') projects = value ? 'all' : 'active'
      else if (key.startsWith('tree') && !ui.has(key)) display[key] = value
      else rest[key] = value
    }
    if (Object.keys(rest).length > 0) store.setState(rest)
    if (projects || Object.keys(display).length > 0)
      store.getState().updateActiveProjectsBlock({ projects, display })
  }, patch)
}

/** The shown space's Projects block's display settings (what the tree draws with). */
export async function treeDisplay(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(() => {
    type Space = {
      id: string
      blocks: Array<{ type: string; config: { display?: Record<string, unknown> } }>
    }
    type State = {
      spaces: Space[]
      activeSpaceId: string
      spacesEnabled: boolean
      classicSpace: Space
    }
    const s = (
      window as unknown as { __slayzone_tabStore: { getState: () => State } }
    ).__slayzone_tabStore.getState()
    const space = s.spacesEnabled ? s.spaces.find((x) => x.id === s.activeSpaceId) : s.classicSpace
    return space?.blocks.find((b) => b.type === 'projects')?.config.display ?? {}
  })
}

/**
 * Show the project tree alone. With spaces off (the default) the sidebar is just the
 * tree; with them on the shown space (Today, after a reset) keeps only its Projects
 * block. A tree spec then finds each task row once — not also in "Needs you" (a task
 * whose agent waits at its prompt) or another block of the default Today.
 */
export async function showProjectsTreeOnly(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      (
        window as unknown as {
          __slayzone_tabStore?: { getState: () => { isLoaded: boolean } }
        }
      ).__slayzone_tabStore?.getState().isLoaded === true
  )
  await page.evaluate(() => {
    type State = {
      spaces: Array<{ id: string; blocks: Array<{ id: string; type: string }> }>
      activeSpaceId: string
      spacesEnabled: boolean
      removeBlock: (spaceId: string, blockId: string) => void
    }
    const s = (
      window as unknown as { __slayzone_tabStore: { getState: () => State } }
    ).__slayzone_tabStore.getState()
    if (!s.spacesEnabled) return
    const space = s.spaces.find((x) => x.id === s.activeSpaceId)
    if (!space?.blocks.some((b) => b.type === 'projects'))
      throw new Error('the shown space has no Projects block')
    for (const b of space.blocks) if (b.type !== 'projects') s.removeBlock(space.id, b.id)
  })
}
