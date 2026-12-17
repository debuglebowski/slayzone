import { describe, expect, it } from 'vitest'
import { auditedHubCall, isReadOnlyGh } from './hub-audit'

describe('read-only gh commands', () => {
  it.each([
    [['--version']],
    [['auth', 'status']],
    [['pr', 'view', '12', '--json', 'title']],
    [['pr', 'list', '--json', 'number']],
    [['pr', 'checks', '12']],
    [['pr', 'diff', '12']],
    [['repo', 'view', '--json', 'owner,name']],
    [['api', 'user', '--jq', '.login']],
    [['api', 'repos/{owner}/{repo}/pulls/1/comments', '--jq', '.']],
    [['api', 'repos/o/r/compare/a...b', '-H', 'Accept: application/vnd.github.v3.diff']],
    [['api', '-X', 'GET', 'search/issues', '-f', 'q=is:pr']],
    [['api', '--method=get', 'search/issues', '-F', 'per_page=5']],
    [
      [
        'api',
        'graphql',
        '-f',
        'query=query($owner:String!){ repository(owner:$owner){ id } }',
        '-f',
        'owner=o'
      ]
    ],
    [['api', 'graphql', '--hostname', 'ghe.example', '-f', 'query={ viewer { login } }']],
    [['api', 'graphql', '--raw-field', 'query=  # a comment\n{ viewer { login } }']]
  ])('%j is a read', (args) => {
    expect(isReadOnlyGh(args)).toBe(true)
  })

  it.each([
    [['pr', 'create', '--title', 't']],
    [['pr', 'comment', '1', '--body', 'x']],
    [['pr', 'merge', '1']],
    [['pr', 'ready', '1']],
    [['pr', 'update-branch', '1']],
    [['repo', 'clone', 'o/r']],
    [['auth', 'login']],
    [['api', '--method', 'POST', 'repos/o/r/pulls/1/reviews', '--input', '-']],
    [['api', 'repos/o/r/issues/comments/1', '-X', 'PATCH', '-f', 'body=x']],
    // Fields without an explicit GET make gh send a POST.
    [['api', 'repos/o/r/issues', '-f', 'title=x']],
    [['api', 'repos/o/r', '--input', 'file.json']],
    [['api', 'graphql', '-f', 'query=mutation { addStar(input:{}) { clientMutationId } }']],
    [['api', 'graphql', '-F', 'query=@query.graphql']],
    [['api', 'graphql', '-f', 'owner=o']],
    [['api', '-XDELETE', 'repos/o/r']],
    [[]],
    [['--help']]
  ])('%j is audited on its own', (args) => {
    expect(isReadOnlyGh(args)).toBe(false)
  })

  it('marks a read gh call for aggregation and leaves a write as one line', () => {
    expect(auditedHubCall('gh.exec', { args: ['pr', 'view', '1'], cwd: '/r' })).toEqual({
      event: 'computer.gh',
      detail: { method: 'gh.exec', subcommand: 'pr view' },
      aggregate: true
    })
    expect(auditedHubCall('gh.account', { args: ['api', 'graphql', '-f', 'query={ a }'] })).toEqual(
      {
        event: 'computer.gh',
        detail: { method: 'gh.account', subcommand: 'api graphql' },
        aggregate: true
      }
    )
    expect(auditedHubCall('gh.exec', { args: ['pr', 'merge', '1'], cwd: '/r' })).toEqual({
      event: 'computer.gh',
      detail: { method: 'gh.exec', subcommand: 'pr merge' }
    })
  })
})
