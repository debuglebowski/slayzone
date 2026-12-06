// Pins the task menu's "Add panel ›" choices (docs/plans/panel-model.md step 9):
// every enabled multi-instance kind, a Web page, each web panel, Artifact ▸ per task file
// and Settings' cards on their own (step 12), in sections; Settings stays single.
import { describe, expect, it } from 'vitest'
import { newPanelChoiceLike, newPanelChoices, newPanelSections } from './NewPanelMenu'

const web = [{ id: 'web:docs', name: 'Docs' }]

describe('new panel choices', () => {
  it('lists enabled multi-instance kinds, a web page, web panels, artifacts and task cards', () => {
    const all = newPanelChoices(web, () => true, [{ id: 'a1', title: 'report.html' }])
    expect(all.map((c) => c.key)).toEqual([
      'agent',
      'terminal',
      'browser',
      'editor',
      'git',
      'pr',
      'artifacts',
      'processes',
      'activity',
      'web-page',
      'web:docs',
      'settings'
    ])
    expect(all.find((c) => c.key === 'web:docs')).toMatchObject({
      kind: 'web',
      label: 'Docs',
      settings: { panelId: 'web:docs' }
    })
    expect(all.find((c) => c.key === 'web-page')).toMatchObject({
      kind: 'web',
      settings: { url: '' }
    })
    // Git ▸ every tab, or a panel of one tab (each git panel picks its own).
    expect(all.find((c) => c.key === 'git')?.submenu).toMatchObject({
      all: { key: 'git:all', kind: 'git', label: 'All tabs' },
      picks: [
        { key: 'git:general', kind: 'git', label: 'General', settings: { gitTabs: ['general'] } },
        { key: 'git:changes', kind: 'git', label: 'Diff', settings: { gitTabs: ['changes'] } },
        { key: 'git:pr', kind: 'git', label: 'Pull request', settings: { gitTabs: ['pr'] } },
        { key: 'git:stash', kind: 'git', label: 'Stash', settings: { gitTabs: ['stash'] } }
      ]
    })
    expect(all.find((c) => c.key === 'git')?.submenu?.all.settings).toBeUndefined()
    // Pull request: a first-class choice (a Git panel of just the PR tab), no submenu.
    expect(all.find((c) => c.key === 'pr')).toMatchObject({
      kind: 'git',
      label: 'Pull request',
      settings: { gitTabs: ['pr'] }
    })
    expect(all.find((c) => c.key === 'pr')?.submenu).toBeUndefined()
    expect(newPanelChoices([], (id) => id !== 'diff').map((c) => c.key)).not.toContain('pr')
    // Artifacts ▸ every file (the Artifacts panel), or a panel of one file.
    expect(all.find((c) => c.key === 'artifacts')?.submenu).toMatchObject({
      all: { key: 'artifacts:all', kind: 'artifacts', label: 'All files' },
      picks: [
        {
          key: 'artifact:a1',
          kind: 'artifact',
          label: 'report.html',
          settings: { artifactId: 'a1' }
        }
      ]
    })
    // Settings ▸ all of it, or a panel of one card (each Settings panel picks its own).
    expect(all.find((c) => c.key === 'settings')?.submenu).toMatchObject({
      all: { key: 'settings:all', kind: 'settings', label: 'All of Settings' },
      picks: [
        { key: 'settings:description', settings: { settingsCards: ['description'] } },
        { key: 'settings:subtasks', settings: { settingsCards: ['subtasks'] } },
        { key: 'settings:artifacts', settings: { settingsCards: ['artifacts'] } },
        { key: 'settings:details', settings: { settingsCards: ['details'] } }
      ]
    })
    // No files: Artifacts adds the Artifacts panel itself. Settings disabled: no Settings.
    const bare = newPanelChoices([], (id) => id !== 'settings')
    expect(bare.find((c) => c.key === 'artifacts')?.submenu).toBeUndefined()
    expect(bare.map((c) => c.key)).not.toContain('settings')
    const noBrowser = newPanelChoices([], (id) => id !== 'browser')
    expect(noBrowser.map((c) => c.key)).not.toContain('browser')
  })

  it('groups the choices into Run / Code / Content, dropping empty sections', () => {
    const sections = newPanelSections(
      newPanelChoices(web, () => true, [{ id: 'a1', title: 'report.html' }])
    )
    // Within a section, its own kind order: the web pages together, then Artifacts ▸.
    expect(sections.map((s) => [s.label, s.choices.map((c) => c.key)])).toEqual([
      ['Run', ['agent', 'terminal', 'processes']],
      ['Code', ['editor', 'git', 'pr']],
      ['Content', ['browser', 'web-page', 'web:docs', 'artifacts']],
      ['Task', ['activity', 'settings']]
    ])
    const onlyGit = newPanelSections(newPanelChoices([], (id) => id === 'diff'))
    expect(onlyGit.map((s) => s.label)).toEqual(['Code', 'Content'])
  })

  it('maps a tab to another panel of the same kind', () => {
    expect(newPanelChoiceLike({ id: 'git:1', kind: 'git', settings: {} }, web)?.kind).toBe('git')
    // Another panel like a Diff panel shows the same tabs.
    expect(
      newPanelChoiceLike({ id: 'git:2', kind: 'git', settings: { gitTabs: ['changes'] } }, web)
    ).toMatchObject({ kind: 'git', label: 'Diff', settings: { gitTabs: ['changes'] } })
    // The Pull request panel is one per task: another like it would only show it again.
    expect(
      newPanelChoiceLike({ id: 'git:3', kind: 'git', settings: { gitTabs: ['pr'] } }, web)
    ).toBeNull()
    expect(newPanelChoiceLike({ id: 'settings', kind: 'settings', settings: {} }, web)).toBeNull()
    expect(
      newPanelChoiceLike(
        { id: 'description:1', kind: 'settings', settings: { settingsCards: ['description'] } },
        web
      )
    ).toBeNull()
    expect(
      newPanelChoiceLike({ id: 'artifact:1', kind: 'artifact', settings: { artifactId: 'a' } }, web)
    ).toBeNull()
    expect(
      newPanelChoiceLike({ id: 'web:1', kind: 'web', settings: { url: 'https://a.dev/' } }, web)
    ).toMatchObject({ key: 'web-page', settings: { url: '' } })
    expect(
      newPanelChoiceLike({ id: 'web:9', kind: 'web', settings: { panelId: 'web:docs' } }, web)
    ).toMatchObject({ label: 'Docs', settings: { panelId: 'web:docs' } })
  })
})
