// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { GhMarkdown } from '@slayzone/markdown/client'
import { findTaskRefs, splitTaskRefs, taskRefOfHref } from './task-refs'
import { TASK_REF_MARKDOWN, TaskRefRendererContext, TaskRefText } from './TaskRefs'
import type { TaskRefRendererProps } from './TaskRefs'

afterEach(cleanup)

const ID = '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d'

const refs = (text: string) => findTaskRefs(text).map((m) => [m.kind, m.ref, m.text])

describe('findTaskRefs', () => {
  it('finds the three forms', () => {
    expect(refs(`see task:1a2b3c4d and slayzone://task/${ID} or ${ID}.`)).toEqual([
      ['prefixed', '1a2b3c4d', 'task:1a2b3c4d'],
      ['link', ID, `slayzone://task/${ID}`],
      ['uuid', ID, ID]
    ])
  })

  it('takes a whole id after task: and lowercases it', () => {
    expect(refs(`(task:${ID.toUpperCase()})`)).toEqual([
      ['prefixed', ID, `task:${ID.toUpperCase()}`]
    ])
  })

  it('keeps sentence punctuation out of the reference', () => {
    expect(refs('Done: task:1a2b3c4d, task:abcdef12. Next task:deadbeef!')).toEqual([
      ['prefixed', '1a2b3c4d', 'task:1a2b3c4d'],
      ['prefixed', 'abcdef12', 'task:abcdef12'],
      ['prefixed', 'deadbeef', 'task:deadbeef']
    ])
  })

  it('drops a trailing dash from a prefix', () => {
    expect(refs('task:1a2b3c4d- next')).toEqual([['prefixed', '1a2b3c4d', 'task:1a2b3c4d-']])
  })

  it('skips lookalikes', () => {
    for (const text of [
      'task:abc', // too short
      'task:review', // not hex
      'subtask:1a2b3c4d', // inside a word
      'Task: 1a2b3c4d', // not the written form
      'my-task:1a2b3c4d',
      'x/task:1a2b3c4d', // inside a path
      'task:1a2b3c4dz', // runs on into a word
      '#123', // tasks have no numbers
      'commit 1a2b3c4d5e6f', // a bare prefix is not a reference
      `${ID}x`,
      `abc-${ID}`,
      `/worktrees/${ID}/src`, // a path segment
      `file.${ID}`,
      `https://example.com/task:1a2b3c4d`,
      'slayzone://task/abc' // too short
    ]) {
      expect(refs(text), text).toEqual([])
    }
  })
})

describe('taskRefOfHref', () => {
  it('reads a task link', () => {
    expect(taskRefOfHref(`slayzone://task/${ID}`)).toBe(ID)
    expect(taskRefOfHref('slayzone://task/1A2B3C4D/')).toBe('1a2b3c4d')
  })
  it('is null for anything else', () => {
    expect(taskRefOfHref('https://x.dev/task/1a2b3c4d')).toBeNull()
    expect(taskRefOfHref('slayzone://project/1a2b3c4d')).toBeNull()
    expect(taskRefOfHref(undefined)).toBeNull()
  })
})

const join = (segments: ReturnType<typeof splitTaskRefs>) =>
  segments.map((s) => (typeof s === 'string' ? s : s.text)).join('')

describe('splitTaskRefs', () => {
  it('cuts prose around references and joins back to the text', () => {
    const text = `Ask task:1a2b3c4d about ${ID}.\nThanks`
    const segments = splitTaskRefs(text)
    expect(segments.map((s) => (typeof s === 'string' ? s : `<${s.ref}>`))).toEqual([
      'Ask ',
      '<1a2b3c4d>',
      ' about ',
      `<${ID}>`,
      '.\nThanks'
    ])
    expect(join(segments)).toBe(text)
  })

  it('leaves inline code and fenced blocks alone', () => {
    const text = [
      'Run `slay tasks view task:1a2b3c4d` first.',
      '```',
      `task:1a2b3c4d ${ID}`,
      '```',
      '~~~sh',
      'echo task:abcdef12',
      '~~~',
      'then task:deadbeef'
    ].join('\n')
    const segments = splitTaskRefs(text)
    expect(
      segments.filter((s) => typeof s !== 'string').map((s) => (s as { ref: string }).ref)
    ).toEqual(['deadbeef'])
    expect(join(segments)).toBe(text)
  })

  it('keeps an unclosed fence as code to the end', () => {
    const text = `before task:1a2b3c4d\n\`\`\`\ntask:abcdef12`
    const segments = splitTaskRefs(text)
    expect(segments.filter((s) => typeof s !== 'string')).toHaveLength(1)
    expect(join(segments)).toBe(text)
  })
})

/** A chip renderer that names what it got (the task package provides the real one). */
function Chip({ taskRef, label, fallback }: TaskRefRendererProps) {
  if (taskRef === 'ffffffff') return <>{fallback}</>
  return (
    <span data-testid="chip" data-ref={taskRef}>
      {label ?? `chip:${taskRef}`}
    </span>
  )
}

const renderChip = (props: TaskRefRendererProps) => <Chip {...props} />

function renderMessage(markdown: string, withRenderer = true) {
  const md = <GhMarkdown {...TASK_REF_MARKDOWN}>{markdown}</GhMarkdown>
  return render(
    withRenderer ? <TaskRefRendererContext value={renderChip}>{md}</TaskRefRendererContext> : md
  )
}

describe('agent messages (markdown)', () => {
  it('renders references in prose as chips', () => {
    const { getAllByTestId } = renderMessage(
      `Split into task:1a2b3c4d and **${ID}**; see [the parent](slayzone://task/abcdef12).`
    )
    const chips = getAllByTestId('chip')
    expect(chips.map((c) => [c.dataset.ref, c.textContent])).toEqual([
      ['1a2b3c4d', 'chip:1a2b3c4d'],
      [ID, `chip:${ID}`],
      // An explicit link keeps its own label.
      ['abcdef12', 'the parent']
    ])
  })

  it('never touches code, links or raw HTML', () => {
    const { container, queryAllByTestId } = renderMessage(
      [
        'Inline `task:1a2b3c4d` stays code.',
        '',
        '```',
        `slay tasks view task:1a2b3c4d ${ID}`,
        '```',
        '',
        '    indented task:abcdef12',
        '',
        '[task:1a2b3c4d](https://example.com/task:1a2b3c4d) and https://example.com/1a2b3c4d',
        '',
        '<a href="https://x.dev">task:deadbeef</a> <code>task:deadbeef</code>'
      ].join('\n')
    )
    expect(queryAllByTestId('chip')).toHaveLength(0)
    expect(container.querySelectorAll('code').length).toBeGreaterThanOrEqual(3)
    expect(container.textContent).toContain('Inline task:1a2b3c4d stays code.')
    expect(
      container.querySelector('a[href="https://example.com/task:1a2b3c4d"]')?.textContent
    ).toBe('task:1a2b3c4d')
  })

  it('leaves a reference to no known task as written', () => {
    const { container, queryAllByTestId } = renderMessage('Unknown task:ffffffff here.')
    expect(queryAllByTestId('chip')).toHaveLength(0)
    expect(container.textContent).toBe('Unknown task:ffffffff here.')
    expect(container.querySelector('a')).toBeNull()
  })

  it('without a renderer: bare references stay text, task links stay links', () => {
    const { container } = renderMessage(
      'See task:1a2b3c4d and [it](slayzone://task/1a2b3c4d).',
      false
    )
    expect(container.textContent).toBe('See task:1a2b3c4d and it.')
    const links = [...container.querySelectorAll('a')]
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['slayzone://task/1a2b3c4d'])
  })

  it('other links render as before', () => {
    const { container } = renderMessage('[docs](https://example.com/docs)')
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://example.com/docs')
  })
})

describe('user messages (plain text)', () => {
  it('shows references as chips, code as written', () => {
    const { getAllByTestId, container } = render(
      <TaskRefRendererContext value={renderChip}>
        <TaskRefText text={'Can you answer this from task:1a2b3c4d? `task:abcdef12`'} />
      </TaskRefRendererContext>
    )
    expect(getAllByTestId('chip').map((c) => c.dataset.ref)).toEqual(['1a2b3c4d'])
    expect(container.textContent).toBe('Can you answer this from chip:1a2b3c4d? `task:abcdef12`')
  })
})
