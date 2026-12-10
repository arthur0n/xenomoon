---
name: library-record-search
agents: [researcher, junior-analyst, senior-analyst]
domain: universal
description: Search library records by tag, status, kind or a word, with no database — a small CLI filters the frontmatter, then you judge meaning by reading the descriptions. Use when `library-first` points you at the library and the kind indexes are too many to read, or when you need every record with one tag or status (e.g. all `draft`).
---

# Search records

`REC` is `node "$XENOMOON_LIBRARY/../../ui/server/cli/library-records.js"`; it searches the
framework library. `search` also reads this project's domain library
(`$XENOMOON_DOMAIN_LIBRARY`, read-only); `--domain-root ""` skips it. A project library is
searched with the tool `mcp__ui__library` (`{ action: "search", query }`; `project-library`).

1. **Filter mechanically** — `search` (fields: `plugin/docs/library-record-standard.md`), any mix of filters, each narrows. For a plain list, read the generated `<kind>/index.md`:

   ```bash
   $REC search --tag queue --status stable
   $REC search --kind verdicts --text retries
   ```

   One line per hit: `[<library>] kind/slug (status) [tags] — description`; `<library>` is the
   root the record lives in (framework, project or domain library).

2. **Judge meaning yourself** — read the descriptions; open only the records whose verdict
   bears on the question. A `deprecated` hit is history: follow the record that supersedes it
   (`$REC search --text <old-slug>` also matches `supersedes` / `amends` lists).

Done when: you name the records that answer the question, or state "none found" and propose
one (the `library-first` output line).
