import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native'
import {
  type VoiceModelFile,
  VoiceModelManager,
  type VoiceModelStorage,
  type VoiceSettings,
  DEFAULT_VOICE_SETTINGS
} from '@slayzone/voice/shared'
import { watchAlerts } from '../ui-kit/testing-confirm'
import { VoiceSettingsScreen } from './VoiceSettingsScreen'

// The native engine: present (this build has voice) unless a test takes it away.
const mockNative: { module: object | null } = { module: {} }
jest.mock('../../modules/slayzone-voice', () => ({
  get SlayzoneVoice() {
    return mockNative.module
  }
}))

/** Downloads the test finishes by hand; installed = the files it holds. */
class FakeStorage implements VoiceModelStorage {
  installed = new Set<string>()
  pending = new Map<
    string,
    { resolve: () => void; reject: (e: Error) => void; progress: (n: number) => void }
  >()
  isInstalled = async (file: VoiceModelFile) => this.installed.has(file.installed)
  install = (
    file: VoiceModelFile,
    opts: { signal: AbortSignal; onProgress: (received: number) => void }
  ) =>
    new Promise<void>((resolve, reject) => {
      opts.signal.addEventListener('abort', () => {
        const err = new Error('aborted')
        err.name = 'AbortError'
        this.pending.delete(file.installed)
        reject(err)
      })
      this.pending.set(file.installed, {
        resolve: () => {
          this.installed.add(file.installed)
          this.pending.delete(file.installed)
          resolve()
        },
        reject,
        progress: opts.onProgress
      })
    })
  remove = async (file: VoiceModelFile) => {
    this.installed.delete(file.installed)
  }
  /** Finish every download started so far, one at a time (files install in order). */
  async finishAll() {
    for (let i = 0; i < 10 && this.pending.size > 0; i++) {
      await act(async () => {
        for (const p of [...this.pending.values()]) p.resolve()
      })
    }
  }
}

let mockStorage = new FakeStorage()
let mockManager = new VoiceModelManager(mockStorage)
jest.mock('./model-storage', () => ({ phoneVoiceModels: () => mockManager }))
jest.mock('./engine', () => ({ resetPhoneVoiceEngine: jest.fn() }))
jest.mock('./session', () => ({ PhoneVoiceSession: jest.fn() }))

const mockPrefs: { settings: VoiceSettings; key: string | null } = {
  settings: { ...DEFAULT_VOICE_SETTINGS },
  key: null
}
jest.mock('./voice-prefs', () => ({
  readVoiceSettings: () => mockPrefs.settings,
  saveVoiceSettings: (patch: Partial<VoiceSettings>) => {
    mockPrefs.settings = { ...mockPrefs.settings, ...patch }
    return mockPrefs.settings
  },
  subscribeVoiceSettings: () => () => undefined,
  readCloudKeys: async () => (mockPrefs.key ? { elevenlabs: mockPrefs.key } : {}),
  setCloudKey: async (_provider: string, key: string) => {
    mockPrefs.key = key.trim() || null
  }
}))

beforeEach(() => {
  mockNative.module = {}
  mockStorage = new FakeStorage()
  mockManager = new VoiceModelManager(mockStorage)
  mockPrefs.settings = { ...DEFAULT_VOICE_SETTINGS }
  mockPrefs.key = null
})

describe('Settings → Voice', () => {
  it('says so in a build without the voice engine', async () => {
    mockNative.module = null
    await render(<VoiceSettingsScreen />)
    expect(screen.getByTestId('voice-unsupported')).toBeTruthy()
    expect(screen.queryByTestId('voice-download-core')).toBeNull()
  })

  it('downloads both speech models with progress, then offers Delete', async () => {
    const user = userEvent.setup()
    await render(<VoiceSettingsScreen />)
    const download = await screen.findByTestId('voice-download-core')
    await user.press(download)

    // The VAD downloads first: its row shows the progress.
    await waitFor(() => expect(mockStorage.pending.size).toBeGreaterThan(0))
    const [first] = [...mockStorage.pending.values()]
    await act(async () => first?.progress(100_000))
    expect(screen.getAllByText(/Downloading…/).length).toBeGreaterThan(0)

    await mockStorage.finishAll()
    await waitFor(() => expect(screen.queryByTestId('voice-download-core')).toBeNull())
    expect(screen.getByText(/^Installed\./)).toBeTruthy()
    expect(screen.getByLabelText('Delete Silero VAD')).toBeTruthy()
    expect(screen.getByLabelText('Delete Parakeet TDT 0.6B v3 (int8)')).toBeTruthy()
  })

  it('cancels a download, leaving the model absent', async () => {
    const user = userEvent.setup()
    await render(<VoiceSettingsScreen />)
    await user.press(await screen.findByLabelText('Download Silero VAD'))
    await user.press(await screen.findByLabelText('Cancel downloading Silero VAD'))
    await waitFor(() => expect(screen.getByLabelText('Download Silero VAD')).toBeTruthy())
    expect(mockStorage.installed.size).toBe(0)
  })

  it('deletes a model once the user confirms', async () => {
    mockStorage.installed.add('silero_vad.onnx')
    const alerts = watchAlerts()
    const user = userEvent.setup()
    await render(<VoiceSettingsScreen />)
    await user.press(await screen.findByLabelText('Delete Silero VAD'))
    expect(alerts.alerts.at(-1)?.title).toBe('Delete Silero VAD?')
    await act(async () => alerts.press('Delete'))
    await waitFor(() => expect(screen.getByLabelText('Download Silero VAD')).toBeTruthy())
    expect(mockStorage.installed.has('silero_vad.onnx')).toBe(false)
    alerts.restore()
  })

  it("shows the chosen local voice's model; a cloud voice asks for its key instead", async () => {
    const user = userEvent.setup()
    await render(<VoiceSettingsScreen />)
    expect(await screen.findByTestId('voice-model-pocket-tts-int8')).toBeTruthy()

    await user.press(screen.getByTestId('voice-choice-kokoro'))
    expect(mockPrefs.settings.tts).toBe('kokoro')
    expect(screen.queryByTestId('voice-model-pocket-tts-int8')).toBeNull()
    expect(screen.getByTestId('voice-model-kokoro-en-v0_19')).toBeTruthy()

    await user.press(screen.getByTestId('voice-choice-elevenlabs'))
    expect(screen.getByText('API key (not set)')).toBeTruthy()
    await user.type(screen.getByLabelText('ElevenLabs API key'), 'sk-test')
    await user.press(screen.getByText('Save'))
    await waitFor(() => expect(screen.getByText(/stored in this phone’s keychain/)).toBeTruthy())
    expect(mockPrefs.key).toBe('sk-test')
  })
})
