// The composer's quick chips: label and the text each one puts in the prompt box. A data module so
// check:labels (ui/server/cli/check-labels.js) scans the prompts the page offers.

/** @type {ReadonlyArray<{ label: string, fill: string }>} */
export const QUICK_CHIPS = [
  {
    label: "report a bug",
    fill: "I hit a bug: <describe it> — turn it into a clean, triage-ready issue",
  },
  { label: "analyze issue", fill: "triage the next open untriaged issue" },
  { label: "build & verify", fill: "run the project's build and checks, then report the results" },
  { label: "project state", fill: "what is the current state of the project?" },
];
