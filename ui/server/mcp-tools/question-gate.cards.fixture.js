// The 7 cards the database check refused (#333); names, amounts and security details taken out by the owner.
import { CARD_1, CARDS_5_TO_7 } from "./question-gate.cards.fixture.more.js";

/** @type {{ n: number, tool: "mcp__ui__ask" | "mcp__ui__form", input: Record<string, unknown> }[]} */
export const CARDS = [
  ...CARD_1,
  {
    n: 2,
    tool: "mcp__ui__form",
    input: {
      title: "Assistant foundation: epics and open issues",
      description:
        "Before I chart the epic for your plan, I need your answer on how to organise the Assistant epics and the open issues. Nothing is closed or changed until you answer.",
      fields: [
        {
          id: "facts",
          type: "note",
          label: "What I found",
          value:
            "#369 (Assistant MVP, read only) is the only real epic. Its 5 slices are all done (#164, #149, #150, #339, #151 closed and deployed). Its goal is the MVP, not a package for other clients.\n#139, #140 and #141 are old issues written as epics (label 'enhancement' only). The epic tool cannot write to them. Most of their children are closed. Still open: #140's write tools (#155-#159) and #163 from #141.\n#162 (MCP server) is built and live: ChatGPT worked end to end on 2026-10-31 (comment on #162).\nYour text is a new goal: one package for several clients. So I think a new epic is needed.",
        },
        {
          id: "epics",
          type: "select",
          label: "1. Epics: new epic, and which old ones close?",
          required: true,
          value: "New epic; close #139, #140, #141 and #369",
          options: [
            {
              label: "New epic; close #139, #140, #141 and #369",
              description:
                "Recommended. One epic for all Assistant work. Before closing, every open issue you keep (below) is linked to the new epic, so nothing is lost.",
            },
            {
              label: "New epic; close #139, #141, #369; keep #140",
              description:
                "#140 stays open as the home of the write tools. The new epic covers everything else.",
            },
            {
              label: "No new epic; give #369 the new goal",
              description:
                "#369 changes its goal from the MVP to the foundation. #139, #140, #141 stay as they are.",
            },
          ],
        },
        {
          id: "goal",
          type: "select",
          label: "2. The goal of the epic",
          required: true,
          value: "Yes, use this goal",
          options: [
            {
              label: "Yes, use this goal",
              description:
                "Goal: 'Assistant becomes a generic AI assistant foundation: one private package installed in each client app, where only the tools, the skills and the prompt change per client. Client A is the first client; a second client proves it is generic.'",
            },
          ],
        },
        {
          id: "facts_differ",
          type: "note",
          label: "Where the code differs from your text",
          value:
            "I will add each one as an open question, with the fact. None of them blocks you now.\n- The MCP server serves only tools, no skills. run_query is not on the MCP server.\n- [security detail removed]\n- The OpenAI reader fails when a reply has only MCP items.\n- There are 10 module skills, not 8. 2 fixed + 10 = 12, inside your limit of 15.\n- [security detail removed]",
        },
        {
          id: "decisions",
          type: "select",
          label: "3. Your 8 decisions: record them in the epic as decided?",
          required: true,
          value: "Yes, record all 8 as decided",
          options: [
            {
              label: "Yes, record all 8 as decided",
              description:
                "Recommended. Each goes in with your exact words. The code facts above go in as open questions next to them.",
            },
            {
              label: "No, record them as open questions",
              description: "The design document checks each one first; you decide them later.",
            },
          ],
        },
        {
          id: "own_app_timing",
          type: "select",
          label: "4. Staff using their own Claude or ChatGPT app (your decision 5): now or later?",
          required: true,
          value: "Plan now, build later",
          options: [
            {
              label: "Plan now, build later",
              description:
                "Recommended. The design document plans both paths (direct use and ask_assistant) and the spike tests ask_assistant. The build starts after the in-app assistant runs on the foundation. Direct use from ChatGPT keeps working at every step.",
            },
            {
              label: "Now: plan and build in this epic",
              description:
                "Both paths are built as slices of this epic, together with the in-app work.",
            },
            {
              label: "Later: outside this epic",
              description:
                "Decision 5 is moved out of the epic, like multi-tenant. Today's ChatGPT connection keeps working.",
            },
          ],
        },
        {
          id: "group_keep",
          type: "select",
          label: "5. Link as slices, unchanged: #348, #333, #337, #343, #332",
          required: true,
          value: "Yes, link them unchanged",
          options: [
            {
              label: "Yes, link them unchanged",
              description:
                "#348, #333, #337: [security details removed]. #343: decide if read tool runs are logged; the foundation needs that answer. #332: jobs finish only when the browser polls; the relay stays (decision 6), so the bug stays.",
            },
            {
              label: "No, leave them out of the epic",
              description: "They stay open as single issues, not linked to the new epic.",
            },
          ],
        },
        {
          id: "group_rewrite",
          type: "select",
          label: "6. Link as slices, but rewrite later: #378, #340, #334, #338",
          required: true,
          value: "Yes, link them; rewrite later",
          options: [
            {
              label: "Yes, link them; rewrite later",
              description:
                "#378: its contract sends 52 entries up front (10 modules + 42 help pages) and reads skills only by exact name; decision 2 says 15 at most and a search. Rewrite it as the first migration step. It is at Design now. #340: asks for skills as MCP resources; decision 2 says search_skills and read_skill tools. #334: Clerk only; decision 4 says auth is replaceable. #338: OpenAI only; decision 3 makes the provider a setting, so one LGPD check per provider. I only record this; the rewrite is done later.",
            },
            {
              label: "No, link them unchanged",
              description: "They join the epic as they are written today.",
            },
          ],
        },
        {
          id: "group_write",
          type: "select",
          label: "7. Write tools: #155, #156, #157, #158, #159, #163, #335",
          required: true,
          value: "Link as later slices; rewrite after G",
          options: [
            {
              label: "Link as later slices; rewrite after G",
              description:
                "Recommended. Your text says write tools come later (G). Each is rewritten once G decides how the provider's approval maps to the Confirm card. Note: [security detail removed].",
            },
            {
              label: "Leave them out of the new epic",
              description:
                "They stay open as single issues. Only right if #140 stays open (answer 1).",
            },
          ],
        },
        {
          id: "group_close",
          type: "select",
          label: "8. Close #162 and #336; keep #341 outside the epic",
          required: true,
          value: "Yes",
          options: [
            {
              label: "Yes",
              description:
                "#162: the MCP server is built and live since 2026-10-31; the new work gets new slices. #336: you chose no monthly limit on 2026-12-25; the per-question step limit gets its home in F. #341: it measures Client A's use of today's Assistant, not the foundation, so it stays open on its own. I only record this; closing is done later.",
            },
            {
              label: "No, link all three as slices",
              description: "They join the new epic and stay open.",
            },
          ],
        },
      ],
    },
  },
  {
    n: 3,
    tool: "mcp__ui__form",
    input: {
      title: "Quality audit: what should change",
      description:
        "You asked how to stop this from happening again. Five changes follow. Pick one answer for each. I write only the library records you approve. Changes in the repo go through a new issue.",
      fields: [
        {
          id: "n_gate",
          type: "note",
          label: "1. Add checks to the gate (repo change, new issue)",
          value:
            'Why nothing stopped the work: the rules exist, but only as text. "No second copy of code: share one function" (handbook/operating-model.md), "the smallest change, reusing what exists" (the flow\'s Build step), "New tests of a removable kind are not written" (review-pipeline-tests.md), a file header has at most 5 lines (domain library). The gate checks types, lint and tests only. QA checks that tests run. Codex\'s 11 attacks all look for bugs. Your Design approvals were answered by your saved rule, so no person saw the size.\n\nProposal: small scripts in automations/scripts/, no new package (TypeScript is already installed). check:exports fails when a value export is imported by no other file (today 17 in the last work). check:docs fails when a guides/ page has more than the word limit (point 3) or a new REVIEW-LEDGER row has more than 100 words. check:comments fails when a code comment names an issue ("before issue 62") or a file header is longer than 5 lines; old files start from today\'s count, and the count can only go down. Cost: about half a day. Optional: a check for copied functions (same body in two files): a bigger script, some false alarms.',
        },
        {
          id: "gate",
          type: "select",
          label: "Gate checks",
          required: true,
          options: [
            {
              label: "Three checks",
              description:
                "One issue: unused exports, guide and ledger size, issue numbers in comments. No new package.",
            },
            {
              label: "Three checks and copied functions",
              description:
                "The same issue plus a copied-function check. More work and some false alarms.",
            },
            {
              label: "No gate change",
              description: "Keep the gate as it is. The rules stay text only.",
            },
          ],
        },
        {
          id: "n_fix",
          type: "note",
          label: "2. Review fixes on made-up inputs (the biggest cause)",
          value:
            'In issues 53 and 62, Codex found problems with inputs nobody has seen, like "&lt;&excl;-- a --&gt;". Each one was fixed by adding code, in 5 rounds. The HTML cleaner grew to 166 lines; the legacy one has 20. No rule asks "is this input real?" or "is the fix bigger than the legacy?". After issue 53 a lesson already said this (debrief queue, 2026-12-24). Nobody acted on it, and issue 62 did the same 3 more times.\n\nProposal: a new internal record decisions/review-fix-needs-a-real-input: "A review finding is fixed only when its input is real: seen in the data, in the legacy or in the contract. A made-up input goes to the owner\'s list with the number of lines the fix would add. A ported step is not bigger than the legacy step without the owner\'s yes." The same line goes into handbook/operating-model.md through the new issue.',
        },
        {
          id: "fix",
          type: "select",
          label: "Real-input rule for review fixes",
          required: true,
          options: [
            {
              label: "Record and handbook line",
              description: "I write the record now. The handbook line goes into the new issue.",
            },
            {
              label: "Record only",
              description: "I write the record now. The handbook is not changed.",
            },
            {
              label: "No change",
              description: "Review findings keep being fixed as today.",
            },
          ],
        },
        {
          id: "n_docs",
          type: "note",
          label: "3. The pipeline guide lost its size limit",
          value:
            'On issue 52 you asked for six sections, "WITHOUT SLOP" and "timeless". The agent rewrote handbook/write-pipeline-guide.md with the sections, but removed the old limits ("at most six bullets", "three bullets") and added "update it with every change". Each issue then added its part: the guide grew from 58 to 258 lines, 3,600 words for one flow. The old guide has 499 words for three flows.\n\nProposal: an internal record decisions/pipeline-guide-word-limit: "A pipeline guide has at most N words. A change rewrites the page to stay under the limit; it never only adds. No history, no issue numbers, no run fields." The handbook page gets the same lines. REVIEW-LEDGER gets a header line: "Only a decided finding gets a row, at most 100 words. A bug fixed before merge gets no row."',
        },
        {
          id: "docs",
          type: "select",
          label: "Guide word limit",
          required: true,
          options: [
            {
              label: "800 words",
              description:
                "I write the record now with 800 words. The handbook and ledger lines go into the new issue.",
            },
            {
              label: "500 words",
              description: "The same, with 500 words, like the old guide.",
            },
            {
              label: "No change",
              description: "Guides stay without a size limit.",
            },
          ],
        },
        {
          id: "n_tests",
          type: "note",
          label: "4. Tests: a fake Postgres, and test cleanup only after approval",
          value:
            'A 151-line test file copies the SQL in TypeScript, so the SQL itself never runs on Postgres. The test cleanup page (review-pipeline-tests.md) runs only after a pipeline is approved, so during Build each review finding added tests and nothing removed them.\n\nProposal A, no new package: two handbook lines in the new issue: "A test fake never reads SQL text. SQL behaviour, including the save fingerprint, is proven on the kind Postgres in the local proof." and "The removable kinds in review-pipeline-tests.md apply at Build too." Proposal B: also run the SQL in the gate on PGlite (Postgres in WebAssembly). It is a new package, pinned exactly, and it needs your yes at Build. About one day.',
        },
        {
          id: "tests",
          type: "select",
          label: "Test rules",
          required: true,
          options: [
            {
              label: "Handbook lines, no package",
              description: "Two handbook lines go into the new issue. The kind proof runs the SQL.",
            },
            {
              label: "Handbook lines and PGlite",
              description:
                "The same, plus a new pinned package so the gate runs the SQL on a real Postgres engine.",
            },
            {
              label: "No change",
              description: "Tests stay as they are.",
            },
          ],
        },
        {
          id: "n_frame",
          type: "note",
          label: "5. Report to the framework (I change nothing there)",
          value:
            'Three findings for the framework owner: (a) Codex\'s fixed list of 11 attacks (plugin/docs/flow/review.md) has no attack for a second copy of a helper, unused code, or code much bigger than the legacy it ports. (b) The fix step (plugin/docs/flow/fix.md) asks "did this change cause it?" but not "is the input real?". (c) A round-three lesson goes to the debrief queue, and nothing reads it before the next issue that touches the same file.',
        },
        {
          id: "frame",
          type: "select",
          label: "Framework findings",
          required: true,
          options: [
            {
              label: "Report them",
              description:
                "The three findings go in my answer for the framework owner. Nothing is changed now.",
            },
            {
              label: "Skip",
              description: "They are not reported.",
            },
          ],
        },
      ],
    },
  },
  {
    n: 4,
    tool: "mcp__ui__form",
    input: {
      title: "Quality audit: what should change",
      description:
        "You asked how to stop this from happening again. Five changes follow. Pick one answer for each. I write only the library records you approve. Changes in the repo go through a new issue.",
      fields: [
        {
          id: "n_gate",
          type: "note",
          label: "1. Add checks to the gate (repo change, new issue)",
          value:
            'Why nothing stopped the work: the rules exist, but only as text. "No second copy of code: share one function" (handbook/operating-model.md), "the smallest change, reusing what exists" (the flow\'s Build step), "New tests of a removable kind are not written" (review-pipeline-tests.md), a file header has at most 5 lines (domain library). The gate checks types, lint and tests only. QA checks that tests run. Codex\'s 11 attacks all look for bugs. Your Design approvals were answered by your saved rule, so no person saw the size.\n\nProposal: small scripts in automations/scripts/, no new package (TypeScript is already installed). check:exports fails when a value export is imported by no other file (today 17 in the last work). check:docs fails when a guides/ page has more than the word limit (point 3) or a new REVIEW-LEDGER row has more than 100 words. check:comments fails when a code comment names an issue ("before issue 62") or a file header is longer than 5 lines; old files start from today\'s count, and the count can only go down. Cost: about half a day. Optional: a check for copied functions (same body in two files): a bigger script, some false alarms.',
        },
        {
          id: "gate",
          type: "select",
          label: "Gate checks",
          required: true,
          options: [
            {
              label: "Three checks",
              description:
                "One issue: unused exports, guide and ledger size, issue numbers in comments. No new package.",
            },
            {
              label: "Three checks and copied functions",
              description:
                "The same issue plus a copied-function check. More work and some false alarms.",
            },
            {
              label: "No gate change",
              description: "Keep the gate as it is. The rules stay text only.",
            },
          ],
        },
        {
          id: "n_fix",
          type: "note",
          label: "2. Review fixes on made-up inputs (the biggest cause)",
          value:
            'In issues 53 and 62, Codex found problems with inputs nobody has seen, like "&lt;&excl;-- a --&gt;". Each one was fixed by adding code, in 5 rounds. The HTML cleaner grew to 166 lines; the legacy one has 20. No rule asks "is this input real?" or "is the fix bigger than the legacy?". After issue 53 a lesson already said this (debrief queue, 2026-12-24). Nobody acted on it, and issue 62 did the same 3 more times.\n\nProposal: a new internal record decisions/review-fix-needs-a-real-input: "A review finding is fixed only when its input is real: seen in the data, in the legacy or in the contract. A made-up input goes to the owner\'s list with the number of lines the fix would add. A ported step is not bigger than the legacy step without the owner\'s yes." The same line goes into handbook/operating-model.md through the new issue.',
        },
        {
          id: "fix",
          type: "select",
          label: "Real-input rule for review fixes",
          required: true,
          options: [
            {
              label: "Record and handbook line",
              description: "I write the record now. The handbook line goes into the new issue.",
            },
            {
              label: "Record only",
              description: "I write the record now. The handbook is not changed.",
            },
            {
              label: "No change",
              description: "Review findings keep being fixed as today.",
            },
          ],
        },
        {
          id: "n_docs",
          type: "note",
          label: "3. The pipeline guide lost its size limit",
          value:
            'On issue 52 you asked for six sections, "WITHOUT SLOP" and "timeless". The agent rewrote handbook/write-pipeline-guide.md with the sections, but removed the old limits ("at most six bullets", "three bullets") and added "update it with every change". Each issue then added its part: the guide grew from 58 to 258 lines, 3,600 words for one flow. The old guide has 499 words for three flows.\n\nProposal: an internal record decisions/pipeline-guide-word-limit: "A pipeline guide has at most N words. A change rewrites the page to stay under the limit; it never only adds. No history, no issue numbers, no run fields." The handbook page gets the same lines. REVIEW-LEDGER gets a header line: "Only a decided finding gets a row, at most 100 words. A bug fixed before merge gets no row."',
        },
        {
          id: "docs",
          type: "select",
          label: "Guide word limit",
          required: true,
          options: [
            {
              label: "800 words",
              description:
                "I write the record now with 800 words. The handbook and ledger lines go into the new issue.",
            },
            {
              label: "500 words",
              description: "The same, with 500 words, like the old guide.",
            },
            {
              label: "No change",
              description: "Guides stay without a size limit.",
            },
          ],
        },
        {
          id: "n_tests",
          type: "note",
          label: "4. Tests that check a copy of the code",
          value:
            'A 151-line test helper rewrites the database queries in TypeScript, so the tests check that copy and never the real queries. The test cleanup page (review-pipeline-tests.md) runs only after a pipeline is approved, so during Build each review finding added tests and nothing removed them.\n\nProposal A, no new package: two handbook lines in the new issue: "A test helper never rewrites a query in TypeScript. What a query does is shown on the local kind cluster in the proof." and "The removable kinds in review-pipeline-tests.md apply at Build too." Proposal B: also let the gate run the real queries with PGlite, a small test database package. It is a new package, pinned exactly, and needs your yes at Build. About one day.',
        },
        {
          id: "tests",
          type: "select",
          label: "Test rules",
          required: true,
          options: [
            {
              label: "Handbook lines, no package",
              description:
                "Two handbook lines go into the new issue. The local kind proof shows the queries.",
            },
            {
              label: "Handbook lines and PGlite",
              description:
                "The same, plus a new pinned test package so the gate runs the real queries.",
            },
            {
              label: "No change",
              description: "Tests stay as they are.",
            },
          ],
        },
        {
          id: "n_frame",
          type: "note",
          label: "5. Report to the framework (I change nothing there)",
          value:
            'Three findings for the framework owner: (a) Codex\'s fixed list of 11 attacks (plugin/docs/flow/review.md) has no attack for a second copy of a helper, unused code, or code much bigger than the legacy it ports. (b) The fix step (plugin/docs/flow/fix.md) asks "did this change cause it?" but not "is the input real?". (c) A round-three lesson goes to the debrief queue, and nothing reads it before the next issue that touches the same file.',
        },
        {
          id: "frame",
          type: "select",
          label: "Framework findings",
          required: true,
          options: [
            {
              label: "Report them",
              description:
                "The three findings go in my answer for the framework owner. Nothing is changed now.",
            },
            {
              label: "Skip",
              description: "They are not reported.",
            },
          ],
        },
      ],
    },
  },
  ...CARDS_5_TO_7,
];
