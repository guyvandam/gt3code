#!/bin/sh
# Keeps this checkout's custom frontend (apps/web/dist) on origin/main.
# A shell script, because it must run before this checkout has any dependencies.
#
#   scripts/custom-frontend-sync.sh           pull and build now
#   scripts/custom-frontend-sync.sh install   also do that every 5 minutes on this Mac
#   scripts/custom-frontend-sync.sh remove    stop
set -eu
cd "$(dirname "$0")/.."
label=com.gt3code.custom-frontend-sync
plist="$HOME/Library/LaunchAgents/$label.plist"
log="$HOME/Library/Logs/$label.log"

remove() {
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  rm -f "$plist"
}

ref() { git rev-parse -q --verify "refs/custom-frontend/$1" || true; }

sync() {
  if ! git fetch -q origin main; then
    # Offline is normal for a laptop. The next run tries again.
    [ "${1-}" = scheduled ] && return 0
    return 1
  fi
  target=$(git rev-parse origin/main)
  [ "$(ref built)" = "$target" ] && return
  if [ "$(git branch --show-current)" != main ] ||
    [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    echo "$(date '+%F %T') waits: this checkout is not a clean main"
    return
  fi
  # origin/main is rebased for each Nightly, so HEAD may leave its history. Commits made here may not.
  head=$(git rev-parse HEAD)
  if [ "$head" != "$(ref synced)" ] && ! git merge-base --is-ancestor "$head" "$target"; then
    echo "$(date '+%F %T') waits: main has commits that are not on origin"
    return
  fi

  # A blob:none clone downloads file contents during the reset, after it deletes old files. A lost
  # network there leaves deletions that block each later run, so get the contents first.
  missing=$(git rev-list --objects --no-walk --missing=print "$target" | sed -n 's/^?//p')
  [ -z "$missing" ] || echo "$missing" | git -c fetch.negotiationAlgorithm=noop fetch -q origin \
    --no-tags --no-write-fetch-head --filter=blob:none --stdin
  git reset -q --hard "$target"
  git update-ref refs/custom-frontend/synced "$target"
  # Builds on a shared machine take turns when it has a queue for them.
  heavy="$HOME/.t3/bin/heavy"
  [ -x "$heavy" ] || heavy=
  pnpm=$(node -p 'require("./package.json").packageManager.split("+")[0]')
  $heavy npx -y "$pnpm" install --frozen-lockfile \
    --filter '@t3tools/web...' --filter '@t3tools/monorepo'
  (cd apps/web && $heavy ../../node_modules/.bin/vp build)
  git update-ref refs/custom-frontend/built "$target"
  echo "$(date '+%F %T') built $(git log -1 --format='%h %s' "$target")"
}

case "${1-}" in
  "") sync ;;
  scheduled)
    "$0" scheduled-sync && exit
    # A full disk or a lost download passes, so the next run tries again. One notice for a commit.
    target=$(git rev-parse origin/main)
    [ "$(ref notified)" = "$target" ] && exit 1
    git update-ref refs/custom-frontend/notified "$target"
    osascript -e "display notification \"See $log\" with title \"GT3 Code frontend did not update\""
    exit 1
    ;;
  scheduled-sync) sync scheduled ;;
  install)
    remove
    # T3 Code and gh read this: without it, a checkout with an upstream remote opens PRs there.
    git config remote.origin.gh-resolved base
    mkdir -p "$(dirname "$plist")"
    cat >"$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array><string>$PWD/scripts/custom-frontend-sync.sh</string><string>scheduled</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH</string></dict>
  <key>StartInterval</key><integer>300</integer>
  <key>StandardOutPath</key><string>$log</string>
  <key>StandardErrorPath</key><string>$log</string>
</dict>
</plist>
PLIST
    sync
    launchctl bootstrap "gui/$(id -u)" "$plist"
    ;;
  remove) remove ;;
  *) echo "Use: $0 [install|remove]" >&2; exit 2 ;;
esac
