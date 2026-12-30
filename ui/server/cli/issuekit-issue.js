// issuekit new / patch / close (issue #114): the issue itself, through fields and flags only.
//
// No free text reaches an issue here: `new` builds the body from the fields of kind `intake`
// (ui/lib/issue-kinds.body.js), `patch` edits the title and labels only, `close` closes with an
// optional reason and no comment. Every other text on an issue is written by `issuekit record`.
// Each command takes a `deps` seam (gh, cwd, log, readInput, exit) so tests use a fake gh.

import { readFileSync } from "node:fs";
import {
  gh as realGh,
  str,
  strOr,
  findConfig,
  resolveRepo,
  maybeSwitchUser,
} from "./issuekit-lib.js";
import { readFields } from "./issuekit-record.js";
import { ensureLabels } from "./issuekit-labels.js";
import { assertMayClose, closeTarget } from "./issuekit-close.js";
import { KINDS, checkRecord, renderRecord, fieldList } from "../../lib/issue-kinds.js";
import { TITLE_MAX } from "../../lib/issue-title.js";
import { SETUP_RULE, changesRefusal } from "../../lib/setup-files.js";
import { ownerSaidCheck } from "../../lib/owner-asks.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {import("./issuekit-record.js").GhFn} GhFn */
/** `env`: the variables a project session sets (XENOMOON_PROJECT_SESSION, XENOMOON_PROJECT_DIR) and
 * the chat's id (CLAUDE_CODE_SESSION_ID); default process.env. `warn`: a reason the work goes on
 * despite (a label that could not be prepared, #332); default console.error.
 * @typedef {{ gh?: GhFn, cwd?: string, log?: (line: string) => void, warn?: (line: string) => void,
 *   readInput?: (source: string) => string, exit?: (code: number) => void,
 *   env?: Record<string, string | undefined> }} IssueDeps */

/** The longest title, in characters, on one line (ui/lib/issue-title.js). */
export { TITLE_MAX };
/** The reasons `gh issue close --reason` takes (gh issue close --help). */
const CLOSE_REASONS = ["completed", "not planned"];
const INTAKE = /** @type {import("../../lib/issue-kinds.js").KindSpec} */ (KINDS.intake);
const NEW_USAGE =
  'issuekit new --title "<title>" --from-file <json|-> [--label a,b] [--force] [--owner-said "<the owner\'s words>"]';

/** @param {string} source */
const readSource = (source) => readFileSync(source === "-" ? 0 : source, "utf8");

/** The refusal of a title, or null. @param {string} title @returns {string | null} */
export function titleError(title) {
  if (title.includes("\n")) return "the title is more than one line: write it on one line";
  const n = [...title].length;
  if (n > TITLE_MAX)
    return `the title is ${n} characters long, over the limit of ${TITLE_MAX}: shorten it`;
  return null;
}

/** The `gh` arguments that create an issue in `repo` with `title`, the body read from stdin.
 * @param {string} repo @param {string} title @returns {string[]} */
export const issueCreateArgs = (repo, title) => [
  "issue",
  "create",
  "-R",
  repo,
  "--title",
  title,
  "--body-file",
  "-",
];

/** The closed flags of `new`, each with what to use instead. */
const NEW_CLOSED = ["body-file", "symptom-file"];

/**
 * The intake body of a new issue from `--from-file`, or a thrown refusal (nothing created).
 * @param {Flags} flags @param {(source: string) => string} readInput
 */
function intakeBody(flags, readInput) {
  const refuse = (/** @type {string} */ m) =>
    new Error(
      `new: ${m}. Nothing was created. Fields of intake: ${fieldList(INTAKE)}. ${NEW_USAGE}`,
    );
  for (const name of NEW_CLOSED)
    if (flags[name] !== undefined)
      throw refuse(
        `--${name} is closed: give the fields as a JSON object with --from-file <json|-> and the tool builds the body`,
      );
  const f = readFields(flags, readInput);
  if (typeof f === "string") throw refuse(f);
  // The intake text uses no issue number; 1 stands in for the one the issue will get.
  const { error } = checkRecord("intake", f, { issue: 1 });
  if (error) throw refuse(error.replace(/\.$/, ""));
  return { body: renderRecord("intake", f, { issue: 1 }), changes: f.changes };
}

const CHANGES_FORM = '"changes": one line per thing changed, "<file or area> — <what>"';

/**
 * In a project session (#331), the refusal of a new issue by its `changes` lines, or null when it
 * opens: no lines, a line not in the form, only an unclear area, or only setup files (CLAUDE.md,
 * .gitignore, library entries; ui/lib/setup-files.js). An issue only for setup files opens when the
 * owner asked for it in his own words (`--owner-said`); `owner` is then his whole message.
 * `--force` skips none of it.
 * @param {unknown} changes @param {Flags} flags @param {Record<string, string | undefined>} env
 * @returns {{ refusal: string } | { owner?: string } } */
function changesGate(changes, flags, env) {
  if (env.XENOMOON_PROJECT_SESSION !== "1") return {};
  const r = changesRefusal(changes);
  if (!r) return {};
  const done = "Nothing was created.";
  if (r.kind === "none") return { refusal: `new: in a project session the fields need ${CHANGES_FORM}. ${done}` }; // prettier-ignore
  if (r.kind === "form") return { refusal: `new: the changes line "${r.line}" is not written as "<file or area> — <what>". ${done}` }; // prettier-ignore
  if (r.kind === "unclear") return { refusal: `new: the changes line "${r.line}" names an area, not a file: name the file it changes. ${done}` }; // prettier-ignore
  if (flags["owner-said"] === undefined)
    return { refusal: `new: every changes line is CLAUDE.md, .gitignore or library entries. ${SETUP_RULE} If the owner asked for this issue in his own words, pass them: --owner-said "<his words>". ${done}` }; // prettier-ignore
  const said = ownerSaidCheck({
    words: str(flags["owner-said"]),
    id: env.CLAUDE_CODE_SESSION_ID,
    dir: env.XENOMOON_PROJECT_DIR,
    lines: changes,
  });
  if (!said.ok) return { refusal: `new: ${said.why}. ${SETUP_RULE} ${done}` };
  return { owner: said.text };
}

/** The intake body of `new` and, for an issue only for setup files, the owner's whole message
 * that asked for it; a refusal throws (changesGate), nothing created. @param {Flags} flags
 * @param {IssueDeps} deps @returns {{ body: string, owner?: string }} */
function checkedIntake(flags, deps) {
  const { body, changes } = intakeBody(flags, deps.readInput ?? readSource);
  const gate = changesGate(changes, flags, deps.env ?? process.env);
  if ("refusal" in gate) throw new Error(gate.refusal);
  return { body, owner: gate.owner };
}

/** The trimmed, non-empty names of a comma list flag. @param {string | undefined} v @returns {string[]} */
const labelList = (v) =>
  (v ?? "")
    .split(",")
    .map((l) => l.trim())
    .filter(Boolean);

/** Create the missing framework labels of `labels` in `repo` (#332). An unknown label is refused
 * with the verb and `nothing`; a read or create that fails is printed with `warn` and the verb
 * goes on (GitHub decides). @param {string} repo @param {string[]} labels @param {GhFn} gh
 * @param {string} verb @param {string} nothing @param {(line: string) => void} warn */
function labelsReady(repo, labels, gh, verb, nothing, warn) {
  try {
    ensureLabels(repo, labels, /** @type {typeof realGh} */ (gh), (l) => {
      warn(`${verb}: ${l}`);
    });
  } catch (e) {
    throw new Error(`${verb}: ${/** @type {Error} */ (e).message}. ${nothing}`, { cause: e });
  }
}

/** @typedef {{ number?: number, title?: string, url?: string }} Hit */
/** @param {GhFn} gh @param {string[]} args @returns {Hit[]} */
function ghList(gh, args) {
  /** @type {unknown} */
  const v = JSON.parse(gh(args).out || "null");
  return Array.isArray(v) ? /** @type {Hit[]} */ (v) : [];
}

/**
 * `issuekit new --title <T> --from-file <json|-> [--label a,b] [--force]`: the body is the intake
 * text built from the fields. A refusal (closed flag, bad title, bad fields) creates nothing.
 * An open issue with a matching title stops it (exit 2) unless `--force`.
 * @param {string[]} pos @param {Flags} flags @param {IssueDeps} [deps]
 */
export function cmdNew(pos, flags, deps = {}) {
  const { gh = realGh, cwd = process.cwd(), log = console.log, exit = process.exit } = deps;
  const title = strOr(flags.title, pos.join(" ").trim());
  if (!title) throw new Error(`new needs --title "<title>": ${NEW_USAGE}`);
  const bad = titleError(title);
  if (bad) throw new Error(`new: ${bad}. Nothing was created.`);
  const { body, owner } = checkedIntake(flags, deps);
  const config = findConfig(cwd);
  maybeSwitchUser(flags, { mutating: true, config, gh, cwd });
  const repo = resolveRepo(flags, cwd, config);
  // dedup: search open issues for the title
  const dup = ghList(gh, [
    "search",
    "issues",
    title,
    "-R",
    repo,
    "--state",
    "open",
    "--match",
    "title",
    "--json",
    "number,title,url",
    "--limit",
    "5",
  ]);
  if (dup.length && !flags.force) {
    log("Possible duplicate open issue(s) — pass --force to create anyway:");
    for (const d of dup) log(`  #${d.number} ${d.title}\n    ${d.url}`);
    exit(2);
    return;
  }
  const args = issueCreateArgs(repo, title);
  const labels = labelList(str(flags.label));
  labelsReady(repo, labels, gh, "new", "Nothing was created.", deps.warn ?? console.error);
  for (const l of labels) args.push("--label", l);
  const r = gh(args, { input: body });
  if (owner) log(`The owner asked for it: "${owner}"`);
  log(`created: ${r.out}`);
}

/**
 * `issuekit patch <N> [--title T] [--add-label a,b] [--remove-label a,b]`: title and labels
 * only. `--body-file` is refused: the body is written by `issuekit record`.
 * @param {string | number} num @param {Flags} flags @param {IssueDeps} [deps]
 */
export function cmdPatch(num, flags, deps = {}) {
  const { gh = realGh, cwd = process.cwd(), log = console.log } = deps;
  if (!num) throw new Error("patch needs an issue number: issuekit patch <N> --title …");
  if (flags["body-file"] !== undefined)
    throw new Error(
      `patch: --body-file is closed; nothing was changed. Write the Contract with \`issuekit record ${num} --kind contract --from-file <json>\`, the PRD link and acceptance with \`issuekit record ${num} --kind prd --from-file <json>\`.`,
    );
  const repo = resolveRepo(flags, cwd);
  const args = ["issue", "edit", String(num), "-R", repo];
  const title = str(flags.title);
  if (title) {
    const bad = titleError(title);
    if (bad) throw new Error(`patch: ${bad}. Nothing was changed.`);
    args.push("--title", title);
  }
  const adds = labelList(str(flags["add-label"]));
  for (const l of adds) args.push("--add-label", l);
  for (const l of labelList(str(flags["remove-label"]))) args.push("--remove-label", l);
  if (args.length === 5)
    throw new Error("patch needs at least one of --title --add-label --remove-label");
  labelsReady(repo, adds, gh, "patch", "Nothing was changed.", deps.warn ?? console.error);
  gh(args);
  log(`patched ✓ #${num}`);
}

/**
 * `issuekit close <N | issue address> [--reason completed|not planned]`: a plain close (use `resolve --close`
 * when there is a verified root cause). `--comment` is refused, and so is a close before the
 * issue's flow allows it (issuekit-close.js; "not planned" is no delivery and closes at any step).
 * @param {string | number} num @param {Flags} flags @param {IssueDeps} [deps]
 */
export function cmdClose(num, flags, deps = {}) {
  const { gh = realGh, cwd = process.cwd(), log = console.log } = deps;
  if (!num) throw new Error("close needs an issue number: issuekit close <N>");
  if (flags.comment !== undefined)
    throw new Error(
      `close: --comment is closed; nothing was closed. Record a result with \`issuekit record ${num} --kind proof --from-file <json>\`, a root cause with \`issuekit resolve ${num} --cause "…" --close\`, then close.`,
    );
  const reason = flags.reason === undefined ? undefined : String(flags.reason);
  if (reason !== undefined && !CLOSE_REASONS.includes(reason))
    throw new Error(
      `close: --reason "${reason}" is not one of ${CLOSE_REASONS.map((r) => `"${r}"`).join(", ")}: pass one of them, or leave it out. Nothing was closed.`,
    );
  const target = closeTarget(num, flags, cwd);
  const { num: n, repo } = target;
  assertMayClose({ verb: "close", ...target, cwd, early: true, anyStep: reason === "not planned" });
  const args = ["issue", "close", n, "-R", repo];
  if (reason) args.push("--reason", reason);
  gh(args);
  log(`closed ✓ #${n}`);
}
