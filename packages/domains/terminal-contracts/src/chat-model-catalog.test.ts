/**
 * What the model and effort pickers offer: the list `chat.getModels` serves
 * (Claude: the fixed list; Codex: what its CLI's `model/list` reported, none
 * before Codex ran once) — never a list hardcoded in the UI for Codex.
 */
import { describe, expect, test } from 'vitest'
import {
  type ChatModelInfo,
  chatModelsView,
  isValidModelForMode,
  modelsForMode,
  nearestOfferedEffort
} from './chat-model-catalog'

const CODEX: ChatModelInfo[] = [
  {
    id: 'gpt-6-luna',
    label: 'GPT-6 Luna',
    supportsEffort: true,
    isDefault: true,
    efforts: [
      { id: 'low', label: 'Low' },
      { id: 'medium', label: 'Medium' },
      { id: 'ultra', label: 'Ultra', description: 'Most reasoning' }
    ],
    defaultEffort: 'medium'
  },
  { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', supportsEffort: false }
]

describe('chat models', () => {
  test('effortChoices: the levels /effort takes on a model, the ones its check uses', () => {
    const codex = chatModelsView('codex-chat', CODEX)
    expect(codex.effortChoices('gpt-6-luna')).toEqual(['low', 'medium', 'ultra'])
    expect(codex.effortChoices('gpt-6.1-sol')).toEqual([])
    expect(codex.effortChoices(null)).toEqual([])
    expect(chatModelsView('codex-chat', []).effortChoices('gpt-6-luna')).toEqual([])
    expect(chatModelsView('claude-chat', undefined).effortChoices('opus')).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
      'max'
    ])
  })

  test('Codex: the served models, their own effort levels', () => {
    const v = chatModelsView('codex-chat', CODEX)
    expect(v.unlisted).toBe(false)
    expect(v.models.map((m) => m.id)).toEqual(['gpt-6-luna', 'gpt-6.1-sol'])
    expect(v.supportsEffort('gpt-6-luna')).toBe(true)
    expect(v.supportsEffort('gpt-6.1-sol')).toBe(false)
    expect(v.effortLevels('gpt-6-luna')?.map((l) => l.id)).toEqual(['low', 'medium', 'ultra'])
    expect(v.label('gpt-6-luna')).toBe('GPT-6 Luna')
  })

  test('Codex before its first run: nothing listed, no effort picker, no hardcoded list', () => {
    for (const served of [[], undefined]) {
      const v = chatModelsView('codex-chat', served)
      expect(v.unlisted).toBe(true)
      expect(v.models).toEqual([])
      expect(v.supportsEffort('gpt-5.5')).toBe(false)
    }
  })

  test('a model the list does not have (an older choice): no effort levels to offer', () => {
    const v = chatModelsView('codex-chat', CODEX)
    expect(v.supportsEffort('gpt-5.5')).toBe(false)
    expect(v.label('gpt-5.5')).toBe('gpt-5.5')
  })

  test('Claude: the fixed list until served, and its own effort levels (the pill default)', () => {
    const v = chatModelsView('claude-chat', undefined)
    expect(v.unlisted).toBe(false)
    expect(v.models.map((m) => m.id)).toEqual(['opus', 'sonnet', 'haiku'])
    expect(v.supportsEffort('opus')).toBe(true)
    expect(v.supportsEffort('haiku')).toBe(false)
    expect(v.effortLevels('opus')).toBeUndefined()
  })

  test("/effort on Codex: the model's own levels; a model with none (or none listed) refuses", () => {
    const v = chatModelsView('codex-chat', CODEX)
    expect(v.effortCommand('gpt-6-luna', 'ULTRA')).toEqual({ ok: true, level: 'ultra' })
    expect(v.effortCommand('gpt-6-luna', 'max')).toEqual({
      ok: false,
      message: 'Invalid effort level "max". Use: low, medium, ultra'
    })
    // Claude's levels are never a fallback for a Codex model.
    for (const level of ['low', 'high', 'max']) {
      expect(v.effortCommand('gpt-6.1-sol', level)).toEqual({
        ok: false,
        message: 'GPT-6.1 Sol has no effort levels.'
      })
    }
    expect(v.effortCommand('gpt-5.5', 'low')).toEqual({
      ok: false,
      message: 'gpt-5.5 has no effort levels.'
    })
    expect(chatModelsView('codex-chat', []).effortCommand('', 'low')).toEqual({
      ok: false,
      message: 'No effort levels yet: Codex lists its models once it has started.'
    })
  })

  test("/effort on Claude: Claude's levels", () => {
    const v = chatModelsView('claude-chat', undefined)
    expect(v.effortCommand('opus', 'MAX')).toEqual({ ok: true, level: 'max' })
    expect(v.effortCommand('opus', 'turbo')).toEqual({
      ok: false,
      message: 'Invalid effort level "turbo". Use: low, medium, high, xhigh, max'
    })
  })

  test('the app keeps no Codex or Antigravity list: models are only what the CLI lists', () => {
    expect(modelsForMode('codex-chat')).toEqual([])
    expect(isValidModelForMode('codex-chat', 'gpt-5.5')).toBe(false)
    expect(modelsForMode('antigravity-chat')).toEqual([])
    expect(chatModelsView('antigravity-chat', []).unlisted).toBe(true)
    expect(chatModelsView('antigravity-chat', []).effortCommand('', 'low')).toEqual({
      ok: false,
      message: 'No effort levels yet: Antigravity lists its models once it has started.'
    })
    expect(modelsForMode('claude-chat').map((m) => m.id)).toEqual(['opus', 'sonnet', 'haiku'])
  })
})

describe('nearestOfferedEffort: the level a model runs for a chosen effort', () => {
  const luna = ['low', 'medium', 'high', 'xhigh', 'max']
  test('an offered level stays as is', () => {
    expect(nearestOfferedEffort('high', luna)).toBe('high')
  })
  test('a level the model lacks steps down to the nearest it offers', () => {
    expect(nearestOfferedEffort('ultra', luna)).toBe('max')
    expect(nearestOfferedEffort('ultra', ['low', 'xhigh'])).toBe('xhigh')
    expect(nearestOfferedEffort('high', ['low', 'xhigh'])).toBe('low')
  })
  test('nothing lower offered: the lowest level the model offers', () => {
    expect(nearestOfferedEffort('minimal', luna)).toBe('low')
  })
  test('an effort outside the known order steps nowhere', () => {
    expect(nearestOfferedEffort('banana', luna)).toBeUndefined()
    expect(nearestOfferedEffort('high', [])).toBeUndefined()
  })
})
