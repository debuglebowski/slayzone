import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { chatModesForMode, type AgentEvent } from '@slayzone/terminal-contracts'
import type { ChatDriverContext } from '../types'
import { AntigravityChatSession } from './antigravity-chat-session'

interface AcpSurface {
  cliVersion: string
  protocolVersion: number
  clientRequests: string[]
  clientNotifications: string[]
  serverRequests: string[]
  sessionUpdates: string[]
  permissionOptionKinds: string[]
  configOptionIds: string[]
  modeIds: string[]
}

const SURFACE_PATH = resolve(
  __dirname,
  '../../../../../../shared/test-utils/fake-antigravity/acp-protocol-surface.json'
)
const DRIVER_PATH = resolve(__dirname, 'antigravity-chat-session.ts')

const surface = JSON.parse(readFileSync(SURFACE_PATH, 'utf8')) as AcpSurface
const driverSource = readFileSync(DRIVER_PATH, 'utf8')

const INTENTIONALLY_IGNORED_UPDATES = new Set(['session_info_update'])
const HISTORY_ONLY_UPDATES = new Set(['user_message_chunk'])

describe('Antigravity ACP protocol drift guard', () => {
  it('references every pinned client request and notification in the driver', () => {
    for (const method of [...surface.clientRequests, ...surface.clientNotifications]) {
      expect(driverSource, `missing ACP method ${method}`).toContain(`'${method}'`)
    }
  })

  it('handles or explicitly classifies every pinned server request and sessionUpdate', () => {
    for (const method of surface.serverRequests) {
      expect(driverSource, `missing server request ${method}`).toContain(`'${method}'`)
    }
    for (const update of surface.sessionUpdates) {
      expect(driverSource, `missing sessionUpdate case ${update}`).toContain(`case '${update}':`)
      if (INTENTIONALLY_IGNORED_UPDATES.has(update)) continue
      if (HISTORY_ONLY_UPDATES.has(update)) continue
      expect(driverSource).toContain(`case '${update}':`)
    }
  })

  it('covers every pinned permissionOptionKind, configOptionId, and modeId', () => {
    for (const kind of surface.permissionOptionKinds) {
      expect(driverSource, `missing permission option kind ${kind}`).toContain(`'${kind}'`)
    }
    for (const id of surface.configOptionIds) {
      expect(driverSource, `missing configOption id ${id}`).toContain(`'${id}'`)
    }
    expect([...surface.modeIds].sort()).toEqual([...chatModesForMode('antigravity-chat')].sort())
  })

  it('exercises live sessionUpdates and permission request against AntigravityChatSession', async () => {
    const driver = new AntigravityChatSession()
    const written: Array<Record<string, unknown>> = []
    const events: AgentEvent[] = []
    const ctx: ChatDriverContext = {
      cwd: '/repo',
      sessionId: 'drift-1',
      resume: false,
      providerFlags: [],
      chatModel: null,
      chatEffort: null,
      chatMode: 'default',
      chatCollaboration: null,
      chatFastMode: false,
      write: (line) => written.push(JSON.parse(line) as Record<string, unknown>),
      emit: (e) => events.push(e)
    }
    const send = (msg: Record<string, unknown>) => driver.handleLine(JSON.stringify(msg))
    const flush = () => new Promise<void>((r) => setTimeout(r, 10))

    void driver.start(ctx)
    send({
      jsonrpc: '2.0',
      id: 1,
      result: {
        protocolVersion: surface.protocolVersion,
        agentInfo: { version: surface.cliVersion }
      }
    })
    await flush()
    send({
      jsonrpc: '2.0',
      id: 2,
      result: {
        sessionId: 'drift-sess',
        models: { currentModelId: 'm1-high', availableModels: [{ modelId: 'm1-high' }] },
        configOptions: [
          { id: 'model', currentValue: 'm1', options: [{ value: 'm1', name: 'M1' }] },
          { id: 'thought_level', currentValue: 'high', options: [{ value: 'high', name: 'High' }] },
          { id: 'mode', currentValue: 'default', options: [] }
        ]
      }
    })
    await flush()

    for (const update of surface.sessionUpdates) {
      if (HISTORY_ONLY_UPDATES.has(update)) continue
      const payload: Record<string, unknown> =
        update === 'available_commands_update'
          ? {
              sessionUpdate: update,
              availableCommands: [{ name: 'compact', description: 'Compact' }]
            }
          : update === 'config_option_update'
            ? {
                sessionUpdate: update,
                configOptions: [{ id: 'thought_level', currentValue: 'low', options: [] }]
              }
            : update === 'current_mode_update'
              ? { sessionUpdate: update, currentModeId: 'plan' }
              : update === 'agent_thought_chunk' || update === 'agent_message_chunk'
                ? { sessionUpdate: update, messageId: update, content: { type: 'text', text: 'x' } }
                : update === 'tool_call'
                  ? {
                      sessionUpdate: update,
                      toolCallId: 'tc-drift',
                      name: 'read_file',
                      rawInput: { Path: '/a' }
                    }
                  : update === 'tool_call_update'
                    ? {
                        sessionUpdate: update,
                        toolCallId: 'tc-drift',
                        status: 'completed',
                        rawOutput: 'ok'
                      }
                    : update === 'plan'
                      ? {
                          sessionUpdate: update,
                          entries: [{ content: 'Do it', status: 'pending' }]
                        }
                      : update === 'usage_update'
                        ? { sessionUpdate: update, used: 10, size: 100 }
                        : { sessionUpdate: update }
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId: 'drift-sess', update: payload }
      })
    }

    send({
      jsonrpc: '2.0',
      id: 'perm-drift',
      method: 'session/request_permission',
      params: {
        sessionId: 'drift-sess',
        toolCall: { toolCallId: 'tc-perm', name: 'run_command', rawInput: { CommandLine: 'ls' } },
        options: surface.permissionOptionKinds.map((kind) => ({
          optionId: kind,
          name: kind,
          kind
        }))
      }
    })

    const kinds = new Set(events.map((e) => e.kind))
    expect(kinds.has('cli-command-details')).toBe(true)
    expect(kinds.has('cli-effort')).toBe(true)
    expect(kinds.has('permission-mode-changed')).toBe(true)
    expect(kinds.has('stream-block-delta')).toBe(true)
    expect(kinds.has('tool-call')).toBe(true)
    expect(kinds.has('tool-result')).toBe(true)
    expect(kinds.has('agent-plan')).toBe(true)
    expect(kinds.has('context-usage')).toBe(true)
    expect(kinds.has('permission-request')).toBe(true)

    driver.dispose()
  })
})
