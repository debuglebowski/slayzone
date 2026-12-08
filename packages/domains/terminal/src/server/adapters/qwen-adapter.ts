import { detectTuiPrompt, stripTerminalControl, terminalLines } from './tui-text'
import {
  type ActivityState,
  type DoctorBinaryRequirement,
  defaultEncodeSubmit,
  type ErrorInfo,
  type PromptInfo,
  type TerminalAdapter
} from './types'

/** The braille frames Qwen's busy indicator cycles through. */
const SPINNER_FRAMES = new Set(['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'])

const SESSION_MISSING = /No conversation found with session ID:/
const AUTH_PROBLEM = /authentication failed|not authenticated|please\b[^\r\n]{0,40}?\blog\s?in\b/i
const THROTTLED = /\b429\b|too many requests|rate.?limit|quota exceeded/i
const ERROR_LINE = /^error:(.*)$/im

/** Escape-free text with the leading blank space removed. */
function visibleText(data: string): string {
  return stripTerminalControl(data).trimStart()
}

/**
 * Qwen Code (`qwen`), Alibaba's fork of Claude Code.
 *
 * Being a fork, it keeps Claude Code's session flags: `--session-id <uuid>`
 * starts a new session and `--resume <uuid>` reopens one. The launch config
 * relies on that — revisit it if Qwen ever diverges.
 */
export class QwenAdapter implements TerminalAdapter {
  readonly mode = 'qwen-code' as const
  readonly idleTimeoutMs = null

  encodeSubmit = defaultEncodeSubmit

  readonly doctorRequirements: readonly DoctorBinaryRequirement[] = [
    {
      binary: 'qwen',
      check: 'Binary found',
      fix: 'Install qwen-code (e.g. npm install -g @qwen-code/qwen-code)'
    }
  ]

  detectActivity(data: string, _current: ActivityState): ActivityState | null {
    const spinning = terminalLines(visibleText(data)).some((line) =>
      SPINNER_FRAMES.has(line.trimStart().charAt(0))
    )
    return spinning ? 'working' : null
  }

  detectError(data: string): ErrorInfo | null {
    const text = visibleText(data)
    if (SESSION_MISSING.test(text)) {
      return { code: 'SESSION_NOT_FOUND', message: 'Session not found', recoverable: false }
    }
    if (AUTH_PROBLEM.test(text)) {
      return {
        code: 'NOT_AUTHENTICATED',
        message: 'Not authenticated — run `qwen` once to log in',
        recoverable: false
      }
    }
    if (THROTTLED.test(text)) {
      return { code: 'RATE_LIMIT', message: 'API rate limit exceeded', recoverable: true }
    }
    const errorLine = ERROR_LINE.exec(text)
    if (errorLine) {
      return { code: 'CLI_ERROR', message: errorLine[1].trim(), recoverable: true }
    }
    return null
  }

  detectPrompt(data: string): PromptInfo | null {
    return detectTuiPrompt(data, visibleText(data))
  }
}
