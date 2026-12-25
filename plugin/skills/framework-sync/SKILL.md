---
name: framework-sync
agents: [orchestrator]
domain: universal
description: Pull framework updates DOWN into this consumer repo — review the incoming commits, take the update with `issuekit branch update <N> --upstream`, resolve every conflict by judgement (spine, identity and packs go to the framework), run the agnostic gate and validate, then keep it with `issuekit commit`. Never pushes, never touches the trunk by hand. Load when syncing an install with the framework, or when a sync left conflicts to resolve.
---

# Riding the framework's updates without re-forking it

The framework moves; a consumer rides those updates rather than drifting away from them. The
mechanical parts are deterministic — update, gate, validate — but **the merge is analysis,
not a recipe.** You decide, conflict by conflict, what is the framework's to win and what is a
genuine local fix worth keeping. That judgement is why this is not a script.

## The one rule the analysis serves

**The spine and the domain packs are AGNOSTIC, and the framework owns them.** A consumer must not
fork them into a project-specific variant. A project's facts — its stack, conventions, commands,
tenancy — live in the project's own `CLAUDE.md`, never baked into a tracked framework file.

So on conflict, **theirs almost always wins.** The rare exception is a real framework bug you fixed
locally and intend to send upstream.

## 0. What you are syncing, exactly

The framework is the **base repo** of this consumer repo. It is named once per code repo by the
owner, through the ask tool with kind `base-repo` (`repo: "owner/name"` of the CODE repo, never the
issue tracker repo); only the owner's click records it. Not asked yet → ask it. Answered "No base
repo" → an update is refused; stop. A sync that guesses its own source is not reproducible, so
never infer it: the command below uses the recorded address.

One input remains:

| input     | what it is                                                           |
| --------- | -------------------------------------------------------------------- |
| `project` | the bound project's name, which feeds the gate's hardcoding tripwire |

## 1. Preflight — deterministic, and it stops the run

- Work in the issue's tree (`issuekit worktree <N>`; under push-to-main, the main checkout). Never
  create a branch of your own and never touch the trunk by hand.
- Clean tree (`git status --porcelain` empty). Not clean → stop; the changes are finished or set
  aside first.
- The recorded base repo **must be the framework.** Pointing at this repo's own origin, or at the
  engine source the framework was forked from, means the sync is running in the wrong direction —
  stop and tell the owner.

## 2. Read what is landing

Read-only first: `git fetch --no-tags <recorded address> HEAD`, then
`git log --oneline --reverse HEAD..FETCH_HEAD`. Empty means already current — say so and stop.

Otherwise skim `git diff --stat HEAD..FETCH_HEAD` and **summarise it for the human before
touching anything**: spine refactor, a new CORE skill or hook, a pack change, identity. If something
looks like it would regress this consumer, name it now, not after the update.

This step is a checkpoint, not a rubber stamp. A sync that surprises the human afterwards was not
reviewed.

## 3. Take the update

`issuekit branch update <N> --upstream`. It fetches the base repo's default branch once, merges it
in the issue's tree and stops BEFORE the commit. Never type `git merge`, `git commit` or `git push`.

## 4. Resolve each conflict by judgement

It lists the conflicts. **Never blanket `-X theirs` or `-X ours`.** Decide each file:

| what conflicted                                                                                                                                            | resolution                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| the spine (`ui/**`), the framework's identity (its index page, stylesheet, emblem/favicon assets), a domain pack (`domains/<name>/**`), CORE (`plugin/**`) | **theirs** — `git checkout --theirs -- <file>` then `git add <file>`                                                                   |
| a genuine local framework bug-fix you mean to keep (an ENOENT guard the framework lacks, say)                                                              | keep ours for that hunk, **and note it for upstreaming** — a consumer-local patch that never goes up re-conflicts on every single sync |
| anything project-specific that crept into a tracked framework file                                                                                         | strip it. It belongs in the project's own `CLAUDE.md`                                                                                  |

Show the human the conflict list and your per-file decision, then run the same command again: a run
again checks the saved update and does not fetch. Repeat until it prints "review, our side only"
(the merge diff, the files both sides changed, our commits, our merges: what each of our own
merge commits changed beyond git's own merge). Review and Codex read only that.

## 5. The agnostic gate — run it, read it, never eyeball it

**Run it from the repo ROOT, not from wherever you happen to be:**

```bash
cd "$(git rev-parse --show-toplevel)" && bash scripts/check-spine-agnostic.sh --project <name>
```

A relative path resolves against the current directory, so from any subdirectory the script "is not
present" even though it is — and you would fall through to the weaker fallback below at exactly the
step that is supposed to be deterministic. The script exits non-zero and prints offenders when
engine identity or the project's own name has leaked into the spine.

**Only if the script genuinely does not exist** — a consumer adopting this flow for the first time
receives both the skill and the gate through this very sync — run these three inline, from the root:
engine payload (`git ls-files -- '*.tscn' '*.gd' '*.import' '*.godot'`, any output is a leak); game
role-map keys (`git grep -nIE '"(game|level)-designer"[[:space:]]*:' -- '*.js'`, any hit is a leak);
and hardcoding (`git grep -niE '<name>' -- domains plugin ui/server`, case-insensitive).

**Say in the report that you used the fallback.** It is a weaker check than the script: the script
derives the project's terms from `.xenomoon.json` rather than taking one name you passed it, so the
inline version misses every term you did not think to type. Once the sync lands, the script is there
— re-run the real gate before it is published.

A failure here is a resolution mistake from step 4 — take theirs, or remove the project string, and
re-run until clean. **Never route around it.**

## 6. Validate, then commit

`npm run validate` on the merged tree (QA runs on the whole of it). If it fails, fix what the update
broke. Nothing is committed before it is green, and review has read the "our side only" text. Then
`issuekit commit <N> -m "…"` keeps the update as ONE merge commit with two parents, its message
ending with `Base-commit: <sha>`, after the usual gates (QA, review, How far).

## 7. Report, and STOP

How many commits came in · which files conflicted and how you resolved each · gate clean · validate
green · the merge commit. Publishing goes through the normal flow, and a pull request that carries
the update lands as a real merge, never a squash. The base repo's issue numbers are never read as
this repo's.

**Your authority ends at the commit.**

## Never

- **Never push, and never merge into the trunk by hand.** Publishing is the flow's and the human's.
- **Never create your own branch, and never commit before the gates.**
- **Never blanket `-X theirs` / `-X ours`.** File-by-file, with visible reasoning — that analysis is
  the entire reason a model does this instead of a script.
- **Never resolve a spine, identity or pack conflict as OURS** to preserve a consumer's flavour.
  That is how a fork starts.
- **Never silence the gate**, and never bake project specifics into a tracked framework file.
