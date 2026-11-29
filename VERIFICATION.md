# Verification

What to run on a change to this repository, what evidence a pull request carries, and when a check
on a real browser or phone is needed. Commands come from `package.json`; the app routes live in
[README.md](README.md).

## Verification matrix

| Surface | Command or check | Required result | Evidence |
|---|---|---|---|
| CI | `PR checks / typecheck + test` (`.github/workflows/pr-checks.yml`) | Success on the pull request head | Actions run URL and the head SHA it ran on |
| Local, every change | `npm run typecheck && npm test` | Exit 0 | Test summary line in the receipt (files, tests passed, skipped) |
| Local, extension build | `npm run fetch-models` (once) then `npm run build` | Exit 0, manifest reference check passes | Receipt output |
| Optional, audio features | `npm run fetch-models` (once, for `models/mel-filterbank.bin`), `uv run --with librosa==0.10.2.post1 --with numpy python scripts/verify-features.py`, then `npm test` | The two parity tests in `tests/features.test.ts` run (not skipped) and pass | Receipt output naming both tests |
| Manual, browser | The extension loaded from `dist/` in desktop Chrome on a YouTube or YouTube Music song (README "Load and test") | The changed behaviour is seen as described | Receipt row with what was checked, build commit and date; screenshots under `docs/` only when needed |
| Manual, phone | `npm run phone-check`, `npm run phone-layout`, then a real phone on the same Wi-Fi (README "Phone music stand") | Scripts exit 0; the phone shows the changed view | Receipt output plus what was seen on the phone |

The CI job runs on every pull request with no path filter, so docs-only pull requests get a run too.
On pull requests it also checks the `## 검증` receipt in the body (see "Merge rules").
It does not build the extension: the build needs the pinned models (`models/`, gitignored, ~22 MB),
which CI does not download. Two tests skip without local files: the mel filterbank test needs
`models/mel-filterbank.bin` (from `npm run fetch-models`), and the CQT parity test needs
`bench-out/cqt-parity.json` (from `scripts/verify-features.py`). A skipped test is not a pass for the
change that it covers.

An `in_progress` or queued check is incomplete. A failed check blocks merge. A skipped or neutral
check never counts as a pass.

## Change-to-check guide

| Change | Required checks | Skip condition and reason |
|---|---|---|
| Any change | CI green on the head; `npm run typecheck && npm test` | None |
| `src/audio/features.ts` (log-mel or CQT) or the model input shapes | Above, plus `npm run fetch-models` and the optional `scripts/verify-features.py` run so both parity tests execute | Skip only when the change cannot alter feature values (comments, names, types); say so in the receipt |
| `src/extension/` (service worker, content scripts, offscreen capture, side panel), `scripts/build.mjs`, `scripts/build-config.mjs`, the manifest or anything bundled into `dist/` | Above, plus `npm run build` and a manual browser check of the changed behaviour | Skip the browser check only for changes with no runtime effect (comments, tests only) |
| Side panel UI (`src/play/`, `src/extension/sidepanel/`) | Above, plus the browser check or `npm run build` then `node scripts/screens.mjs` screenshots of `sidepanel.html?demo=1` | The demo screenshots replace the browser check only when the change shows in the demo song |
| `src/phone/`, `scripts/phone*.mjs`, `Vibe Guitar Phone.command` | Above, plus `npm run phone-check` and `npm run phone-layout`; a real phone when the view or connection changes | Real phone skipped only when the scripts cover the change (relay rules, layout sizes) |
| Recognition, arrangement, chart or lyrics logic (`src/recognize/`, `src/arrange/`, `src/chart/`, `src/lyrics/`, `src/music/`) | CI and local tests; accuracy scripts (`npm run accuracy-report`, `npm run paired-eval` and others in README) when the change claims an accuracy effect | Accuracy scripts skipped when no accuracy claim is made |
| Docs, evidence records, practice charts under `docs/` | CI green | The local run may be skipped when no code or test changed; CI still runs |

No code-owned list in this repository is mirrored by a documentation table, so there is no
document consistency check; `README.md` describes the routes in prose.

## Merge rules

- Branch protection on `main` requires the `typecheck + test` check (`PR checks`). Merge only after
  that check on the current pull request head has finished green.
- Every pull request has a `## 검증` receipt table, the same format as the other repositories:

  | Command | Result | State | Evidence |
  |---|---|---|---|
  | Exact command or check name, and the exact commit SHA tested | Observed result, or the reason it did not run | `executed`, `cached`, `skipped`, or `unavailable` | Run URL for the exact head SHA, captured output, or a committed evidence path |

  One row per check; no empty cells; only `executed` on the current revision proves a check. Every
  row names a commit SHA (7 to 40 hex characters, not all digits). Do not leave required evidence only in `/tmp`.
  The `typecheck + test` job checks this table with `scripts/check-pr-receipt.mjs` and fails when it
  is missing or malformed; the job also runs on body edits, so fixing the body re-runs the check.
- Write the receipt before the push, not after it. The check runs on `synchronize` and on `edited`,
  so a push made while the body still has a missing or malformed receipt can fail that push's run
  until the body is fixed. Prepare the body for the new commit, then run `node
  ~/.claude/bin/push-with-receipt.mjs --body-file <file>` (the source is
  `claude/bin/push-with-receipt.mjs` in `Daysun-Labs/claude-dotfiles`). It runs
  `scripts/check-pr-receipt.mjs` on the body the way CI does and requires the receipt to name the
  local HEAD. It uses the git remote whose fetch and push URLs are the repository `gh` names, and
  refuses the default branch, more than one open pull request for the branch, and a push that `git
  push --dry-run` rejects. For an open pull request and a new commit it edits the body and then
  pushes; when HEAD is already pushed it only edits the body; with `--title` and no open pull
  request it pushes the branch first, confirms the branch tip, and then opens the pull request with
  the body. If a step fails after the edit, it checks whether the update landed; otherwise it
  reports the state and stops without writing the body back, so it never overwrites an edit someone
  else made. When the body then names a commit the branch does not have yet (a failed push, or a run
  stopped between the two writes), push that commit to finish, or read the live body and edit it by
  hand. When it also pushes, the body edit first starts an `edited` run on the old head; the
  concurrency group cancels it when the push's run arrives while it is still queued or running, and
  a run that already finished keeps its result on the old head, which is no longer the pull request
  head. The check itself is unchanged. Whether a receipt names the current head stays with the
  reviewer.
- Re-read the head before merging and pass `--match-head-commit <current-head-sha>` to
  `gh pr merge`. A push after the green run needs a new green run.
- Changes to this file, `.github/workflows/`, or agent instructions are control-plane changes: the
  pull request records the owner's original request, and a fresh independent review by a non-author
  session reads the diff and names the reviewed head before merge.
- No agent changes repository visibility, plan, branch protection or billing; that is a decision for
  the owner alone.
