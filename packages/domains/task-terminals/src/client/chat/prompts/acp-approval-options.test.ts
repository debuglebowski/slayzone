import { describe, expect, it } from 'vitest'
import { buildAcpApprovalView, isAcpApproval } from './acp-approval-options'
import { buildPermissionView } from './prompt-options'

describe('acp-approval-options', () => {
  const req = {
    kind: 'permission-request' as const,
    requestId: '1',
    toolName: 'Bash',
    toolUseId: 'tc-1',
    input: { command: 'echo ok' },
    permissionSuggestions: {
      acpOptions: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
        { optionId: 'deny', name: 'Deny', kind: 'reject_once' }
      ]
    },
    decisionReason: 'Escalated in accept-edits mode (run_command)'
  }

  it('detects ACP approval requests by permissionSuggestions.acpOptions', () => {
    expect(isAcpApproval(req)).toBe(true)
    expect(
      isAcpApproval({
        ...req,
        permissionSuggestions: [{ type: 'setMode', mode: 'auto', destination: 'session' }]
      })
    ).toBe(false)
  })

  it('builds option rows with mapped decisions through buildPermissionView', () => {
    const view = buildPermissionView(req, {
      autoModeAvailable: false,
      cwd: '/repo',
      agent: 'Antigravity'
    })
    expect(view.title).toBe('Run command')
    expect(view.decisionReason).toBe('Escalated in accept-edits mode (run_command)')
    expect(view.options).toEqual([
      { id: 'allow', label: 'Allow', decision: { behavior: 'allow' } },
      { id: 'always', label: 'Always allow', decision: { behavior: 'allow', scope: 'session' } },
      { id: 'deny', label: 'Deny', decision: { behavior: 'deny', message: '' } }
    ])
  })

  it('uses file-specific titles for Edit and Write', () => {
    const editView = buildAcpApprovalView(
      { ...req, toolName: 'Edit', input: { file_path: '/repo/src/a.ts' } },
      { autoModeAvailable: false, cwd: '/repo' }
    )
    expect(editView.title).toBe('Edit file')
    expect(editView.subtitle).toBe('a.ts')
  })
})
