# The phone's voice engine: sherpa-onnx's official iOS xcframework (fetched and verified
# at prebuild by plugins/with-sherpa-onnx.js — never committed) behind a small Expo module.
Pod::Spec.new do |s|
  s.name           = 'SlayzoneVoice'
  s.version        = '1.0.0'
  s.summary        = 'On-device speech (VAD, STT, TTS) for SlayZone conversation mode'
  s.description    = s.summary
  s.license        = 'UNLICENSED'
  s.author         = 'SlayZone'
  s.homepage       = 'https://slay.zone'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '*.{h,c,swift}'
  s.public_header_files = 'SlzTarBz2.h'
  s.vendored_frameworks = 'Frameworks/SherpaOnnxC.xcframework'
  s.libraries = 'bz2', 'c++'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES'
  }
end
