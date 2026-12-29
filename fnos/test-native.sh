#!/bin/bash
# Run on the target Linux host with a trusted candidate and matching source.
# Never use installed application paths or production data.
set -euo pipefail
umask 077
[[ $# == 2 && $2 =~ ^[a-f0-9]{64}$ && $EUID != 0 ]] || {
  echo 'Run as an unprivileged user: bash fnos/test-native.sh candidate.fpk SHA256' >&2
  exit 2
}
case $(uname -m) in
  x86_64) platform=x86 ;;
  aarch64) platform=arm ;;
  *) exit 2 ;;
esac
src=$(cd -- "$(dirname -- "$0")" && pwd -P)
root=$(mktemp -d /tmp/cuesky-smoke-XXXXXXXX)
cleanup() {
  if [[ -f $root/var/cuesky.pid ]]; then "$root/cmd/main" stop || return 1; fi
  rm -rf -- "$root"
}
trap cleanup EXIT
cp -- "$1" "$root/candidate.fpk"
cd "$root"
printf '%s  candidate.fpk\n' "$2" | sha256sum -c -
tar xzf candidate.fpk
grep -Eq '^appname[[:space:]]*=[[:space:]]*com\.cliang\.cuesky$' manifest
grep -Eq "^platform[[:space:]]*=[[:space:]]*$platform$" manifest
version=$(sed -n 's/^version=//p' "$src/manifest")
[[ -n $version && $(sed -n 's/^version[[:space:]]*=[[:space:]]*//p' manifest) == "$version" ]]
mkdir target music var
printf sample > music/frame.jpg
tar xzf app.tgz -C target
export HOME="$root/var" TRIM_APPDEST="$root/target" TRIM_PKGVAR="$root/var"
export TRIM_TEMP_LOGFILE="$root/error.log" TRIM_DATA_ACCESSIBLE_PATHS="$root/music"
export CUESKY_CENTER_URL=off CUESKY_FEED=off CUESKY_WEATHER=off CUESKY_UPDATE_HOURS=0
cmd/install_init
cmd/install_callback
cmd/main start
cmd/main status
target/bin/node "$src/smoke.mjs"
cmd/main stop
printf 'PASS: %s %s %s (unpacked only; not an fnOS signature check)\n' "$platform" "$version" "$2"
