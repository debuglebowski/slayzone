import { describe, expect, it } from 'vitest'
import { parseSlackCommand, stripLeadingMentions } from './commands'

describe('parseSlackCommand', () => {
  it('reads help', () => {
    expect(parseSlackCommand('')).toEqual({ kind: 'help' })
    expect(parseSlackCommand('  HELP ')).toEqual({ kind: 'help' })
  })

  it('reads a capture: first line title, the rest description', () => {
    expect(parseSlackCommand('Fix the login\nIt fails on Safari\n\nsee logs')).toEqual({
      kind: 'capture',
      title: 'Fix the login',
      description: 'It fails on Safari\n\nsee logs',
      project: undefined
    })
  })

  it('reads a project, bare or quoted', () => {
    expect(parseSlackCommand('-p SlayZone Fix it')).toMatchObject({
      kind: 'capture',
      project: 'SlayZone',
      title: 'Fix it'
    })
    expect(parseSlackCommand('--project "SlayZone Deploy" Bump hub')).toMatchObject({
      kind: 'capture',
      project: 'SlayZone Deploy',
      title: 'Bump hub'
    })
    expect(parseSlackCommand('run -p “Normain Ops” check the alerts')).toEqual({
      kind: 'run',
      project: 'Normain Ops',
      instruction: 'check the alerts'
    })
  })

  it('reads run', () => {
    expect(parseSlackCommand('run summarize this thread')).toEqual({
      kind: 'run',
      instruction: 'summarize this thread',
      project: undefined
    })
    expect(parseSlackCommand('RUN\nmulti\nline')).toEqual({
      kind: 'run',
      instruction: 'multi\nline',
      project: undefined
    })
  })

  it('a title that merely starts with "run" letters is a capture', () => {
    expect(parseSlackCommand('running tests is slow')).toMatchObject({
      kind: 'capture',
      title: 'running tests is slow'
    })
  })

  it('reads link and unlink', () => {
    expect(parseSlackCommand('link SlayZone Deploy')).toEqual({
      kind: 'link',
      project: 'SlayZone Deploy'
    })
    expect(parseSlackCommand('link "Normain Ops"')).toEqual({
      kind: 'link',
      project: 'Normain Ops'
    })
    expect(parseSlackCommand('UNLINK')).toEqual({ kind: 'unlink' })
    expect(parseSlackCommand('link')).toMatchObject({ kind: 'invalid' })
    expect(parseSlackCommand('linked list bug')).toMatchObject({
      kind: 'capture',
      title: 'linked list bug'
    })
  })

  it('refuses incomplete commands', () => {
    expect(parseSlackCommand('run')).toMatchObject({ kind: 'invalid' })
    expect(parseSlackCommand('run -p X')).toMatchObject({ kind: 'invalid' })
    expect(parseSlackCommand('-p "" title')).toMatchObject({ kind: 'invalid' })
    expect(parseSlackCommand('-p Foo')).toMatchObject({ kind: 'invalid' })
  })
})

describe('stripLeadingMentions', () => {
  it('drops the bot mention(s) in front only', () => {
    expect(stripLeadingMentions('<@U01BOT> run do <@U02> stuff')).toBe('run do <@U02> stuff')
    expect(stripLeadingMentions(' <@U01BOT|slayzone>  <@U01BOT> hi')).toBe('hi')
  })
})
