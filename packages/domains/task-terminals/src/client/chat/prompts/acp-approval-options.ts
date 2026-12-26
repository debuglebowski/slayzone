/**
 * ACP (`agy acp`) permission prompt builder. Maps `permissionSuggestions.acpOptions`
 * directly onto prompt rows while keeping tool-specific titles/questions so
 * `ToolPreview` renders Bash commands, Edit diffs, and Write previews unchanged.
 *
 * @module chat/prompts/acp-approval-options
 */
import type { PermissionDecision, PermissionRequestEvent } from '@slayzone/terminal-contracts'
import {
  basename,
  type PermissionView,
  type PermissionViewCtx,
  type PromptOption
} from './prompt-options'

export interface AcpPermissionOption {
  optionId: string
  name: string
  kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always' | string
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined
}

export function acpOptionsOf(req: PermissionRequestEvent): AcpPermissionOption[] | null {
  if (!isRecord(req.permissionSuggestions)) return null
  const raw = req.permissionSuggestions.acpOptions
  if (!Array.isArray(raw)) return null
  const options: AcpPermissionOption[] = []
  for (const item of raw) {
    if (!isRecord(item)) continue
    if (typeof item.optionId !== 'string' || typeof item.name !== 'string') continue
    options.push({
      optionId: item.optionId,
      name: item.name,
      kind: typeof item.kind === 'string' ? item.kind : 'allow_once'
    })
  }
  return options.length > 0 ? options : null
}

/** True when a `permission-request` came from an ACP provider (carries `acpOptions`). */
export function isAcpApproval(req: PermissionRequestEvent): boolean {
  return acpOptionsOf(req) !== null
}

function decisionForAcpOption(option: AcpPermissionOption): PermissionDecision {
  switch (option.kind) {
    case 'allow_always':
      return { behavior: 'allow', scope: 'session' }
    case 'reject_once':
    case 'reject_always':
      return { behavior: 'deny', message: '' }
    default:
      return { behavior: 'allow' }
  }
}

export function buildAcpApprovalView(
  req: PermissionRequestEvent,
  _ctx: PermissionViewCtx
): PermissionView {
  const acpOptions = acpOptionsOf(req) ?? []
  const options: PromptOption[] = acpOptions.map((opt) => ({
    id: opt.optionId,
    label: opt.name,
    decision: decisionForAcpOption(opt)
  }))

  const input = isRecord(req.input) ? req.input : {}
  const filePath = str(input.file_path) ?? str(input.notebook_path)
  const fileName = filePath ? basename(filePath) : undefined

  const view: PermissionView = {
    title: 'Tool use',
    question: 'Do you want to proceed?',
    options,
    defaultIndex: 0,
    canAmend: false,
    footer: 'Esc to cancel',
    ...(req.decisionReason ? { decisionReason: req.decisionReason } : {})
  }

  switch (req.toolName) {
    case 'Bash':
      view.title = 'Run command'
      view.question = 'Do you want to run this command?'
      break
    case 'Edit':
    case 'MultiEdit':
      view.title = 'Edit file'
      if (fileName) {
        view.subtitle = fileName
        view.question = `Do you want to make this edit to ${fileName}?`
      }
      break
    case 'Write':
      view.title = 'Create file'
      if (fileName) {
        view.subtitle = fileName
        view.question = `Do you want to create ${fileName}?`
      }
      break
    case 'WebFetch':
      view.title = 'Fetch URL'
      view.question = 'Do you want to fetch this URL?'
      break
    default:
      if (req.description) view.subtitle = req.description
      else view.subtitle = req.displayName ?? req.toolName
      break
  }

  return view
}
