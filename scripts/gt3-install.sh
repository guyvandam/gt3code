#!/bin/sh
# Installs a GT3 Code build: sh scripts/gt3-install.sh release/GT3-Code-<version>-arm64.zip
# GT3 Code runs the agent that starts this script, so the script first detaches into its own
# session (it must outlive GT3 Code), waits for the agent's turn to end, quits GT3 Code,
# replaces the app, marks the zip installed and opens the new app. Log: ~/Library/Logs/gt3-install.log
set -eu

app="/Applications/GT3 Code.app"
log="$HOME/Library/Logs/gt3-install.log"

if [ "${GT3_INSTALL_DETACHED:-}" != 1 ]; then
  zip=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
  [ -f "$zip" ] || { echo "No such zip: $1" >&2; exit 1; }
  GT3_INSTALL_DETACHED=1 nohup perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' sh "$0" "$zip" >>"$log" 2>&1 </dev/null &
  echo "Install started. GT3 Code quits in 60 s and reopens with the new build. Log: $log"
  exit 0
fi

zip=$1
echo "$(date '+%F %T') installing $zip"
staging=$(mktemp -d "$HOME/Library/Caches/gt3-install.XXXXXX")
trap 'rm -rf "$staging"' EXIT
ditto -x -k "$zip" "$staging"
[ -d "$staging/GT3 Code.app" ] || { echo "The zip has no GT3 Code.app"; exit 1; }

sleep 60
osascript -e 'quit app "GT3 Code"'
while pgrep -xq "GT3 Code"; do sleep 1; done

rm -rf "$app"
ditto "$staging/GT3 Code.app" "$app"
xattr -dr com.apple.quarantine "$app" 2>/dev/null || true
touch "$(dirname "$zip")/.installed"
open -a "GT3 Code"
echo "$(date '+%F %T') installed $(defaults read "$app/Contents/Info.plist" CFBundleShortVersionString)"
