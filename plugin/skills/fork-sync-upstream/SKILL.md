---
name: fork-sync-upstream
agents: [orchestrator]
description: Runbook for taking a base repo's update into a long-lived product fork — delta triage, the one update command, recurring conflict shapes (union objects, moved types + fork-only keys, size-cap trips), the gated commit, and when NOT to update. Load when syncing a fork with its base repo or diagnosing a broken post-sync tree. Platform- and stack-neutral: a fork is a fork whatever it builds.
---

# Fork ⇄ base repo sync — the runbook

For a fork that is a real product (own commits, own release train) tracking a living base
repo. The invariants: the base repo is never pushed to, one sync = one merge commit with two
parents, and the fork's local commits ride on top. The update is taken and kept only by
`issuekit` (below), never by a typed `git merge`, `git commit` or `git push`. Project
specifics (package layout, validate commands) come from the project's docs — this is the
shape of the work.

## 0. The base repo is recorded

The owner names the base repo once per code repo, through the ask tool with kind `base-repo`
(`repo: "owner/name"` of the CODE repo, never the issue tracker repo). Only the owner's click
records it. Not asked yet → ask it. Answered "No base repo" → an update is refused; stop.

## 1. Triage the delta before taking it

Use the work branch `issuekit worktree <N>` gave you (under push-to-main, the main checkout);
never create a branch of your own. Read the delta with read-only git, from the address the
owner recorded:

```
git fetch --no-tags <address> HEAD
git log --oneline HEAD..FETCH_HEAD
```

Read every commit subject and classify:

- **Code-only vs config/schema/dependency changes.** Diff-stat the sensitive paths
  (manifest/lockfiles, native or infra config, DB migrations). This decides the
  post-sync cost: hot-reloadable, rebuild-needed, or migration-bearing.
- **Work you already did fork-side.** A fix you ported ahead of the base repo (or filed
  for it with a patch) will come back as a near-identical commit — expect a
  conflict whose resolution is "take the base repo's side" so future syncs stay clean.
- **Surprises.** An unexpected commit (odd name, meta/tooling change) gets inspected
  (`git show`) before you take it into a tree you ship from.

## 2. Take the update

- `issuekit branch update <N> --upstream` fetches the base repo's default branch once, merges
  it in the issue's tree and stops BEFORE the commit. It reports the conflicts.
- Resolve them in the files, then run the same command again: a run again checks the saved
  update and does not fetch, so a base repo that moved meanwhile cannot change the update under
  way. Never `git merge`, `git commit` or `git push` by hand.
- Install dependencies of every workspace the delta touches, so the gates can resolve imports
  from packages that were not installed yet.

## 3. The recurring conflict shapes

Years of syncs produce the same four conflicts; recognize them on sight:

1. **Union objects** — a wide literal (a props/state/shell object) where the fork
   added keys on one side and the base repo on the other. Resolution is the union: keep
   both key sets. Never drop a fork-only key to make the diff smaller.
2. **Moved/refactored declarations + fork-only members** — the base repo extracts a type
   or module (e.g. splits a big type into its own file); the fork had added members to
   the old location. Take its refactor, then **re-add the fork-only members in
   the new location**, commented as fork-only. Symptom of missing one: the type
   checker fails on fork code that consumes the member.
3. **Size-cap trips** — the union of both sides pushes a function/file past a lint
   budget (max-lines etc.) that neither side tripped alone. Fix by compacting
   mechanically (dense destructures, extracted helpers), never by weakening the rule.
4. **Both-sides-identical** — the same fix landed on both sides (you ported it, they
   applied your patch). The conflict is often comment-only; take the base repo's wording
   so the next sync is conflict-free.

Fork-only files (new scripts, fork-specific plugins/docs) never conflict — that's the
design reason to prefer additive fork changes over edits to shared files.

## 4. Gate, commit, record

- When no conflict is left, the command prints "review, our side only": the merge diff (our
  conflict resolutions and edits), the files both sides changed, our commits, and our merges (what each of our own merge
  commits changed beyond git's own merge). Review and
  Codex read only that. QA runs on the whole merged tree, so run the **full validate gate of
  every workspace the delta touched**, not just the one you resolved conflicts in.
- Only after QA, review and How far pass, `issuekit commit <N> -m "…"` keeps the update as ONE
  merge commit with two parents (even when no file changed), its message ending with
  `Base-commit: <sha>`. Name the commit for the round: what the base repo's work brings, in
  issue/feature terms — the fork's history is read round-by-round later.
- Nothing is committed before the gates. Publish goes through the normal flow; a pull request
  that carries the update lands as a real merge, never a squash, and the base repo's issue
  numbers are never read as the fork's.
- After the landing, run the project's post-sync verification (test suite, UAT round, device
  check) and record the round: what came in, what conflicted, how it was resolved. The record
  is what makes conflict shapes recognizable next time.

## 5. When NOT to update

- **Never while an agent/test run is live on the same tree** — a merge mid-run
  mutates files under the runner (and with hot-reloading dev servers, mid-flow).
  Queue the sync behind the run.
- **Not before checking the base repo moved again** — it may have advanced while
  you worked; the command fetches when it starts, so read the delta right before running it,
  not from memory.
- Small, frequent syncs beat rare big-bangs: every shape in §3 gets worse
  superlinearly with delta size.

## Division of labor (fork model)

Shared feature work belongs in the base repo; the fork syncs it in. Fixes discovered
fork-side that touch shared code go to the base repo as a filed issue **with the
ready-to-apply patch** (the fork ships its copy immediately; §3.4 absorbs the echo).
If the base repo owns deployment of shared backends, the fork never deploys or re-verifies
them — its gate is code-level parity only.
