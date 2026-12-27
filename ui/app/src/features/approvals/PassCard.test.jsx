// The owner pass card (#173): folded from the server's permission message by the reducer and picked
// by its tool name, it shows the command word for word (two spaces, a tab, a newline, a look-alike
// and 3,000 characters, all there and visible), the full folder, the project issue only when there
// is one, an older issue the search found, two buttons only, and words typed in its box go back as
// a no.
import { cleanup, mount, typeInto } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { reduce } from "../../core/reducer.js";
import { initialState } from "../../core/state.js";
import { appStore } from "../../core/store.js";
import ApprovalCard from "./ApprovalCard.jsx";
import { commandPieces } from "./pass-view.js";

afterEach(cleanup);

const COMMAND = `printf  'a\tb'\necho "\u0430dmin" ${"x".repeat(3000)}`;
const INPUT = { title: "Run once, outside the flow's tools", issue: 42, command: COMMAND, cwd: "/very/long/path/of/the/project/code", refusal: "refused by the gate" }; // prettier-ignore

/** Mount the card the reducer makes of the server's message; the store holds the same approval.
 * @param {Record<string, unknown>} [input] */
function draw(input = INPUT) {
  const msg = { type: "permission", id: 7, boot: "b", toolName: "mcp__ui__pass", input, agent: "main", buttons: ["once", "deny"] }; // prettier-ignore
  const s = reduce(initialState(), /** @type {any} */ (msg));
  appStore.update(() => s);
  const a = s.approvals[0];
  assert.ok(a);
  /** @type {Record<string, any>[]} */ const sent = [];
  const { container } = mount(<ApprovalCard approval={a} send={(m) => void sent.push(/** @type {any} */ (m))} />); // prettier-ignore
  return { container, sent };
}

test("the command is whole and visible: spaces and line break kept, tab and look-alike escaped", () => {
  const { container } = draw();
  const pre = container.querySelector("pre.pass-command");
  assert.ok(pre);
  const shown = pre.textContent ?? "";
  assert.equal(shown, COMMAND.replace("\t", "\\u{9}").replace("\u0430", "\\u{430}"));
  assert.ok(shown.includes("printf  'a"), "two spaces kept");
  assert.ok(shown.includes("'\necho"), "the newline kept");
  assert.ok(shown.endsWith("x".repeat(3000)), "never shortened");
  const marked = [...container.querySelectorAll(".pass-escape")].map((e) => e.textContent);
  assert.deepEqual(marked, ["\\u{9}", "\\u{430}"]);
  const facts = container.querySelector(".pass-facts")?.textContent ?? "";
  assert.equal(facts, "Folder/very/long/path/of/the/project/codeProject issue#42");
  assert.equal(container.querySelector(".approval-reason")?.textContent, "refused by the gate");
  assert.match(container.querySelector(".card-head")?.textContent ?? "", /Run once, outside the flow's tools/); // prettier-ignore
  const labels = [...container.querySelectorAll(".approval-actions button")].map((b) => b.textContent); // prettier-ignore
  assert.deepEqual(labels, ["Run once", "Other", "No"]);
});

test("with no project issue the card shows no issue line: no #NaN, no empty #", () => {
  const { issue: _gone, ...noIssue } = INPUT;
  const { container } = draw(noIssue);
  const facts = container.querySelector(".pass-facts")?.textContent ?? "";
  assert.equal(facts, "Folder/very/long/path/of/the/project/code");
  assert.doesNotMatch(container.textContent ?? "", /#NaN|#\s*$|Project issue/);
});

test("#265: a repo key shows as x#12, never #NaN", () => {
  const { container } = draw({ ...INPUT, issue: "x#12" });
  const facts = container.querySelector(".pass-facts")?.textContent ?? "";
  assert.equal(facts, "Folder/very/long/path/of/the/project/codeProject issuex#12");
});

test("an older issue the search found shows its number, title and state", () => {
  const older = { number: 194, title: "git branch rename is refused", state: "closed" };
  const { container } = draw({ ...INPUT, older });
  const shown = container.querySelector("dd.pass-older")?.textContent;
  assert.equal(shown, "#194 git branch rename is refused (closed)");
});

test("the folder is drawn like the command: repeated spaces kept, an invisible character escaped", () => {
  const { container } = draw({ ...INPUT, cwd: "/p/my  code\u200b" });
  const folder = container.querySelector("dd.pass-folder");
  assert.equal(folder?.textContent, "/p/my  code\\u{200b}");
  assert.deepEqual([...(folder?.querySelectorAll(".pass-escape") ?? [])].map((e) => e.textContent), ["\\u{200b}"]); // prettier-ignore
});

test("the pieces join back to the command (nothing rewritten)", () => {
  const back = commandPieces(COMMAND)
    .map((p) => (p.escaped ? String.fromCodePoint(parseInt(p.text.slice(3, -1), 16)) : p.text))
    .join("");
  assert.equal(back, COMMAND);
});

const FILE = { title: "No tool renames a local branch", body: "**What happened:** git branch -m was refused\n\n> Filed from raw notes." }; // prettier-ignore
/** The labels of the card's buttons. @param {Element} c */
const labelsOf = (c) => [...c.querySelectorAll(".approval-actions button")].map((b) => b.textContent); // prettier-ignore

test("no older issue: the issue's full title and text and three buttons; the file button answers allow with file", () => {
  const { container, sent } = draw({ ...INPUT, file: FILE });
  assert.equal(container.querySelector(".pass-file-title")?.textContent, FILE.title);
  assert.equal(container.querySelector("pre.pass-file-body")?.textContent, FILE.body);
  assert.deepEqual(labelsOf(container), ["Run once", "Run once and file an issue", "Other", "No"]);
  /** @type {HTMLButtonElement | null} */ (container.querySelector(".pass-file-btn"))?.click();
  assert.deepEqual(sent[0]?.payload, { allow: true, values: { file: true } });
});

const OLDER = { number: 194, title: "git branch rename is refused", state: "open" };
const LINE = "Seen again — No tool renames a local branch — what happened: x — expected: y";

test("an open issue found: #N, the exact line to add, and 'Run once and add to #N', which answers allow with file", () => {
  const { container, sent } = draw({ ...INPUT, older: OLDER, addTo: { number: 194, line: LINE }, file: FILE }); // prettier-ignore
  assert.equal(container.querySelector("dd.pass-older")?.textContent, "#194 git branch rename is refused (open)"); // prettier-ignore
  assert.equal(container.querySelector(".pass-file-title")?.textContent, "Line to add to #194");
  assert.equal(container.querySelector("pre.pass-add-line")?.textContent, LINE);
  assert.deepEqual(labelsOf(container), ["Run once", "Run once and add to #194", "Other", "No"]);
  /** @type {HTMLButtonElement | null} */ (container.querySelector(".pass-file-btn"))?.click();
  assert.deepEqual(sent[0]?.payload, { allow: true, values: { file: true } });
});

/** A card with no command: what the server sends. */
const NO_CMD = { title: "File a framework issue", issue: 42 };

test("no command: no refusal, command or folder rows; the issue text with File and No; File answers allow with file", () => {
  const { container, sent } = draw({ ...NO_CMD, file: FILE });
  assert.equal(container.querySelector(".approval-reason"), null);
  assert.equal(container.querySelector("pre.pass-command"), null);
  assert.doesNotMatch(container.textContent ?? "", /Folder/);
  assert.match(container.querySelector(".card-head")?.textContent ?? "", /File a framework issue/);
  assert.equal(container.querySelector("pre.pass-file-body")?.textContent, FILE.body);
  assert.deepEqual(labelsOf(container), ["File", "Other", "No"]);
  /** @type {HTMLButtonElement | null} */ (container.querySelector(".pass-file-btn"))?.click();
  assert.deepEqual(sent[0]?.payload, { allow: true, values: { file: true } });
});

test("no command, an open issue found: #N, the line, File and No; No answers no", () => {
  const { container, sent } = draw({ ...NO_CMD, older: OLDER, addTo: { number: 194, line: LINE } }); // prettier-ignore
  assert.equal(container.querySelector("pre.pass-add-line")?.textContent, LINE);
  assert.deepEqual(labelsOf(container), ["File", "Other", "No"]);
  /** @type {HTMLButtonElement | null} */ (container.querySelector(".btn.ghost"))?.click();
  assert.deepEqual(sent[0]?.payload, { allow: false });
});

test("an older issue with no line to add (no file button): two buttons only, no issue text", () => {
  const { container } = draw({ ...INPUT, older: OLDER, file: FILE });
  assert.deepEqual(labelsOf(container), ["Run once", "Other", "No"]);
  assert.equal(container.querySelector(".pass-file"), null);
});

test("no file button: two buttons and the server's reason", () => {
  const noFile = "No file button: a name list cannot be read (the denylist file cannot be read), so the text cannot be checked for project names."; // prettier-ignore
  const { container } = draw({ ...INPUT, noFile });
  assert.deepEqual(labelsOf(container), ["Run once", "Other", "No"]);
  assert.equal(container.querySelector(".pass-nofile")?.textContent, noFile);
});

test('"Run once" answers allow; typed words answer no with the words', () => {
  const yes = draw();
  /** @type {HTMLButtonElement | null} */ (yes.container.querySelector(".btn.primary"))?.click();
  assert.deepEqual(yes.sent[0]?.payload, { allow: true });
  cleanup();
  const no = draw();
  typeInto(no.container.querySelector("textarea.pass-words"), "use the publish tool");
  const run = /** @type {HTMLButtonElement | null} */ (no.container.querySelector(".btn.primary"));
  assert.equal(run?.disabled, true, "words typed: no run button");
  /** @type {HTMLButtonElement | null} */ (no.container.querySelector(".btn.ghost"))?.click();
  assert.deepEqual(no.sent[0]?.payload, {
    allow: false,
    values: { words: "use the publish tool" },
  });
});

test("#288: Other waits for words, then answers no with the words: never a run or a file", () => {
  const { container, sent } = draw({ ...INPUT, file: FILE });
  const other = /** @type {HTMLButtonElement | null} */ (container.querySelector(".pass-other"));
  assert.equal(other?.textContent, "Other");
  assert.equal(other?.disabled, true, "no words: Other waits");
  typeInto(container.querySelector("textarea.pass-words"), "  run the tests first  ");
  const yes = [...container.querySelectorAll(".btn.primary, .pass-file-btn")];
  assert.ok(
    yes.every((b) => /** @type {HTMLButtonElement} */ (b).disabled),
    "no yes with words",
  );
  other?.click();
  assert.deepEqual(sent[0]?.payload, { allow: false, values: { words: "run the tests first" } });
  assert.match(container.querySelector(".form-other-line")?.textContent ?? "", /Other approves nothing/); // prettier-ignore
});
