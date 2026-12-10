# Upstream sync

GT3 Code is a fork of `pingdotgg/t3code`. This procedure merges new upstream commits into `main`, reviews and verifies the merge, pushes it to `origin`, and builds and installs the app. The GT3 scheduled task "Upstream sync" runs it daily at 04:00 and on demand with Run now.

- Repo: the project root. `upstream` = `pingdotgg/t3code`, `origin` = `guyvandam/gt3code`.
- `vp`: prepend `~/.local/share/vite-plus/bin` to `PATH`. Do not source its env file.
- Commit in the sync worktree only with `git -c core.hooksPath=/dev/null commit` (also to conclude a merge): a merge stages all of upstream's changes, and hooks must not rewrite upstream content.
- Do not commit, push or install outside the steps below. Never touch `T3 Code (Beta).app`, `~/.t3`, or port 3773.

## GT3 intent to keep in every merge

`git log --oneline $(git merge-base main upstream/main)..main` lists the GT3 commits. Keep each one's behavior:

- Rebrand ids: bundle `com.guyvandam.gt3code`, data folder `~/.gt3code`, URL scheme and launchd label `gt3code`, CLI `g3`, own Electron user data folder.
- User-facing name "GT3 Code" and GT3 icons in `assets/`.
- Tasks page: `apps/web/src/components/tasks`.
- Clerk `Origin` fix: `apps/desktop/src/window/RemoteRequestHeaders.ts`.
- Pi em dash escape: `packages/provider-pi` writes the em dash as `\u2014`.

Rename rule for new upstream copy: user-facing product-name copy (UI text, translation catalogs, desktop menus and dialogs, CLI help, `docs/user`, web manifest) says "GT3 Code". Keep "T3" in agent-facing text (model instructions, MCP tool descriptions, evals), protocol ids, `t3.codes` URLs, "T3 Connect", git identity, and upstream service names. Commit `f2ec428519` is the reference for what was renamed and what was kept.

## Steps

1. `git fetch upstream main && git fetch origin main`. If `git rev-list --count main..upstream/main` is 0: if the newest `release/GT3-Code-*-arm64.zip` is newer than `release/.installed` (an earlier install is pending), go to step 8. Else end with one line: `No update: main contains upstream/main <short sha>.`
2. Create a worktree next to the repo (not in `/tmp`): `git worktree add -b sync/upstream-<yyyy-mm-dd> ../gt3code-sync-<yyyy-mm-dd> main`. If the name is taken, add `-2`, `-3`. Work only there until step 6.
3. Note the old base SHA `<base>` = `git merge-base main upstream/main`. Then `git merge --no-edit upstream/main`. Resolve each conflict: keep GT3 intent and upstream's new behavior. Then find new upstream copy to rename: `git diff main HEAD -U0 | grep '^+.*T3 Code'`. Apply the rename rule, regenerate translations, and commit the fixes on the branch.
4. Review: run the `code-review` skill on the merge. Scope: the files both sides changed, `comm -12 <(git diff --name-only <base> main | sort) <(git diff --name-only <base> upstream/main | sort)`, as GT3's delta on the new upstream, `git diff upstream/main HEAD -- <files>`, plus the step 3 renames. Check that each file keeps upstream's new behavior and the GT3 intent. Fix real findings and commit.
5. Verify in the worktree: `vp i`, then `vp run check:changed main --timeout 3600` (the merge's changes). Fix failures and commit. A failing test that also fails on upstream alone is upstream's: list it in the result and go on. To check, commit, `git checkout -f --detach upstream/main`, rerun the test with `vp test run <file> -t "<name>"`, then `git checkout -f sync/upstream-<date>`. If any other failure cannot be fixed, stop: keep the branch and worktree, report the failure, do not touch `main`.
6. Publish from the project root:
   - Discard the generated build file: `git checkout -- apps/desktop/src/preview/AnnotationStyles.generated.ts`.
   - If `git status --porcelain --untracked-files=no` is not empty or the current branch is not `main`, stop: keep the branch, report the files. Another session works there.
   - `git merge --ff-only sync/upstream-<date>` and `git push origin main`.
   - `git worktree remove ../gt3code-sync-<date>` and `git branch -d sync/upstream-<date>`.
7. Build from the project root: `vp i`, `vp run dist:desktop:dmg:arm64`, then `git checkout -- apps/desktop/src/preview/AnnotationStyles.generated.ts`. The build writes `release/GT3-Code-<version>-arm64.zip`.
8. Install. Use `t3_thread_list` with `allProjects`. If a thread other than this one has `status` `preparing`, `queued`, `starting`, `running` or `waiting`, or has `pendingBackgroundTasks`, do not install: report `Update built, install pending.` Otherwise run `sh scripts/gt3-install.sh release/GT3-Code-<version>-arm64.zip` as the last command. It detaches, waits 60 s for this turn to end, quits GT3 Code, replaces the app, touches `release/.installed` and opens GT3 Code.

## Result

End with:

- Upstream commits merged: count and range (`<old>..<new>`).
- Conflicts: each file and how you resolved it.
- Renamed copy: files.
- Review findings fixed.
- Checks: pass or fail, with the failing step.
- Pushed SHA.
- Install: installed, pending, or stopped (and why).
