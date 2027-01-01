Pod::Spec.new do |s|
  s.name           = 'FileRanges'
  s.version        = '1.0.0'
  s.summary        = 'Checksums and copies of byte ranges of files, and Live Photo IDs, for uploads'
  s.description    = s.summary
  s.license        = 'UNLICENSED'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
