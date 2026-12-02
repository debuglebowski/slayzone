import { describe, expect, it } from 'vitest'
import type { ToolInvocation } from './chat-timeline'
import { artifactRefsOf } from './turn-artifacts'

const ID = '3f9a12c4-7d1e-4b2a-9c55-0e8f1a2b3c4d'

function bash(
  command: string,
  output: unknown,
  extra: Partial<ToolInvocation> = {}
): ToolInvocation {
  return {
    id: 'tool-1',
    name: 'Bash',
    input: { command },
    status: 'done',
    result: { rawContent: output, structured: null, isError: false },
    ...extra
  } as ToolInvocation
}

describe('artifactRefsOf', () => {
  it('reads a created artifact from the CLI line', () => {
    expect(
      artifactRefsOf(
        bash('slay tasks artifacts create report.md < /tmp/r.md', `Created: 3f9a12c4  report.md\n`)
      )
    ).toEqual([{ ref: '3f9a12c4', title: 'report.md' }])
  })

  it('reads an uploaded artifact', () => {
    expect(
      artifactRefsOf(bash('slay tasks artifacts upload ./shot.png', 'Uploaded: 3f9a12c4  shot.png'))
    ).toEqual([{ ref: '3f9a12c4', title: 'shot.png' }])
  })

  it('reads every artifact of a chained command, in order, once each', () => {
    const out = [
      'Created: aaaaaaaa  one.md',
      'some other output',
      'Created: bbbbbbbb  two.html',
      'Created: aaaaaaaa  one.md'
    ]
    expect(
      artifactRefsOf(
        bash('slay tasks artifacts create one.md && slay tasks artifacts create two.html', [
          { type: 'text', text: out.join('\n') }
        ])
      )
    ).toEqual([
      { ref: 'aaaaaaaa', title: 'one.md' },
      { ref: 'bbbbbbbb', title: 'two.html' }
    ])
  })

  it('reads --json output (full id)', () => {
    const json = JSON.stringify({ id: ID, task_id: 't', title: 'plan.md' }, null, 2)
    expect(artifactRefsOf(bash('slay tasks artifacts create plan.md --json < p.md', json))).toEqual(
      [{ ref: ID, title: 'plan.md' }]
    )
  })

  it('reads a backgrounded command from its final output', () => {
    expect(
      artifactRefsOf(
        bash('slay tasks artifacts create x.md', 'Command running in background', {
          task: {
            status: 'completed',
            backgrounded: true,
            finalOutput: { output: 'Created: cccccccc  x.md' }
          } as ToolInvocation['task']
        })
      )
    ).toEqual([{ ref: 'cccccccc', title: 'x.md' }])
  })

  it('reads a Codex shell command (wrapped, output in the completed item)', () => {
    const invocation = {
      id: 'c1',
      name: 'codex/commandExecution',
      input: { command: ['/bin/zsh', '-lc', 'slay tasks artifacts create a.md < a.md'] },
      status: 'done',
      result: {
        rawContent: null,
        structured: { aggregatedOutput: 'Created: dddddddd  a.md\n', exitCode: 0 },
        isError: false
      }
    } as ToolInvocation
    expect(artifactRefsOf(invocation)).toEqual([{ ref: 'dddddddd', title: 'a.md' }])
  })

  it('ignores other commands that print a Created line', () => {
    expect(
      artifactRefsOf(bash('slay tasks create "Fix bug"', 'Created: eeeeeeee  Fix bug'))
    ).toEqual([])
    expect(artifactRefsOf(bash('echo hi', 'Created: eeeeeeee  x.md'))).toEqual([])
  })

  it('ignores writes, folders and other artifact commands', () => {
    expect(
      artifactRefsOf(bash('slay tasks artifacts write aaaaaaaa < x', 'Written: aaaaaaaa  x.md  v2'))
    ).toEqual([])
    expect(
      artifactRefsOf(bash('slay tasks artifacts mkdir docs', 'Created folder: aaaaaaaa  docs'))
    ).toEqual([])
  })

  it('ignores non-shell tools, calls without a result, and denied calls', () => {
    expect(
      artifactRefsOf({
        ...bash('slay tasks artifacts create a.md', 'Created: aaaaaaaa  a.md'),
        name: 'Read'
      })
    ).toEqual([])
    expect(
      artifactRefsOf({
        ...bash('slay tasks artifacts create a.md', null),
        status: 'pending',
        result: undefined
      })
    ).toEqual([])
    expect(
      artifactRefsOf({
        ...bash('slay tasks artifacts create a.md', 'Created: aaaaaaaa  a.md'),
        denied: true
      })
    ).toEqual([])
  })

  it('keeps an artifact a failing chain created before it failed', () => {
    const invocation = bash(
      'slay tasks artifacts create a.md < a.md && false',
      'Created: aaaaaaaa  a.md\nExit code 1'
    )
    invocation.result!.isError = true
    expect(artifactRefsOf(invocation)).toEqual([{ ref: 'aaaaaaaa', title: 'a.md' }])
  })

  it('trusts the computer’s precomputed list on a compacted row', () => {
    const compacted = {
      ...bash('slay tasks artifacts create a.md', null),
      result: { rawContent: null, structured: null, isError: false },
      toolPreview: { hidden: true as const, artifacts: [{ ref: 'ffffffff', title: 'a.md' }] }
    }
    expect(artifactRefsOf(compacted)).toEqual([{ ref: 'ffffffff', title: 'a.md' }])
  })
})
