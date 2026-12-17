// The deploy-check <issue#> line, written and read back (#201): every line issueDeployLine can
// write reads back to its own verdict; a line it does not know is never "deployed".
import { test } from "node:test";
import assert from "node:assert/strict";
import { issueDeployLine, readIssueDeployLine } from "./issuekit-plumb.deploy.js";

const SHA = "a".repeat(40);
const RUN = "https://github.com/o/r/actions/runs/31";
/** @param {import("./deployed.js").IssueDeployVerdict | null} v @param {string} [landing] */
const written = (v, landing) => issueDeployLine("7", "deploy.yml", "main", v, landing).line;

test("deploy line round trip: every written line reads back to its verdict, also behind other output", () => {
  const cases = /** @type {[string, import("./issuekit-plumb.deploy.js").IssueDeployRead][]} */ ([
    [
      written({ state: "deployed", sha: SHA, url: RUN }),
      { state: "deployed", sha7: "aaaaaaa", url: RUN },
    ],
    [written({ state: "waiting", url: RUN }), { state: "waiting", workflow: "deploy.yml", runId: 31, url: RUN }], // prettier-ignore
    [written({ state: "waiting", url: `${RUN}?pr=1` }), { state: "waiting", workflow: "deploy.yml", runId: 31, url: `${RUN}?pr=1` }], // prettier-ignore
    [written({ state: "waiting", url: "https://x/other" }), { state: "waiting", workflow: "deploy.yml", runId: null, url: "https://x/other" }], // prettier-ignore
    [written({ state: "waiting" }), { state: "waiting", workflow: "deploy.yml", runId: null, url: "" }], // prettier-ignore
    [written({ state: "failed", sha: SHA, url: RUN, failedJob: "Deploy (API) / push" }, "c".repeat(40)), { state: "failed", job: "Deploy (API) / push", sha7: "aaaaaaa", landing7: "ccccccc", url: RUN }], // prettier-ignore
    [written({ state: "failed", sha: SHA, url: RUN, failedJob: "deploy" }), { state: "failed", job: "deploy", sha7: "aaaaaaa", landing7: "", url: RUN }], // prettier-ignore
    [written({ state: "undecided", reason: "gh-error", detail: "HTTP 502 — Bad Gateway" }), { state: "undecided", reason: "gh-error", detail: "HTTP 502 — Bad Gateway" }], // prettier-ignore
    [written({ state: "undecided", reason: "history-incomplete", detail: "300 runs read, none decides" }), { state: "undecided", reason: "history-incomplete", detail: "300 runs read, none decides" }], // prettier-ignore
    [written(null), { state: "not-landed" }],
  ]);
  for (const [line, want] of cases) {
    assert.deepEqual(readIssueDeployLine(line), want, line);
    assert.deepEqual(readIssueDeployLine(`noise\n${line}\nmore noise`), want, line);
  }
});

test("deploy line: a line the writer never writes is a refusal (null), never deployed", () => {
  const unknown = [
    "",
    "deploy-check ✓ deploy.yml on main (aaaaaaa): success — https://x/runs/1", // the tip line, no issue
    "deploy-check ✓ #7 deployed by deploy.yml",
    "#7: deployed by deploy.yml",
    'deploy-check ✗ #7: deploy failed at "x" (aaaaaa) — u; fix',
    "deploy-check ✗ #7: deployed by deploy.yml (aaaaaaa) — u",
    "deploy-check … waiting for the next deploy of deploy.yml",
  ];
  for (const text of unknown) assert.equal(readIssueDeployLine(text), null, text);
});

test("deploy line round trip: a failed job whose name holds a double quote or a line break still reads back as failed, its name kept readable", () => {
  /** @type {[string, string][]} */
  const names = [
    ['Deploy "web"', "Deploy 'web'"],
    ["Deploy\nweb", "Deploy web"],
    ['Deploy "a"\r\n(b)', "Deploy 'a' (b)"],
  ];
  for (const [name, shown] of names) {
    const line = written({ state: "failed", sha: SHA, url: RUN, failedJob: name }, "c".repeat(40));
    assert.equal(line.split("\n").length, 1, line);
    assert.deepEqual(readIssueDeployLine(line), { state: "failed", job: shown, sha7: "aaaaaaa", landing7: "ccccccc", url: RUN }, line); // prettier-ignore
  }
});
