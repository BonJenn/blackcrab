Pod::Spec.new do |s|
  s.name = 'BlackcrabLive'
  s.version = '0.1.0'
  s.summary = 'Window sharing and steering for Blackcrab Live'
  s.homepage = 'https://github.com/BonJenn/blackcrab'
  s.license = 'Apache-2.0'
  s.author = 'Jonathan Benn'
  s.platform = :ios, '18.0'
  s.source = { :git => 'https://github.com/BonJenn/blackcrab.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.swift_version = '5.9'
end
