import { render, screen, userEvent } from '@testing-library/react-native'
import { CORE_VOICE_MODELS, type VoiceModelsSnapshot } from '@slayzone/voice/shared'
import type { PhoneVoiceMode } from './hooks'
import { VoiceModeButton, VoiceStatusBanner, voiceStatusLine } from './VoiceModeButton'

jest.mock('./hooks', () => ({}))

const snapshot = (state: 'absent' | 'installed'): VoiceModelsSnapshot =>
  Object.fromEntries(CORE_VOICE_MODELS.map((m) => [m.id, { state }]))

function voiceMode(fields: Partial<PhoneVoiceMode> = {}): PhoneVoiceMode {
  return {
    supported: true,
    available: true,
    enabled: false,
    toggle: jest.fn(),
    status: null,
    endKeyword: 'over',
    models: {
      supported: true,
      snapshot: snapshot('installed'),
      install: jest.fn(),
      cancel: jest.fn(),
      remove: jest.fn(async () => undefined)
    },
    ...fields
  }
}

describe('the composer mic', () => {
  it('turns conversation mode on when the speech models are on the phone', async () => {
    const voice = voiceMode()
    await render(<VoiceModeButton voice={voice} endKeyword="over" floating={false} />)
    await userEvent.setup().press(screen.getByLabelText('Turn conversation mode on'))
    expect(voice.toggle).toHaveBeenCalledTimes(1)
  })

  it('offers the download instead while they are missing (never opens the mic)', async () => {
    const voice = voiceMode({ available: false })
    voice.models.snapshot = snapshot('absent')
    const onOpenSettings = jest.fn()
    const user = userEvent.setup()
    await render(
      <VoiceModeButton
        voice={voice}
        endKeyword="over"
        floating={false}
        onOpenSettings={onOpenSettings}
      />
    )
    await user.press(screen.getByLabelText('Set up conversation mode'))
    expect(voice.toggle).not.toHaveBeenCalled()
    await user.press(await screen.findByTestId('voice-setup-download'))
    expect((voice.models.install as jest.Mock).mock.calls.map(([id]) => id)).toEqual(
      CORE_VOICE_MODELS.map((m) => m.id)
    )
    await user.press(screen.getByText('Voice settings'))
    expect(onOpenSettings).toHaveBeenCalled()
  })
})

describe('the status line', () => {
  it('says what the session does, with what it heard so far', () => {
    expect(voiceStatusLine(false, null, 'over')).toBeNull()
    expect(voiceStatusLine(true, null, 'over')).toMatch(/^Starting voice/)
    expect(
      voiceStatusLine(
        true,
        { phase: 'error', error: 'Microphone access is off.', loop: null, engine: null },
        'over'
      )
    ).toBe('Voice off: Microphone access is off.')
    expect(
      voiceStatusLine(
        true,
        {
          phase: 'running',
          error: null,
          engine: null,
          loop: { activity: 'user-turn', buffer: 'fix the test' } as never
        },
        'over'
      )
    ).toBe('Hearing you — “fix the test” · end with “over”')
  })

  it('Stop turns conversation mode off', async () => {
    const voice = voiceMode({ enabled: true })
    await render(<VoiceStatusBanner voice={voice} endKeyword="over" />)
    await userEvent.setup().press(screen.getByLabelText('Turn conversation mode off'))
    expect(voice.toggle).toHaveBeenCalled()
  })
})
