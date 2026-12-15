// issuekit finding add | list | done (#199): the open findings are lines of one index issue,
// between two markers of its body. `add` refuses a known id, `done` refuses without the findings
// record of the fix carrying `x-xenomoon-held-by`. The body is read again right before a write,
// and the write is refused when it changed in between. A `deps` seam (gh, cwd, log, repoDir)
// lets tests use a fake gh.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { gh as realGh, git, str, resolveRepo } from "./issuekit-lib.js";
import { parseFrontmatter } from "../../lib/frontmatter.js";
import { HELD_BY_KEY, heldByClass } from "../features/library/record-ops.js";
import { KEBAB } from "../features/library/record-ops.text.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {import("./issuekit-record.js").GhFn} GhFn */
/** @typedef {{ gh?: GhFn, cwd?: string, log?: (line: string) => void, repoDir?: string }} FindingDeps */
/** @typedef {{ id: string, verdict: string, sentence: string }} Finding */

/** The longest sentence of a finding line, in characters. */
export const FINDING_SENTENCE_MAX = 200;
export const FINDINGS_START = "<!-- issuekit:findings -->";
export const FINDINGS_END = "<!-- /issuekit:findings -->";
const VERDICTS = ["fix-now", "later"];
const ID_FORM = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const LINE_FORM = /^- (\S+) · (fix-now|later) · (.+)$/;
const SEP = " · ";
const NEW_RECORD =
  'node ui/server/cli/library-records.js new findings <slug> --project . --audience client --description "…" --why "…" --held-by "structure" | "check: <name>" | "text: <reason>"';

/** @param {string} m @returns {never} */
function refuse(m) {
  throw new Error(`finding: ${m}. Nothing was changed.`);
}

/** @param {GhFn} gh @param {string} repo @param {string} num */
function readBody(gh, repo, num) {
  /** @type {unknown} */
  const v = JSON.parse(gh(["issue", "view", num, "-R", repo, "--json", "body"]).out || "null");
  const body = v && typeof v === "object" && "body" in v ? v.body : "";
  return typeof body === "string" ? body : "";
}

/** The indexes of the lines that are `marker` alone. @param {string[]} all @param {string} marker */
const markerAt = (all, marker) => all.flatMap((l, i) => (l.trim() === marker ? [i] : []));

/** The lines between the markers, or null when the body has no marker line. A marker counts only
 * as a line of its own; anything but none or one start line above one end line is refused.
 * @param {string} body @param {string} num */
function splitBody(body, num) {
  const all = body.split("\n");
  const starts = markerAt(all, FINDINGS_START);
  const ends = markerAt(all, FINDINGS_END);
  if (!starts.length && !ends.length) return null;
  const a = starts[0] ?? -1;
  const b = ends[0] ?? -1;
  if (starts.length !== 1 || ends.length !== 1 || b < a)
    refuse(
      `the body of #${num} has ${starts.length} "${FINDINGS_START}" and ${ends.length} "${FINDINGS_END}" line(s) in a broken order: edit the issue body so it has exactly one "${FINDINGS_START}" line above one "${FINDINGS_END}" line, or neither`,
    );
  const lines = all.slice(a + 1, b).filter((l) => l.trim() !== "");
  const head = all
    .slice(0, a)
    .map((l) => `${l}\n`)
    .join("");
  const tail = all
    .slice(b + 1)
    .map((l) => `\n${l}`)
    .join("");
  return { head, lines, tail };
}

/** @param {string[]} lines @returns {Finding[]} */
function parseLines(lines) {
  return lines.flatMap((l) => {
    const m = LINE_FORM.exec(l);
    return m ? [{ id: m[1] ?? "", verdict: m[2] ?? "", sentence: m[3] ?? "" }] : [];
  });
}

/** The body with `lines` between the markers; text outside them unchanged; the pair is added at
 * the end when missing. @param {string} body @param {string[]} lines */
function joinBody(body, lines) {
  const block = [FINDINGS_START, ...lines, FINDINGS_END].join("\n");
  const s = splitBody(body, "");
  if (!s) return `${body}${body === "" || body.endsWith("\n") ? "" : "\n"}\n${block}\n`;
  return `${s.head}${block}${s.tail}`;
}

/** The issue number of the index issue, or a refusal. @param {string[]} pos @param {string} verb */
function issueArg(pos, verb) {
  const num = pos[1] ?? "";
  if (!/^\d+$/.test(num))
    refuse(`${verb} needs the index issue number: issuekit finding ${verb} <issue> …`);
  return num;
}

/** Read again right before the write; refuse when the body changed since `seen`.
 * @param {GhFn} gh @param {string} repo @param {string} num @param {string} seen @param {string} next */
function writeBody(gh, repo, num, seen, next) {
  if (readBody(gh, repo, num) !== seen)
    refuse(`the body of #${num} changed while this ran: run the command again`);
  gh(["issue", "edit", num, "-R", repo, "--body-file", "-"], { input: next });
}

/** @param {Flags} flags @returns {{ id: string, verdict: string, sentence: string }} */
function addFields(flags) {
  const id = str(flags.id) ?? "";
  const verdict = str(flags.verdict) ?? "";
  const sentence = (str(flags.line) ?? "").trim();
  if (!ID_FORM.test(id)) refuse(`--id "${id}" must be letters, digits, ".", "_" or "-"`);
  if (!VERDICTS.includes(verdict)) refuse(`--verdict must be one of ${VERDICTS.join("|")}`);
  if (!sentence) refuse('--line "<one sentence>" is missing');
  if (/[\r\n]/.test(sentence)) refuse("--line has a line break: write one sentence on one line");
  // The id cannot hold a marker (ID_FORM has no "<"); the sentence is checked here.
  for (const m of [FINDINGS_START, FINDINGS_END])
    if (sentence.includes(m)) refuse(`--line holds the marker "${m}": leave it out`);
  const n = [...sentence].length;
  if (n > FINDING_SENTENCE_MAX)
    refuse(`--line is ${n} characters, over the limit of ${FINDING_SENTENCE_MAX}: shorten it`);
  return { id, verdict, sentence };
}

/** The marker lines and the index of the line of `id` (any letter case), -1 when none.
 * @param {string} body @param {string} id @param {string} num */
function knownLine(body, id, num) {
  const lines = splitBody(body, num)?.lines ?? [];
  const at = lines.findIndex((l) => parseLines([l])[0]?.id.toLowerCase() === id.toLowerCase());
  return { lines, at };
}

/** @param {string[]} pos @param {Flags} flags @param {Required<FindingDeps>} d @param {string} repo */
function cmdAdd(pos, flags, d, repo) {
  const num = issueArg(pos, "add");
  const f = addFields(flags);
  const body = readBody(d.gh, repo, num);
  const { lines, at } = knownLine(body, f.id, num);
  if (at >= 0) refuse(`id "${f.id}" is already a line of #${num}: pick another id`);
  const next = joinBody(body, [...lines, `- ${[f.id, f.verdict, f.sentence].join(SEP)}`]);
  writeBody(d.gh, repo, num, body, next);
  d.log(`finding ✓ ${f.id} added to #${num}`);
}

/** @param {string} repoDir @param {string} ref @param {string} id */
function recordProblem(repoDir, ref, id) {
  const slug = ref.startsWith("findings/") ? ref.slice("findings/".length) : "";
  if (!KEBAB.test(slug))
    return `--record "${ref}" must be findings/<slug> (lower case, digits, "-"), the record written for the fix of ${id}`;
  const rel = `docs/library/findings/${slug}.md`;
  const file = path.join(repoDir, rel);
  const write = NEW_RECORD.replace("<slug>", slug);
  if (!existsSync(file)) return `the record ${rel} does not exist: write it with \`${write}\``;
  const data = parseFrontmatter(readFileSync(file, "utf8")).data ?? {};
  if (!heldByClass(data[HELD_BY_KEY]))
    return `the record ${rel} has no valid ${HELD_BY_KEY}: write the record with --held-by (\`${write}\`)`;
  return null;
}

/** @param {string[]} pos @param {Flags} flags @param {Required<FindingDeps>} d @param {string} repo */
function cmdDone(pos, flags, d, repo) {
  const num = issueArg(pos, "done");
  const id = str(flags.id) ?? "";
  if (!id) refuse("done needs --id <id>");
  const body = readBody(d.gh, repo, num);
  const { lines, at } = knownLine(body, id, num);
  if (at < 0) refuse(`id "${id}" is not a line of #${num}: \`issuekit finding list ${num}\``);
  const problem = recordProblem(d.repoDir, str(flags.record) ?? "", id);
  if (problem) refuse(problem);
  const rest = lines.filter((_l, i) => i !== at);
  writeBody(d.gh, repo, num, body, joinBody(body, rest));
  d.log(`finding ✓ ${id} done on #${num} (record ${String(flags.record)})`);
}

/** @param {string[]} pos @param {Required<FindingDeps>} d @param {string} repo */
function cmdList(pos, d, repo) {
  const num = issueArg(pos, "list");
  const found = parseLines(splitBody(readBody(d.gh, repo, num), num)?.lines ?? []);
  d.log(`# ${found.length} open finding(s) on #${num}`);
  for (const f of found) d.log(`- ${[f.id, f.verdict, f.sentence].join(SEP)}`);
}

/**
 * `issuekit finding add|list|done <issue> …`.
 * @param {string[]} pos @param {Flags} flags @param {FindingDeps} [deps]
 */
export function cmdFinding(pos, flags, deps = {}) {
  const cwd = deps.cwd ?? process.cwd();
  /** @type {Required<FindingDeps>} */
  const d = {
    gh: deps.gh ?? realGh,
    cwd,
    log: deps.log ?? console.log,
    repoDir: deps.repoDir ?? (git(["rev-parse", "--show-toplevel"], cwd) || cwd),
  };
  const repo = resolveRepo(flags, cwd);
  const verb = pos[0];
  if (verb === "add") cmdAdd(pos, flags, d, repo);
  else if (verb === "list") cmdList(pos, d, repo);
  else if (verb === "done") cmdDone(pos, flags, d, repo);
  else refuse(`unknown verb "${verb ?? ""}": issuekit finding add|list|done <issue> …`);
}
