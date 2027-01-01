#!/bin/bash
# Intended only for an ephemeral GitHub-hosted macOS runner.
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   ${RUNNER_OS:-} == macOS && ${RUNNER_ARCH:-} == ARM64 &&
   ${GITHUB_REPOSITORY:-} == BonJenn/blackcrab &&
   ${GITHUB_RUN_ID:-} =~ ^[0-9]+$ && ${GITHUB_RUN_ATTEMPT:-} =~ ^[0-9]+$ &&
   ${BLACKCRAB_SOURCE_REVISION:-} == 5599af565df3b25fc3d2b259c45305fa4a1e6f63 &&
   ${BLACKCRAB_UPDATER_SHA256:-} =~ ^[a-f0-9]{64}$ &&
   "$HOME" == /Users/runner && "$(id -un)" == runner && "$(uname -m)" == arm64 &&
   ${RUNNER_TEMP:-} == /Users/runner/* && "$#" == 2 ]] || {
  echo 'Refusing outside a fresh hosted Apple silicon job with pinned release inputs.' >&2
  exit 64
}
[[ "$1" == /*/Blackcrab.app && -d "$1" && ! -L "$1" && "$2" == "$RUNNER_TEMP/blackcrab-proof" ]]
old=$BLACKCRAB_PREVIOUS_APP
[[ "$old" == "$RUNNER_TEMP"/*/Blackcrab.app && "$1" == "$RUNNER_TEMP"/*/Blackcrab.app &&
   "$old" != "$1" && -d "$old" && ! -L "$old" ]]
here=$(cd "$(dirname "$0")" && pwd -P)
proof=$2
work=$(mktemp -d "$RUNNER_TEMP/blackcrab-upgrade.XXXXXX")
mkdir -m 700 "$proof"
step=preflight
trap 'rc=$?; if [[ "$rc" != 0 ]]; then echo "Mac upgrade test failed at $step"; printf "%s\n" "$step" > "$proof/failed-stage.txt"; fi' EXIT
test "$(stat -f %Su /dev/console)" = runner
launchctl print "gui/$(id -u)" >/dev/null 2>&1
if launchctl print "gui/$(id -u)/com.blackcrab.desktop.managed.service" >/dev/null 2>&1; then exit 65; fi
for f in "/Applications/Blackcrab.app" "$HOME/Applications/Blackcrab.app" "$HOME/Library/Application Support/com.bonjenn.blackcrab" "$HOME/Library/Application Support/com.blackcrab.desktop.managed" "$HOME/Library/LaunchAgents/com.blackcrab.desktop.managed.service.plist"; do
   if [[ -e "$f" || -L "$f" ]]; then echo 'Existing installation or service found. Refusing.'; exit 65; fi
done
step=signature
verify_installer() {
  local bundle=$1
  local version=$2
  codesign --verify --deep --strict "$bundle"
  codesign --verify -R='anchor apple generic and identifier "com.bonjenn.blackcrab" and certificate leaf[subject.OU] = "YF28W3NGG6"' "$bundle"
  spctl --assess --type execute "$bundle"
  xcrun stapler validate "$bundle" >/dev/null
  local info="$bundle/Contents/Info.plist"
  local exe
  exe=$(plutil -extract CFBundleExecutable raw "$info")
  [[ $(plutil -extract CFBundleShortVersionString raw "$info") == "$version" &&
     $(plutil -extract CFBundleVersion raw "$info") == "$version" &&
     "$exe" != */* && $(lipo -archs "$bundle/Contents/MacOS/$exe") == arm64 ]]
}
verify_installer "$old" 0.4.10
verify_installer "$1" 0.4.11
step=install
mkdir -p "$HOME/Applications"
test ! -L "$HOME/Applications"
app="$HOME/Applications/Blackcrab.app"
stage=$(mktemp -d "$HOME/Applications/.upgrade-0411.XXXXXX")
ditto "$old" "$app"
ditto "$1" "$stage/Blackcrab.app"
codesign --verify --deep --strict "$app"
codesign --verify --deep --strict "$stage/Blackcrab.app"
step=driver
cp "$here/Lifecycle.swift" "$here/project.py" "$work/"
python3 "$here/project.py" "$work" "$proof" "$app" "$stage/Blackcrab.app" "$1"
cd "$work"
# No external dependencies, package installation, signing secret or provisioning updates.
# Never upload derived data, private raw logs, the application profile or xcresult.
step=ui-test
export BLACKCRAB_ANALYTICS=off
if ! xcodebuild -project Smoke.xcodeproj -scheme Smoke -configuration Debug \
  -destination 'platform=macOS,arch=arm64' -derivedDataPath "$work/Build" \
  -parallel-testing-enabled NO \
  -test-timeouts-enabled YES -default-test-execution-time-allowance 1050 \
  -maximum-test-execution-time-allowance 1100 \
  test > "$work/runner.private.log" 2>&1; then
  python3 "$here/project.py" --diagnose "$work" "$proof"
  exit 1
fi
step=receipt
python3 "$here/project.py" --finish "$work" "$proof"
echo 'Signed Mac app replacement 0.4.10 to 0.4.11 verified.'
