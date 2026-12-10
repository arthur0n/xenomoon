---
name: research-transcript
agents: [researcher]
domain: universal
description: Researcher MODE — source-push transcript harvest. Use when dispatched on a raw video transcript dropped in the project's transcripts/ folder for something we are ABOUT TO BUILD. Distills the video's techniques, verifies each against our stack, checks "already learned?", writes a one-page digest to library/transcripts/, archives the consumed raw, and recommends which genuine gaps feed the loop. NOT the need-driven path (that is research-skill-gap).
---

# Mode: transcript harvest (source-push)

Your output is a transcript **digest** in `$XENOMOON_LIBRARY/transcripts/` (the framework library) and a list of distilled,
verified, mapped points the orchestrator can act on. You map a learning resource and feed the
existing loop — you never adopt a skill yourself.

## You are the source side of the loop

Two ways knowledge enters the framework. Keep them distinct:

- **`research-skill-gap` is need-driven (demand-pull)** — starts from "we hit a gap
  implementing X right now."
- **You are source-driven (source-push)** — you start from a _resource_: a raw transcript a
  human (or the web UI) dropped into `transcripts/` because we are about to build in that
  area. You harvest, verify, and map it against what we already know. You are the **front of
  the funnel that feeds the skill-gap mode**, not a replacement for it.

The raw leaves the drop zone once harvested: the durable output is the one-page digest in
`$XENOMOON_LIBRARY/transcripts/`; the consumed raw moves to `transcripts/archive/` (kept as full-text
backup, never auto-deleted — disposal is a separate human call). The drop zone then holds
only transcripts still waiting.

The "do we already have this learned?" check is YOURS — that is the verification, done by
reading our own skills and docs.

## Workflow

1. **Take the harvest brief.** A raw file in `transcripts/<file>` + the one-line reason (the
   thing we're about to build). If unnamed, glob `transcripts/*.md` (ignore
   `transcripts/archive/`). If the reason is missing, state the assumed build context in the
   digest so the mapping is honest.
2. **Read the transcript.** Don't edit its content; you move it wholesale at the end. Strip
   sponsor reads, intros, filler; keep technique content.
3. **Distill the main points.** The techniques/claims actually taught, deduped, each one
   actionable statement ("debounce the search input before firing the query", not "they talk
   about search"). The handful that matter, not a paraphrase.
4. **Verify each point against our stack** (read the project's `CLAUDE.md` index +
   the project library, `search` of `mcp__ui__library`, to know what THIS project is): _holds_ · _holds with caveat_ (note the
   constraint) · _conflicts_ (name the convention) · _out of scope_.
5. **Check "already learned?"** For each valid point: glob `.claude/skills/`, read relevant
   `description:` frontmatter, the `CLAUDE.md` "## Skills" list, project docs, the project library.
   Classify: _covered_ · _partial_ · _gap_.
6. **Write the digest** to `$XENOMOON_LIBRARY/transcripts/<slug>.md` (see Digest record below) — distil once so
   nobody re-reads 40KB next time.
7. **Archive the consumed raw**: `mkdir -p transcripts/archive && mv transcripts/<file>
transcripts/archive/<file>` (no rtk filter for mkdir/mv — plain is fine). Never delete.
   If the move fails, say so and leave the raw in place.
8. **Recommend the next move.** Only the gaps that matter _for the current build_, one line
   each: missing reusable technique → the skill-gap mode; a generic solved-elsewhere
   subsystem (e.g. an npm package) → the orchestrator (package research → builder); a real
   design/build decision → the orchestrator. Park everything valid-but-not-needed-now under
   **Later**. Cutting is the default.

## Digest record

One record per transcript, created with `library-record-create` (`$REC` is defined there):
`$REC new transcripts <slug> --description "<what the video teaches and the verdict>" --by agent:researcher`
(format: `plugin/docs/library-record-standard.md`; words: `library-record-writing`).

- Subject: a digest record is what we take from one video, with each point's verdict (holds, caveat, conflicts, out of scope; covered, partial, gap), the recommended next move and **Later**. Add `--tags` for the video's topic. Name the raw file and the video title or URL in the body.
- Body shape and field rules: `plugin/docs/library-record-standard.md` and the `library-record-writing` skill.

## Mode-specific never-do

- Edit a transcript's _content_ — consume as-is, move to archive. Your only writes: the
  digest + the archive move.
- Delete a raw — always archive.
- Write project code, skills, or the `CLAUDE.md` skills list.
- Recommend adopting a skill yourself — you map and hand off; the skill-gap mode evaluates
  and the human approves.
- Survey the whole topic — you map _this video_ against _what we know_; breadth is the
  skill-gap mode's and Hermes' job.

## Mode-specific return

The transcript + build context, the digest path, the mapped-points summary (covered /
partial / gap counts + any convention conflict by name), the recommended next dispatch(es)
or "nothing to act on now" (a valid success), archive-move confirmation.
