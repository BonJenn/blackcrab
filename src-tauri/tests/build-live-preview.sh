#!/bin/bash
# Run from the repo root. The preview is deliberately separate from release packaging.
set -euo pipefail
output="${1:?Pass a new directory for the local preview}"
mkdir "$output"
app="$output/Blackcrab Live Preview.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
plist="$app/Contents/Info.plist"
cp src-tauri/Info.plist "$plist"
cp src-tauri/icons/icon.icns "$app/Contents/Resources/"
plutil -insert CFBundleName -string 'Blackcrab Live Preview' "$plist"
plutil -insert CFBundleIdentifier -string dev.blackcrab.live.preview "$plist"
plutil -insert CFBundleIconFile -string icon.icns "$plist"
plutil -insert CFBundleExecutable -string LivePreview "$plist"
plutil -insert CFBundlePackageType -string APPL "$plist"
plutil -insert CFBundleVersion -string 1 "$plist"
plutil -insert LSMinimumSystemVersion -string 14.0 "$plist"
xcrun --sdk macosx swiftc -O -target "$(uname -m)-apple-macos14" src-tauri/live/*.swift \
  packages/live/ios/LiveWire.swift src-tauri/tests/LivePreview.swift -o "$app/Contents/MacOS/LivePreview"
codesign --sign - --force --entitlements src-tauri/Live.entitlements "$app"
codesign --verify --strict "$app"
"$app/Contents/MacOS/LivePreview" --check-panel
