# What reviewers of this repository look at

An independent reviewer reads this file at the review's base commit, never from the change
under review. The shared Paseo `REVIEW_CONVERGENCE.md` still owns the dimensions, finding classes,
severity and verdict; this file says where to look, not how to judge. When the review request carries a
review context brief (linked Linear issues, decision lines, overlapping pull requests), check the change
against it too.

## What this repository is

A personal Chrome MV3 extension that shows time-synced guitar chords for a playing song, with in-browser
beat and chord recognition, a lyrics lookup and an optional phone music stand relay (`README.md`). Most
defects here are data leaving the browser that should not, a recognition change that lowers measured
accuracy, or a chart that no longer validates.

## Look here first

1. **Data stays where README.md says.** Audio never leaves the browser; only the lyrics lookup and, when
   turned on, the local phone relay send anything, and only what `README.md` lists. A new network call or
   payload field is a finding unless the README and the setting describe it.
2. **Measured accuracy.** A recognition or timing change reports the evaluation the repository uses
   (`scripts/eval-annotations.mjs`, `scripts/paired-eval.mjs`, `scripts/sequence-eval.mjs` and the `docs/annotation-*.json` sets) before and after; a held-out set is never tuned on.
3. **Chart contract.** Chart v1 data still passes `src/chart/chart.schema.json` and the runtime validator.
4. **Extension permissions.** `src/extension/static/manifest.json` permissions and host permissions do not grow without a reason
   in the pull request.
5. **Checks.** The `## 검증` receipt rows match what `VERIFICATION.md` requires for the changed paths.
