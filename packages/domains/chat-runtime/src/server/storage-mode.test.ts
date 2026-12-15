import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { chatModeSqlPredicate, isChatSupported } from '@slayzone/terminal-contracts'
import { chatStorageMode, chatStorageModeSql, terminalStorageAgentId } from './storage-mode'

const MODES = [
  'claude-code',
  'claude-chat',
  'codex',
  'codex-chat',
  'gemini',
  'ccs-work',
  'ccs-my_Profile-2',
  'ccschat-work',
  'ccs-',
  'ccs-1x',
  'ccs-a b',
  'ccs-a.b',
  'ccschat-1x',
  'ccschat-',
  'ccschat-a.b',
  'ccschat-Work_2-x'
]

describe('chat storage mode', () => {
  it('a CCS profile terminal agent stores as that profile chat, and back', () => {
    expect(chatStorageMode('ccs-work')).toBe('ccschat-work')
    expect(terminalStorageAgentId('ccschat-work')).toBe('ccs-work')
    expect(chatStorageMode('claude-code')).toBe('claude-chat')
    expect(terminalStorageAgentId('codex-chat')).toBe('codex')
    // Not a profile name: kept as is.
    for (const m of ['ccs-', 'ccs-1x', 'ccs-a b', 'gemini']) expect(chatStorageMode(m)).toBe(m)
  })

  it('the SQL form agrees with the function on every mode', () => {
    const db = new Database(':memory:')
    const sql = db.prepare(`SELECT ${chatStorageModeSql('x')} AS m FROM (SELECT ? AS x)`)
    for (const mode of MODES)
      expect((sql.get(mode) as { m: string }).m, mode).toBe(chatStorageMode(mode))
    db.close()
  })
})

describe('chat mode SQL predicate', () => {
  it('agrees with isChatSupported on every mode', () => {
    const db = new Database(':memory:')
    const sql = db.prepare(`SELECT ${chatModeSqlPredicate('x')} AS c FROM (SELECT ? AS x)`)
    for (const mode of MODES)
      expect(Boolean((sql.get(mode) as { c: number }).c), mode).toBe(isChatSupported(mode))
    db.close()
  })
})
