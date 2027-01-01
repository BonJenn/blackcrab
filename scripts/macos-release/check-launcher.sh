#!/bin/bash
# Check the linked executable directly. Running through Cargo or Xcode can
# supply library paths that Finder and the installed app won't have.
set -euo pipefail
launcher=${1:?Expected a path to the Blackcrab executable}
[[ $(uname -s) == Darwin && -x "$launcher" && -f "$launcher" ]]
if ! /usr/bin/otool -l "$launcher" | /usr/bin/awk '
  $1 == "cmd" { rpath = ($2 == "LC_RPATH") }
  rpath && $1 == "path" && $2 == "/usr/lib/swift" { found = 1 }
  END { exit !found }
'; then
  echo "The macOS launcher is missing the system Swift runtime search path." >&2
  exit 1
fi

# The invalid issuer command is rejected in main before Tauri or the service
# starts. Check both the diagnostic and exit code to prove we reached Rust.
probe=$(mktemp -d "${TMPDIR:-/tmp}/blackcrab-loader.XXXXXXXX")
trap 'rm -f "$probe/stderr"; rmdir "$probe"' EXIT
status=0
/usr/bin/env -i HOME="$probe" TMPDIR="$probe" PATH=/usr/bin:/bin \
  "$launcher" __blackcrab-service-issuer-loader-test 2>"$probe/stderr" || status=$?
if [[ $status != 64 ]] || ! grep -Fxq 'Background service issuer arguments are invalid' "$probe/stderr"; then
  echo "The macOS launcher did not reach argument validation (exit $status)." >&2
  cat "$probe/stderr" >&2
  exit 1
fi
