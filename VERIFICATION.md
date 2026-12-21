# Verification

What to run on a change to this repository, what evidence a pull request carries, and when a check
on a real browser or phone is needed. Commands come from `package.json`; the app routes live in
[README.md](README.md).

## Verification matrix

| Surface | Command or check | Required result | Evidence | Does not check / assumes |
|---|---|---|---|---|
| CI | `PR checks / typecheck + test` (`.github/workflows/pr-checks.yml`) | Success on the pull request head | Success of the required `typecheck + test` check on the final head, which branch protection confirms before merge; an Actions run URL is optional | Runs on a GitHub-hosted `ubuntu-latest` runner with Node 26 and `npm ci --ignore-scripts`, so no install script runs. It does not build the extension and does not download the models, so the two parity tests skip (see the note below). The receipt step checks the table's format only: it does not check that a row's SHA is the current head, that a result is true, or that a `Fails first:` line is present; it is skipped on push and dispatch runs. |
| Local, every change | `npm run typecheck && npm test` | Exit 0 | Test summary line in the receipt (files, tests passed, skipped) | `tsc` covers `src/`, `tests/` and `vitest.config.ts` only, not `scripts/*.mjs`. Vitest runs `tests/**/*.test.ts` in the `node` environment: no browser, no real `chrome` APIs (tests that touch them stub the global), no audio capture and no real model run. Without the local files the two parity tests skip. |
| Local, extension build | `npm run fetch-models` (once) then `npm run build` | Exit 0, manifest reference check passes | Receipt output | The check in `scripts/build.mjs` only confirms MV3 and that a fixed list of files exists in `dist/`: the service worker, side panel and content scripts the manifest names, the offscreen page, capture worklet, model and level workers and bench files, the ONNX Runtime WASM and the packaged models. Other manifest entries are not checked. It does not load the extension in Chrome, run any bundle, or check model contents beyond what `fetch-models` checked. |
| Optional, audio features | `npm run fetch-models` (once, for `models/mel-filterbank.bin`), `uv run --with librosa==0.10.2.post1 --with numpy python scripts/verify-features.py`, then `npm test` | The two parity tests in `tests/features.test.ts` run (not skipped) and pass | Receipt output naming both tests | The CQT reference is one 12-second synthetic signal (three piano-like chords plus light noise), not a recorded song; the test compares interior frames and bins above the noise floor only, and requires the same frame count and a mean absolute log-CQT difference below 0.1 (the maximum is printed, not bounded). The filterbank test assumes `models/mel-filterbank.bin` is the torchaudio reference. Neither checks the model's chord output. |
| Manual, browser | The extension loaded from `dist/` in desktop Chrome on a YouTube or YouTube Music song (README "Load and test") | The changed behaviour is seen as described | Receipt row with what was checked, build commit and date; screenshots under `docs/` only when needed | A person's look at one browser, machine and song at a time. It covers only what the receipt row names; other songs, browsers and phone Chrome are not checked. |
| Manual, phone | `npm run phone-check`, `npm run phone-layout`, then a real phone on the same Wi-Fi (README "Phone music stand") | Scripts exit 0; the phone shows the changed view | Receipt output plus what was seen on the phone | `phone-check` uses a fake side panel and a fake phone against the relay on this Mac's LAN address. `phone-layout` measures the page in headless Chromium with phone sizes emulated, not in Safari or on a device; it exits 2 without running when no Chromium is found, which is not a pass. The real phone is one device and network at a time. |

The CI job runs on every pull request with no path filter, so docs-only pull requests get a run too.
On pull requests it also checks the `## 검증` receipt in the body (see "Merge rules").
The `Does not check / assumes` column records what each check leaves out; the CI row's note that CI
does not build the extension comes from here: the build needs the pinned models (`models/`,
gitignored, ~22 MB), which CI does not download. Two tests skip without local files: the mel filterbank test needs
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
  | Exact command or check name, and the exact commit SHA tested | Observed result, or the reason it did not run | `executed`, `cached`, `skipped`, or `unavailable` | For a check that branch protection does not confirm: run URL for the exact head SHA, captured output, or a committed evidence path. For the required `typecheck + test` check, the pass on the final head is enough and a run URL is optional |

  One row per check; no empty cells; only `executed` on the current revision proves a check. Every
  row names a commit SHA (7 to 40 hex characters, not all digits). Do not leave required evidence only in `/tmp`.
  The `typecheck + test` job checks this table with `scripts/check-pr-receipt.mjs` and fails when it
  is missing or malformed; the job also runs on body edits, so fixing the body re-runs the check.
- A pull request that adds a check or test, or changes an assertion, shows that the check fails
  first. Its `## 검증` section has a line under the table starting `Fails first:` that names what was
  broken on purpose, the command run, and the failing output it printed, for each added or changed
  check (for example `Fails first: disabled the empty-cell rule in checkReceipt; npx vitest run
  tests/check-pr-receipt.test.ts -> "fails on missing status values and empty cells" failed:
  expected [] to deeply equal [ 'row 1: empty cell(s): State' ]`). The
  break is reverted before the commit. A pull request that adds or changes no check or test needs no
  such line. `scripts/check-pr-receipt.mjs` does not enforce this line: it sees only the body, not the
  changed files, so the reviewer checks it.
- Prepare the receipt before the push, and publish it with the push. The check runs on `synchronize`
  and on `edited`. A push made while the body has a missing or malformed receipt can fail that
  push's run until the body is fixed; whether a receipt names the current head stays with the
  reviewer. Write the body for the new commit, then run `node ~/.claude/bin/push-with-receipt.mjs
  --body-file <file>` (the source is `claude/bin/push-with-receipt.mjs` in
  `Daysun-Labs/claude-dotfiles`). It runs `scripts/check-pr-receipt.mjs` on the body the way CI does
  and requires the receipt to name the local HEAD. It uses the git remote whose fetch and push URLs
  are the repository `gh` names, and refuses the default branch, more than one open pull request for
  the branch, and a non-fast-forward push. For an open pull request and a new commit it pushes,
  waits until the pull request shows the new head, and then edits the body within seconds; the
  edit's run checks the new head while the body holds the new receipt, and it cancels the push's run
  while that run is still queued or running. A push that did not land changes nothing (a lost
  acknowledgement is checked against the branch), and the body is never edited before the pull
  request shows the new head. When HEAD is already pushed it only edits the body. With `--title` and
  no open pull request it pushes the branch first, confirms the branch tip, opens the pull request
  with the body and confirms its head. When a step fails it reports the state and stops, and it
  never writes a body back; if the push landed but the edit did not, start the next run from the
  live body (`gh pr view --json body`) so edits made since are kept; once the pull request shows the
  new head, it only edits the body. The check itself is unchanged.
- Re-read the head before merging and pass `--match-head-commit <current-head-sha>` to
  `gh pr merge`. A push after the green run needs a new green run.
- Changes to this file, `.github/workflows/`, or agent instructions are control-plane changes: the
  pull request records the owner's original request, and a fresh independent review by a non-author
  session reads the diff and names the reviewed head before merge.
- No agent changes repository visibility, plan, branch protection or billing; that is a decision for
  the owner alone.
