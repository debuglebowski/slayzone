import { describe, expect, it } from 'vitest'
import { escapeSlack, slackLink, slackToPlain } from './markup'

describe('slackToPlain', () => {
  it('turns markup into plain text', async () => {
    const names: Record<string, string> = { U1: 'sara' }
    const text = await slackToPlain(
      'ask <@U1> and <@U2|max> in <#C1|general>, <!here>: see <https://x.io/a|the doc> or <https://y.io> &amp; 1 &lt; 2',
      async (id) => names[id]
    )
    expect(text).toBe(
      'ask @sara and @max in #general, @here: see the doc (https://x.io/a) or https://y.io & 1 < 2'
    )
  })

  it('keeps the id when a name lookup fails', async () => {
    expect(
      await slackToPlain('hi <@U9>', async () => {
        throw new Error('nope')
      })
    ).toBe('hi @U9')
  })
})

describe('escapeSlack / slackLink', () => {
  it('escapes', () => {
    expect(escapeSlack('a <b> & c')).toBe('a &lt;b&gt; &amp; c')
    expect(slackLink('https://x', 'a|b <c>')).toBe('<https://x|a¦b &lt;c&gt;>')
  })
})
