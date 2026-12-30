// Cards 5 to 7 of the #333 replay, the exact tool input of each (see question-gate.cards.fixture.js).

/** @type {{ n: number, tool: "mcp__ui__ask" | "mcp__ui__form", input: Record<string, unknown> }[]} */
export const CARD_1 = [
  {
    n: 1,
    tool: "mcp__ui__ask",
    input: {
      issue: 379,
      question: "May I write the 29 old product-cost bills into the live database now?",
      why: "#379 is merged and deployed; the 14 sales approved before it have no bill, and only this one-time write adds them. It is a database write, so it needs your own yes.",
      options: [
        {
          label: "Yes, write the 29 bills",
          meaning:
            "An agent runs once, in client-app/api: npx tsx scripts/bill-approved-sales.ts --apply ~/client-379-bills.json. It adds 29 rows to the ledger (26 supplier bills + 3 store-stock bills, 14 sales, [amount]) and updates the actual cost of 26 goods cost rows. Undo: the same script with --undo ~/client-379-bills.json. Then an agent runs the proof.",
        },
        {
          label: "No, do not write",
          meaning:
            "Nothing is written. The bills page shows bills only for sales approved from now on; the 14 old sales stay without bills and #379 stays open at the proof.",
        },
      ],
      recommendation:
        "Yes, write the 29 bills: the read-only dry run just now on the deployed code gave the same 29 bills / 14 sales / [amount] as before, 0 sale bills exist yet, and the write has a tested undo.",
      defaultAction:
        "I write nothing and #379 waits at the proof; I go on with the Design of #362 meanwhile.",
    },
  },
];

/** @type {{ n: number, tool: "mcp__ui__ask" | "mcp__ui__form", input: Record<string, unknown> }[]} */
export const CARDS_5_TO_7 = [
  {
    n: 5,
    tool: "mcp__ui__form",
    input: {
      title: "CLAUDE.md, edit 1: What it is",
      description:
        "CLAUDE.md is still the empty template. Nothing is written until you approve each edit; this is the first section.",
      fields: [
        {
          id: "facts",
          label: "What the project has today",
          type: "note",
          value:
            "One tracked file, README.md. No code and no package.json yet. So most of the template has no answer yet, and I will not invent one.",
        },
        {
          id: "proposal",
          label: "Proposed text (taken from your README)",
          type: "note",
          value:
            "The ontology tooling: a data model file per client, checked against the database schema, and the generator that turns it into skills.\n\n- Built with: not chosen yet (no code).\n- This project runs inside the Xenomoon framework: its agents, skills and the hub come from it.",
        },
        {
          id: "decision",
          label: "Write this section?",
          type: "select",
          required: true,
          options: [
            {
              label: "Write it as proposed",
              description: "Replaces the two placeholders in this section with the text above.",
            },
            {
              label: "Write it with my changes",
              description: "I use your words from the box below in place of the proposed text.",
            },
            {
              label: "Leave it open",
              description: "The section keeps its placeholders for now.",
            },
          ],
        },
        {
          id: "words",
          label: "Who uses it, what is it built with, or any correction (optional)",
          type: "textarea",
          placeholder:
            "The README does not say who uses it. Add it here if you want it in the file.",
        },
      ],
    },
  },
  {
    n: 6,
    tool: "mcp__ui__form",
    input: {
      title: "CLAUDE.md, edit 5: Conventions",
      description:
        "Four edits are answered. This section lists one document per area, and this repo has no such documents yet.",
      fields: [
        {
          id: "proposal",
          label: "Proposed text",
          type: "note",
          value:
            "An index. Each area has its own doc; one line per doc.\n\nNone yet. The change that writes the first conventions doc adds its line here.\n\nThe example lines for UI, Backend, Database and Testing are removed.",
        },
        {
          id: "decision",
          label: "Approve this text?",
          type: "select",
          required: true,
          options: [
            {
              label: "Approve it",
              description: "The five placeholder lines are replaced by the text above.",
            },
            {
              label: "Change it first",
              description: "I apply your correction from the box below.",
            },
            {
              label: "Leave it open",
              description: "The placeholders stay as they are.",
            },
          ],
        },
        {
          id: "words",
          label: "Correction (optional)",
          type: "textarea",
        },
      ],
    },
  },
  {
    n: 7,
    tool: "mcp__ui__form",
    input: {
      title: "Three library entries to start project-c",
      description:
        "You asked for library entries instead of text in CLAUDE.md, and an entry is saved only after your yes on its exact text. No file is edited: not CLAUDE.md, not .gitignore.",
      fields: [
        {
          id: "entry_1",
          label: "Entry 1: What this project aims at",
          type: "note",
          value:
            "This project builds one ontology package that is set up again for each client, not rebuilt for each one.\n\nWhy: Scripts shared between client projects by copying files drift apart. One package replaces the copies.\n\nContext: It may become open source later, if it works well; that is not decided.\n\nConsequences: The owner and the agent review this aim every week until version 1.0.",
        },
        {
          id: "decision_1",
          label: "Save entry 1?",
          type: "select",
          required: true,
          options: [
            {
              label: "Approve",
              description: "This exact text goes to the library tool as an internal record.",
            },
            {
              label: "Change it",
              description: "Not saved as shown. I use your correction from the box at the end.",
            },
            {
              label: "Drop it",
              description: "This entry is not created.",
            },
          ],
        },
        {
          id: "entry_2",
          label: "Entry 2: What goes in the package and what stays in each project",
          type: "note",
          value:
            "The package holds the code every client shares; each client project holds its own model, settings and credentials.\n\nWhy: Fixed paths, a fixed extension key and a single table format tie the code to one project. As settings, they let the same code serve every client.\n\nContext:\n- In the package: the model format, the check, the generator, the locks and the skeleton command, as one command-line tool; a choice of schema readers; an optional reader of join facts; the reader of the settings file.\n- In each project: the credentials, one small settings file (paths, extension key, which reader), the model, its locks, the generated skill and document, and anything specific to that app.\n\n(Taken from the review you pasted. I have not checked it against the code. Your yes makes this split the decision.)",
        },
        {
          id: "decision_2",
          label: "Save entry 2?",
          type: "select",
          required: true,
          options: [
            {
              label: "Approve",
              description:
                "The split becomes the project's decision, and the text goes to the library tool without the last line in brackets.",
            },
            {
              label: "Change it",
              description: "Not saved as shown. I use your correction from the box at the end.",
            },
            {
              label: "Drop it",
              description: "This entry is not created. The split stays a proposal for the epic.",
            },
          ],
        },
        {
          id: "entry_3",
          label: "Entry 3: No client names in this repo",
          type: "note",
          value:
            "No client name goes into this repo: not in code, tests, docs, issues or commit messages.\n\nWhy: A name stays in the git history after it is deleted, and that would block making the repo open source.\n\nConsequences: Tests and examples use small made-up models.",
        },
        {
          id: "decision_3",
          label: "Save entry 3?",
          type: "select",
          required: true,
          options: [
            {
              label: "Approve",
              description: "This exact text goes to the library tool as an internal record.",
            },
            {
              label: "Change it",
              description: "Not saved as shown. I use your correction from the box at the end.",
            },
            {
              label: "Drop it",
              description: "This entry is not created.",
            },
          ],
        },
        {
          id: "after",
          label: "What happens after your answer",
          type: "note",
          value:
            "The library tool will probably refuse to save for now, because .gitignore does not yet have the line .claude/library/. I will not work around that: your approved texts are kept word for word until that line is in.\n\nThe current state, the tests and the order of work are not in these entries, because they change. They fit an epic later.",
        },
        {
          id: "words",
          label: "Corrections, or an entry that is missing (optional)",
          type: "textarea",
          placeholder: "For example: entry 2, the join facts stay in each project",
        },
      ],
    },
  },
];
