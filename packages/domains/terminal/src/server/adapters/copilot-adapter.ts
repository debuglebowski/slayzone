import { detectTuiPrompt, stripTerminalControl } from './tui-text'
import {
  type ActivityState,
  type DoctorBinaryRequirement,
  defaultEncodeSubmit,
  type ErrorInfo,
  type PromptInfo,
  type TerminalAdapter
} from './types'

interface ErrorRule {
  matches: (text: string) => RegExpMatchArray | null
  build: (match: RegExpMatchArray) => ErrorInfo
}

function fixed(pattern: RegExp, code: string, message: string, recoverable: boolean): ErrorRule {
  return {
    matches: (text) => text.match(pattern),
    build: () => ({ code, message, recoverable })
  }
}

/** Ordered: the first rule that matches decides. */
const COPILOT_ERROR_RULES: readonly ErrorRule[] = [
  // `--resume <id>` with an id Copilot no longer has on disk.
  fixed(
    /no saved session found with id|no conversation found with (?:session )?id|\bsession\s+\S+\s+not found/i,
    'SESSION_NOT_FOUND',
    'Session not found',
    false
  ),
  fixed(
    /not authenticated|authentication failed|please run\W{0,2}copilot login|login required|unable to authenticate/i,
    'AUTH_ERROR',
    'Authentication failed',
    false
  ),
  fixed(
    /\b429\b|too many requests|rate limit|quota exceeded/i,
    'RATE_LIMIT',
    'Rate limit exceeded',
    true
  ),
  {
    matches: (text) => text.match(/\bERROR:[ \t]*([^\r\n]*\S)/i),
    build: (match) => ({ code: 'CLI_ERROR', message: match[1].trim(), recoverable: true })
  }
]

/**
 * GitHub Copilot CLI (`copilot`), a full-screen TUI.
 *
 * Its constant redraws make output a poor activity signal, so this adapter
 * never reports activity from output: a submitted prompt flips the task to
 * running (pty-manager's input transition) and a short idle timeout flips it
 * back once the screen goes quiet.
 */
export class CopilotAdapter implements TerminalAdapter {
  readonly mode = 'copilot' as const
  readonly idleTimeoutMs = 2500

  encodeSubmit = defaultEncodeSubmit

  readonly doctorRequirements: readonly DoctorBinaryRequirement[] = [
    {
      binary: 'copilot',
      check: 'Binary found',
      fix: 'Install GitHub Copilot CLI from https://docs.github.com/copilot/how-tos/copilot-cli'
    }
  ]

  detectActivity(_data: string, _current: ActivityState): ActivityState | null {
    return null
  }

  detectError(data: string): ErrorInfo | null {
    const text = stripTerminalControl(data)
    for (const rule of COPILOT_ERROR_RULES) {
      const match = rule.matches(text)
      if (match) return rule.build(match)
    }
    return null
  }

  detectPrompt(data: string): PromptInfo | null {
    return detectTuiPrompt(data, stripTerminalControl(data))
  }
}
