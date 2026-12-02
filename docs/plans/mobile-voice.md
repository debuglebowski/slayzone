# Voice models manager + conversation mode on the phone

Branch `feat/mobile-voice` (worktree `.claude/worktrees/mobile-voice`), from `main` 286397f0e.

## Goal

1. The speech models (VAD, STT, each local TTS voice) are an **optional download**,
   managed in the app — desktop and phone — instead of `pnpm --filter @slayzone/voice models`.
2. Conversation mode (hands-free voice in a task's chat) on the iOS app, on-device like
   desktop: the agent only ever sees text.

## Decisions

- **One model manifest** (`voice/src/shared/models.ts`): every file pinned by URL,
  byte size and sha256 (GitHub release digests of k2-fsa/sherpa-onnx). Both installers
  verify the hash before anything lands in the models dir; install = download → verify →
  extract into a staging dir → rename into place (a half install never looks installed).
- **Desktop installer** (`voice/src/engine/model-installer.ts`, Node): streamed download,
  sha256 while streaming, `.tar.bz2` piped into the system `tar` (bsdtar on macOS and
  Windows; GNU tar + bzip2 on Linux — as the dev script already needed). Runs in main;
  progress broadcast to app renderers. The dev script reuses it.
- **Desktop UI**: Settings → Preferences → **Voice** (device-local, like Appearance):
  models with size, status, download progress, cancel, delete; voice choice and cloud
  keys (the popover's content, shared component). The composer mic shows wherever a
  voice host exists; without the core models it opens a short "download the speech
  models" offer instead of starting.
- **Phone engine**: the official `sherpa-onnx-v2.0.1-ios-shared-onnxruntime-static`
  xcframework (same sherpa version as desktop, sha256 pinned, fetched at prebuild by a
  config plugin, never committed) behind a local Expo module `slayzone-voice` (Swift over
  the C API): VAD, offline recognizer, offline TTS (Pocket/Supertonic/Kokoro), streaming
  `.tar.bz2` extraction (libbz2) and file sha256.
- **Phone audio**: `react-native-audio-api` (Software Mansion; Web Audio API shape):
  `AudioRecorder.onAudioReady` at 16 kHz for the mic, `AudioContext` for playback — the
  desktop `WebAudioSink` logic carries over. iOS background audio mode (hands-free with
  the screen locked) and a microphone usage string.
- **Shared loop, not copies**: the engine session (VAD → STT → protocol events) and the
  client loop wiring (engine events → `VoiceLoop` → chat send / TTS → sink) move into
  `voice/src/shared`; desktop runs the engine side in its utility process, the phone runs
  both in-process. The Silero VAD segmenter is shared over a minimal backend interface
  (sherpa-onnx-node's `Vad` on desktop, the Expo module's on iOS).
- **Phone settings**: Settings → **Voice**: models (download/delete/progress), voice
  choice, ElevenLabs key (SecureStore). Voice settings on the phone are device-local
  (the models are).

## Phases

| # | What | Status |
|---|------|--------|
| 1 | Shared: manifest hashes, install-state types, shared engine session + Silero segmenter + client wiring, cloud TTS to shared | Done |
| 2 | Desktop: Node installer, main IPC + progress, Settings → Voice page, mic offer when models missing, dev script on the installer | Done |
| 3 | Phone native: Expo module (Swift) + xcframework config plugin + TS wrapper + jest mock | Done |
| 4 | Phone models: installer (download, sha256, extract, rename) + Settings → Voice | Done |
| 5 | Phone conversation mode: providers, audio I/O, session, composer mic, permissions/background | Done |
| 6 | Docs (DOMAIN.md), checks | Done — Swift/native unverified until a Mac build |

## Not verifiable on the Linux dev box

The Swift module, the xcframework link and the iOS audio session can only be compiled and
tried on a Mac (`pnpm --filter @slayzone/mobile ios`). Everything in TypeScript is covered
by unit tests here.
