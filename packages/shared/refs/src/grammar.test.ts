import { describe, expect, it } from 'vitest'
import { findRefs, refHref, refOfHref, resolveIdRef, splitRefs } from './index'

const ID = '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d'

const refs = (text: string) =>
  findRefs(text).map((m) => [m.kind, m.ref, m.text, ...(m.repo ? [m.repo] : [])])

describe('findRefs: tasks (the forms chats had before)', () => {
  it('finds the three forms', () => {
    expect(refs(`see task:1a2b3c4d and slayzone://task/${ID} or ${ID}.`)).toEqual([
      ['task', '1a2b3c4d', 'task:1a2b3c4d'],
      ['task', ID, `slayzone://task/${ID}`],
      ['task', ID, ID]
    ])
  })

  it('takes a whole id after task: and lowercases it', () => {
    expect(refs(`(task:${ID.toUpperCase()})`)).toEqual([['task', ID, `task:${ID.toUpperCase()}`]])
  })

  it('keeps sentence punctuation out of the reference', () => {
    expect(refs('Done: task:1a2b3c4d, task:abcdef12. Next task:deadbeef!')).toEqual([
      ['task', '1a2b3c4d', 'task:1a2b3c4d'],
      ['task', 'abcdef12', 'task:abcdef12'],
      ['task', 'deadbeef', 'task:deadbeef']
    ])
  })

  it('drops a trailing dash from a prefix', () => {
    expect(refs('task:1a2b3c4d- next')).toEqual([['task', '1a2b3c4d', 'task:1a2b3c4d-']])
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

describe('findRefs: other kinds', () => {
  it('finds each kind written as kind:<id>', () => {
    expect(
      refs(
        [
          'artifact:1a2b3c4d',
          'project:abcdef12',
          'process:deadbeef',
          'tag:0f0f0f0f',
          'automation:12345678',
          `view:view-${ID}`,
          'view:9a8b7c6d',
          'panel:web:figma',
          'panel:git',
          'pr:123',
          'commit:abc1234',
          'commit:0123456789abcdef0123456789abcdef01234567'
        ].join(' ')
      )
    ).toEqual([
      ['artifact', '1a2b3c4d', 'artifact:1a2b3c4d'],
      ['project', 'abcdef12', 'project:abcdef12'],
      ['process', 'deadbeef', 'process:deadbeef'],
      ['tag', '0f0f0f0f', 'tag:0f0f0f0f'],
      ['automation', '12345678', 'automation:12345678'],
      ['view', `view-${ID}`, `view:view-${ID}`],
      ['view', '9a8b7c6d', 'view:9a8b7c6d'],
      ['panel', 'web:figma', 'panel:web:figma'],
      ['panel', 'git', 'panel:git'],
      ['pr', '123', 'pr:123'],
      ['commit', 'abc1234', 'commit:abc1234'],
      [
        'commit',
        '0123456789abcdef0123456789abcdef01234567',
        'commit:0123456789abcdef0123456789abcdef01234567'
      ]
    ])
  })

  it('finds each kind written as a slayzone:// link', () => {
    expect(
      refs('slayzone://artifact/1a2b3c4d slayzone://panel/web%3Afigma slayzone://pr/7')
    ).toEqual([
      ['artifact', '1a2b3c4d', 'slayzone://artifact/1a2b3c4d'],
      ['panel', 'web:figma', 'slayzone://panel/web%3Afigma'],
      ['pr', '7', 'slayzone://pr/7']
    ])
  })

  it('finds GitHub pull request and commit URLs, with their repo', () => {
    expect(
      refs(
        'PR https://github.com/acme/app/pull/42 and (https://github.com/acme/app/commit/abc1234def), ' +
          'https://github.com/acme/app/pull/42/commits/0a1b2c3d4e'
      )
    ).toEqual([
      ['pr', '42', 'https://github.com/acme/app/pull/42', 'acme/app'],
      ['commit', 'abc1234def', 'https://github.com/acme/app/commit/abc1234def', 'acme/app'],
      ['commit', '0a1b2c3d4e', 'https://github.com/acme/app/pull/42/commits/0a1b2c3d4e', 'acme/app']
    ])
  })

  it('leaves GitHub URLs to other pages alone', () => {
    for (const text of [
      'https://github.com/acme/app/pull/42/files',
      'https://github.com/acme/app/pull/42#discussion_r1',
      'https://github.com/acme/app/issues/42',
      'https://github.com/acme/app/pulls',
      'https://gitlab.com/acme/app/pull/42'
    ]) {
      expect(refs(text), text).toEqual([])
    }
  })

  it('skips lookalikes of the other kinds', () => {
    for (const text of [
      'artifact:abc', // too short
      'project: abcdef12', // space
      'the process:deadbeefz', // runs on
      'pr:abc', // not a number
      'pr: 12',
      'npr:12', // inside a word
      'commit:abc123', // too short for a sha
      'commit:zzzzzzz',
      'panel:', // no id
      'tag:review' // not hex
    ]) {
      expect(refs(text), text).toEqual([])
    }
  })
})

describe('refOfHref / refHref', () => {
  it('reads every app link form', () => {
    expect(refOfHref(`slayzone://task/${ID}`)).toEqual({ kind: 'task', ref: ID })
    expect(refOfHref('slayzone://task/1A2B3C4D/')).toEqual({ kind: 'task', ref: '1a2b3c4d' })
    expect(refOfHref('slayzone://project/abcdef12')).toEqual({ kind: 'project', ref: 'abcdef12' })
    expect(refOfHref('slayzone://panel/web%3Afigma')).toEqual({ kind: 'panel', ref: 'web:figma' })
    expect(refOfHref('artifact:1a2b3c4d')).toEqual({ kind: 'artifact', ref: '1a2b3c4d' })
    expect(refOfHref('https://github.com/acme/app/pull/42')).toEqual({
      kind: 'pr',
      ref: '42',
      repo: 'acme/app'
    })
    expect(refOfHref('https://github.com/acme/app/commit/abc1234')).toEqual({
      kind: 'commit',
      ref: 'abc1234',
      repo: 'acme/app'
    })
  })

  it('is null for anything else', () => {
    for (const href of [
      'https://x.dev/task/1a2b3c4d',
      'slayzone://nope/1a2b3c4d',
      'slayzone://task/abc',
      'https://github.com/acme/app/pull/42/files',
      'artifact:',
      undefined,
      null,
      ''
    ]) {
      expect(refOfHref(href), String(href)).toBeNull()
    }
  })

  it('writes a link that reads back the same', () => {
    for (const target of [
      { kind: 'task', ref: ID },
      { kind: 'panel', ref: 'web:figma' },
      { kind: 'pr', ref: '42', repo: 'acme/app' },
      { kind: 'pr', ref: '42' },
      { kind: 'commit', ref: 'abc1234', repo: 'acme/app' },
      { kind: 'commit', ref: 'abc1234' }
    ] as const) {
      expect(refOfHref(refHref(target))).toEqual(target)
    }
    expect(refHref({ kind: 'task', ref: ID })).toBe(`slayzone://task/${ID}`)
  })
})

describe('resolveIdRef', () => {
  const ids = ['1a2b3c4d-0000', '1a2b9999-0000', 'ffff0000-0000']
  it('an exact id, else the one id a prefix picks out', () => {
    expect(resolveIdRef('1a2b3c4d-0000', ids)).toBe('1a2b3c4d-0000')
    expect(resolveIdRef('1a2b3c', ids)).toBe('1a2b3c4d-0000')
    expect(resolveIdRef('ffff', ids)).toBe('ffff0000-0000')
  })
  it('nothing when ambiguous or unknown', () => {
    expect(resolveIdRef('1a2b', ids)).toBeNull()
    expect(resolveIdRef('dead', ids)).toBeNull()
    expect(resolveIdRef('', ids)).toBeNull()
  })
})

const join = (segments: ReturnType<typeof splitRefs>) =>
  segments.map((s) => (typeof s === 'string' ? s : s.text)).join('')

describe('splitRefs', () => {
  it('cuts prose around references and joins back to the text', () => {
    const text = `Ask task:1a2b3c4d about artifact:abcdef12.\nThanks`
    const segments = splitRefs(text)
    expect(segments.map((s) => (typeof s === 'string' ? s : `<${s.kind}:${s.ref}>`))).toEqual([
      'Ask ',
      '<task:1a2b3c4d>',
      ' about ',
      '<artifact:abcdef12>',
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
    const segments = splitRefs(text)
    expect(
      segments.filter((s) => typeof s !== 'string').map((s) => (s as { ref: string }).ref)
    ).toEqual(['deadbeef'])
    expect(join(segments)).toBe(text)
  })

  it('keeps an unclosed fence as code to the end', () => {
    const text = `before task:1a2b3c4d\n\`\`\`\ntask:abcdef12`
    const segments = splitRefs(text)
    expect(segments.filter((s) => typeof s !== 'string')).toHaveLength(1)
    expect(join(segments)).toBe(text)
  })
})
