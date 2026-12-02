import { describe, expect, it, vi } from 'vitest'
import {
  registerViewCommands,
  registerViewPanelHandle,
  sendViewPanelCommand,
  viewCommands,
  viewPanelGitTab
} from './viewPanelCommands'

describe('view panel commands', () => {
  it('runs a command on a registered panel at once', () => {
    const run = vi.fn()
    const off = registerViewPanelHandle('p1', { run })
    sendViewPanelCommand('p1', { type: 'toggle-search' })
    expect(run).toHaveBeenCalledWith({ type: 'toggle-search' })
    off()
  })

  it('holds a command until the panel registers; the latest of a kind wins', () => {
    sendViewPanelCommand('p2', { type: 'git-tab', tab: 'general' })
    sendViewPanelCommand('p2', { type: 'git-tab', tab: 'changes' })
    sendViewPanelCommand('p2', { type: 'open-file', filePath: 'a.ts' })
    const run = vi.fn()
    const off = registerViewPanelHandle('p2', { run })
    expect(run.mock.calls).toEqual([
      [{ type: 'git-tab', tab: 'changes' }],
      [{ type: 'open-file', filePath: 'a.ts' }]
    ])
    // Run once: registering again runs nothing more.
    off()
    const again = vi.fn()
    registerViewPanelHandle('p2', { run: again })()
    expect(again).not.toHaveBeenCalled()
  })

  it("reads a mounted Git panel's tab; none once it unregisters", () => {
    const off = registerViewPanelHandle('p3', { run: vi.fn(), gitTab: () => 'changes' })
    expect(viewPanelGitTab('p3')).toBe('changes')
    off()
    expect(viewPanelGitTab('p3')).toBeNull()
  })

  it("a stale unregister leaves the panel's newer handle", () => {
    const offOld = registerViewPanelHandle('p4', { run: vi.fn() })
    const run = vi.fn()
    registerViewPanelHandle('p4', { run })
    offOld()
    sendViewPanelCommand('p4', { type: 'toggle-search' })
    expect(run).toHaveBeenCalled()
  })

  it("a view's commands while it is mounted", () => {
    const openFile = vi.fn()
    const off = registerViewCommands('v1', { openFile })
    viewCommands('v1')?.openFile('b.ts')
    expect(openFile).toHaveBeenCalledWith('b.ts')
    off()
    expect(viewCommands('v1')).toBeNull()
  })
})
