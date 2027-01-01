#!/bin/bash
# Intended only for an ephemeral GitHub-hosted macOS runner.
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   ${RUNNER_OS:-} == macOS && ${RUNNER_ARCH:-} == ARM64 &&
   ${GITHUB_REPOSITORY:-} == BonJenn/blackcrab &&
   ${GITHUB_RUN_ID:-} =~ ^[0-9]+$ && ${GITHUB_RUN_ATTEMPT:-} =~ ^[0-9]+$ &&
   ${BLACKCRAB_SOURCE_REVISION:-} == 5164088e712fa27021862ea71f623f7e5f14fa2d &&
   ${BLACKCRAB_UPDATER_SHA256:-} =~ ^[a-f0-9]{64}$ &&
   "$HOME" == /Users/runner && "$(id -un)" == runner && "$(uname -m)" == arm64 &&
   ${RUNNER_TEMP:-} == /Users/runner/* && "$#" == 2 ]] || {
  echo 'Refusing outside a fresh hosted Apple silicon job with pinned release inputs.' >&2
  exit 64
}
[[ "$1" == /*/Blackcrab.app && -d "$1" && ! -L "$1" && "$2" == "$RUNNER_TEMP/blackcrab-proof" ]]
here=$(cd "$(dirname "$0")" && pwd -P)
proof=$2
work=$(mktemp -d "$RUNNER_TEMP/blackcrab-harness.XXXXXX")
mkdir -m 700 "$proof"
step=preflight
trap 'rc=$?; if [[ "$rc" != 0 ]]; then echo "Mac lifecycle test failed at $step"; printf "%s\n" "$step" > "$proof/failed-stage.txt"; fi' EXIT
test "$(stat -f %Su /dev/console)" = runner
launchctl print "gui/$(id -u)" >/dev/null 2>&1
if launchctl print "gui/$(id -u)/com.blackcrab.desktop.managed.service" >/dev/null 2>&1; then exit 65; fi
for f in "/Applications/Blackcrab.app" "$HOME/Applications/Blackcrab.app" "$HOME/Library/Application Support/com.bonjenn.blackcrab" "$HOME/Library/Application Support/com.blackcrab.desktop.managed" "$HOME/Library/LaunchAgents/com.blackcrab.desktop.managed.service.plist"; do
   if [[ -e "$f" || -L "$f" ]]; then echo 'Existing installation or service found. Refusing.'; exit 65; fi
done
step=signature
codesign --verify --deep --strict "$1"
codesign --verify -R='anchor apple generic and identifier "com.bonjenn.blackcrab" and certificate leaf[subject.OU] = "YF28W3NGG6"' "$1"
spctl --assess --type execute "$1"
[[ $(plutil -extract CFBundleShortVersionString raw "$1/Contents/Info.plist") == 0.4.11 &&
   $(plutil -extract CFBundleVersion raw "$1/Contents/Info.plist") == 0.4.11 ]]
step=launcher-loader
# This invalid command must be rejected before Tauri, database or service setup.
# The CLI needs the same runtime libraries as the GUI.
if env -i HOME="$HOME" PATH=/usr/bin:/bin "$1/Contents/MacOS/blackcrab" __blackcrab-service-issuer-loader-test >"$work/loader.private" 2>&1; then
  exit 1
else
  code=$?
fi
if [[ $code != 64 ]] || ! grep -Fxq 'Background service issuer arguments are invalid' "$work/loader.private"; then
   echo "The launcher failed before argument validation, exit $code."
   grep -E 'Library not loaded:|Reason: .*LC_RPATH|Symbol not found:' "$work/loader.private" |cut -c1-160 || true
   exit 1
fi
step=install
mkdir -p "$HOME/Applications"
test ! -L "$HOME/Applications"
app="$HOME/Applications/Blackcrab.app"
ditto "$1" "$app"
codesign --verify --deep --strict "$app"
step=driver
cp "$here/Lifecycle.swift" "$work/"
python3 "$here/project.py" "$work" "$proof" "$app"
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
echo 'Mac lifecycle checks completed for the signed 0.4.11 app.'
