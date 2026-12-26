// issuekit — the ONE writer of a record comment on a GitHub issue (issue #114).
//
// A record comment is a comment whose first line is the hidden mark `markOf(kind)` (see
// ui/lib/issue-texts.js). `upsertComment` replaces the record of that kind, or creates it when
// there is none. The body always travels as a JSON request body on stdin (`gh api --input -`),
// never through a shell string or an argv value. `cmdRecord` is the command
// `issuekit record <N> --kind <kind> --from-file <json|->`: the agent gives fields, the
// template of ui/lib/issue-kinds.js builds the text, and it is written by the kind's mode.

import { existsSync, readFileSync, rmdirSync, unlinkSync } from "node:fs";
import path from "node:path";
import {
  gh as realGh,
  run,
  str,
  parseObject,
  findConfig,
  resolveRepo,
  maybeSwitchUser,
  verbRepos,
  issueKeyOf,
} from "./issuekit-lib.js";
import { saveEvidence, removeEvidence } from "./issuekit-evidence.js";
import { markOf, kindOf, clean, given } from "../../lib/issue-texts.js";
import { KINDS, checkRecord, renderRecord, fieldList } from "../../lib/issue-kinds.js";
import { EVIDENCE, repoFolder, repoFolderError, stampCodeRepo } from "../../lib/issue-kinds.gate.js"; // prettier-ignore
import { projectTasksFile } from "../../lib/project-paths.js";
import { answeredPreset, cardIssue } from "../../lib/question-preset.js";
import { savedStop } from "../../lib/question-preset.howfar.js";
import { readProjectBoardChecked } from "../../lib/board-read.js";
import { STOP_LABELS } from "../../lib/stop-points.js";
import { ownerBoardDir, findWorkspace, workspaceChild } from "../../lib/workspace.js";
import { resolveProjectDir } from "../../lib/project-settings.js";
import { afterReopen, failedProofNext, reopenForProof } from "./issuekit-record.proof.js";
import { boardIsOf, unitTestRefusal } from "./issuekit-record.tests.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */
/** @typedef {(args: string[], opts?: { input?: string, allowFail?: boolean, timeout?: number }) => RunResult} GhFn */
/** @typedef {{ repo: string, issue: number | string, kind: string, body: string,
 *   id?: number | string | null }} UpsertInput */
/** @typedef {{ id: string, created: boolean } | { error: string }} UpsertResult */

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** gh's stderr on one line, shortened. @param {RunResult} r */
const oneLine = (r) => {
  const s = (r.err || r.out || "no output").replace(/\s+/g, " ").trim();
  return s.length > 200 ? `${s.slice(0, 197)}...` : s;
};

/** @param {string} what @param {RunResult} r */
const ghError = (what, r) => ({
  error: `gh failed to ${what}: ${oneLine(r)}. Check \`gh auth status\` and that the repo and issue exist, then run it again.`,
});

/** @param {RunResult} r */
const isNotFound = (r) => /HTTP 404|Not Found/i.test(`${r.err} ${r.out}`);

/** @param {string} raw @returns {unknown} */
const parse = (raw) => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

/** @param {unknown} v @returns {string | null} */
const idOf = (v) => {
  const id = v && typeof v === "object" ? /** @type {{ id?: unknown }} */ (v).id : undefined;
  return typeof id === "number" || (typeof id === "string" && /^\d+$/.test(id)) ? String(id) : null;
};

/** The refusal for bad input, or null. @param {UpsertInput} input @returns {string | null} */
function inputError({ repo, issue, kind, body }) {
  if (typeof repo !== "string" || !REPO_RE.test(repo))
    return `repo "${String(repo)}" is not owner/name: pass the repository as owner/name, e.g. octo/app.`;
  if (!/^[1-9]\d*$/.test(String(issue)))
    return `issue "${String(issue)}" is not a positive integer: pass the issue number, e.g. 114.`;
  let mark;
  try {
    mark = markOf(kind);
  } catch (e) {
    return /** @type {Error} */ (e).message;
  }
  if (typeof body !== "string" || !body.startsWith(mark))
    return `the body does not start with the mark ${mark}: render it with the record text helpers (ui/lib/issue-texts.js) so its first line is the mark.`;
  return null;
}

/**
 * The oldest comment of the issue whose mark is `kind` (its id and body), `{ id: null }` when none,
 * or a gh error.
 * @param {string} repo @param {string} issue @param {string} kind @param {GhFn} gh
 * @returns {{ id: string | null, body?: string | null } | { error: string }}
 */
function findRecord(repo, issue, kind, gh) {
  const r = gh(["api", `repos/${repo}/issues/${issue}/comments`, "--paginate", "--slurp"], {
    allowFail: true,
  });
  if (r.status !== 0) return ghError(`list the comments of ${repo}#${issue}`, r);
  const pages = parse(r.out || "[]");
  if (!Array.isArray(pages))
    return { error: `gh returned no comment list for ${repo}#${issue}: run it again.` };
  const found = /** @type {Array<{ body?: unknown }>} */ (pages.flat())
    .filter((c) => kindOf(c?.body) === kind)
    .map((c) => ({ id: idOf(c), body: typeof c.body === "string" ? c.body : null }))
    .filter((c) => c.id !== null)
    .sort((a, b) => (BigInt(a.id ?? 0) < BigInt(b.id ?? 0) ? -1 : 1));
  return { id: found[0]?.id ?? null, body: found[0]?.body ?? null };
}

/**
 * Whether saved comment `id` may be replaced: GET it and require that it is on THIS issue
 * (`issue_url` ends with `/repos/<repo>/issues/<issue>`) and carries the mark of `kind`.
 * `{ ok: false }` (deleted, foreign issue, other kind, unmarked) sends the caller to the
 * find-by-mark path; a gh failure other than 404 is an error and nothing is written.
 * @param {string} repo @param {string} issue @param {string} kind @param {string} id @param {GhFn} gh
 * @returns {{ ok: boolean } | { error: string }}
 */
function savedUsable(repo, issue, kind, id, gh) {
  const r = gh(["api", `repos/${repo}/issues/comments/${id}`], { allowFail: true });
  if (r.status !== 0)
    return isNotFound(r) ? { ok: false } : ghError(`read comment ${id} on ${repo}`, r);
  const c = /** @type {{ issue_url?: unknown, body?: unknown } | null} */ (parse(r.out));
  const url = typeof c?.issue_url === "string" ? c.issue_url.toLowerCase() : "";
  const onIssue = url.endsWith(`/repos/${repo}/issues/${issue}`.toLowerCase());
  return { ok: onIssue && kindOf(c?.body) === kind };
}

/**
 * PATCH comment `id`. `{ missing: true }` when GitHub answers 404 (the comment was deleted).
 * @param {string} repo @param {string} id @param {string} payload @param {GhFn} gh
 * @returns {{ id: string, created: false } | { missing: true } | { error: string }}
 */
function patch(repo, id, payload, gh) {
  const r = gh(["api", "-X", "PATCH", `repos/${repo}/issues/comments/${id}`, "--input", "-"], {
    input: payload,
    allowFail: true,
  });
  if (r.status === 0) return { id, created: false };
  if (isNotFound(r)) return { missing: true };
  return ghError(`replace comment ${id} on ${repo}`, r);
}

/**
 * Create or replace the record comment of `kind` on `repo#issue`.
 *  (1) `id` given: GET it; only a comment on this issue marked `kind` is PATCHed. Any other
 *      (deleted, another issue, another kind, a person's unmarked comment) falls through to (2)
 *      and is never written.
 *  (2) the oldest comment marked `kind` is PATCHed; none → a new comment is POSTed.
 * Refusals return `{ error }` and write nothing.
 * @param {UpsertInput} input @param {GhFn} [gh] @returns {UpsertResult}
 */
export function upsertComment(input, gh = realGh) {
  const bad = inputError(input);
  if (bad) return { error: bad };
  const { repo, kind, body } = input;
  const issue = String(input.issue);
  const payload = JSON.stringify({ body });
  const given = input.id == null ? "" : String(input.id);
  if (/^\d+$/.test(given)) {
    const usable = savedUsable(repo, issue, kind, given, gh);
    if ("error" in usable) return usable;
    if (usable.ok) {
      const p = patch(repo, given, payload, gh);
      if (!("missing" in p)) return p;
    }
  }
  const found = findRecord(repo, issue, kind, gh);
  if ("error" in found) return found;
  if (found.id) {
    const p = patch(repo, found.id, payload, gh);
    if ("missing" in p)
      return {
        error: `comment ${found.id} on ${repo}#${issue} vanished while it was replaced: run it again.`,
      };
    return p;
  }
  return post(repo, issue, payload, gh);
}

/**
 * POST a new comment (body as JSON on stdin) and return its id.
 * @param {string} repo @param {string} issue @param {string} payload @param {GhFn} gh
 * @returns {UpsertResult}
 */
function post(repo, issue, payload, gh) {
  const r = gh(["api", "-X", "POST", `repos/${repo}/issues/${issue}/comments`, "--input", "-"], {
    input: payload,
    allowFail: true,
  });
  if (r.status !== 0) return ghError(`create a comment on ${repo}#${issue}`, r);
  const id = idOf(parse(r.out));
  if (!id)
    return {
      error: `gh created a comment on ${repo}#${issue} but returned no id: look at the issue, then run it again.`,
    };
  return { id, created: true };
}

/**
 * Always create a NEW record comment of `kind` on `repo#issue` (the append kinds: waiting, qa,
 * review, proof). Same checks and REST path as the create branch of `upsertComment`.
 * @param {Omit<UpsertInput, "id">} input @param {GhFn} [gh] @returns {UpsertResult}
 */
export function appendComment(input, gh = realGh) {
  const bad = inputError(input);
  if (bad) return { error: bad };
  return post(input.repo, String(input.issue), JSON.stringify({ body: input.body }), gh);
}

// ── issuekit record ──────────────────────────────────────────────────────────

/** @typedef {import("../../lib/issue-kinds.js").KindSpec} KindSpec */
/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {Record<string, unknown>} Fields */
/** @typedef {{ issue: string, kind: string, spec: KindSpec, fields: Fields, evidenceFile?: string }} RecordRequest */
/** @typedef {{ gh?: GhFn, cwd?: string, now?: Date, log?: (line: string) => void,
 *   readInput?: (source: string) => string }} RecordDeps */

const USAGE =
  "issuekit record <N> --kind <kind> --from-file <json|-> [--evidence-file <path>] [--repo R] [--child <name>]";
/** The kinds whose record names the code repo it judged (`code-repo:`, #198). */
const STAMPED = ["qa", "review"];
/** The kinds written by another tool, and where. */
const ELSEWHERE = Object.freeze({
  design:
    "the Design is written only by the design tool (ui/server/mcp-tools/epic-tool.js) at the owner's approval: approve it there",
  plan: "the Plan is written only by the design tool (ui/server/mcp-tools/epic-tool.js), with the Design, at the owner's approval: approve the Design there",
  attempt:
    "an attempt has its own command: run `issuekit attempt <N> --result failed|fixed|partial|blocked --from-file <json>`",
  intake:
    "the intake text is the body an issue is filed with: write it when the issue is filed, with `issuekit new`",
  original:
    "the original text of an issue is kept only by `issuekit record <N> --kind contract`, when the contract replaces the body: record the contract",
});
/** The proof results that remove the evidence folder of the issue. */
const CLEARS_EVIDENCE = ["works", "none"];
/** How much of an original issue text is kept in the thread when the contract replaces it. */
const KEEP_CHARS = 4000;

/** The stand-in repository of the check before gh is asked: the longest owner (39) and name
 * (100) GitHub takes, so a text that fits with it fits with the real repository. */
const LONG_REPO = `${"x".repeat(39)}/${"x".repeat(100)}`;

const SPECS = /** @type {Record<string, KindSpec>} */ (KINDS);
const WRITABLE = Object.keys(KINDS).filter((k) => !(k in ELSEWHERE));

/** @param {string} source */
const readSource = (source) => readFileSync(source === "-" ? 0 : source, "utf8");

/** @param {Fields} f */
const clearsEvidence = (f) => f.result != null && CLEARS_EVIDENCE.includes(clean(f.result));

/** The fields as a JSON object read from `--from-file`, or the refusal (also `issuekit new`).
 * @param {Flags} flags @param {(source: string) => string} readInput
 * @returns {Fields | string} */
export function readFields(flags, readInput) {
  const src = str(flags["from-file"]);
  if (!src)
    return "--from-file is missing: pass the fields as a JSON object in a file, or - and send it on stdin";
  let raw;
  try {
    raw = readInput(src);
  } catch {
    return `--from-file "${src}" could not be read: write the JSON to that file first, or pass - and send it on stdin`;
  }
  const f = parseObject(raw);
  if (!f || Array.isArray(f))
    return `--from-file "${src}" is not a JSON object of field name → value: write one, such as {"result": "works"}`;
  return f;
}

/** The refusal of the evidence of a request, or null.
 * @param {string} kind @param {KindSpec} spec @param {Fields} f @param {Flags} flags */
function evidenceError(kind, spec, f, flags) {
  if (given(f.evidence))
    return `the field "evidence" is filled by --evidence-file only: remove it from the JSON and pass the file with --evidence-file <path>`;
  const ev = flags["evidence-file"];
  if (ev === undefined) return null;
  if (typeof ev !== "string" || !ev) return "--evidence-file needs a path: pass the file to save";
  if (!spec.fields.includes(EVIDENCE)) {
    const withEvidence = WRITABLE.filter((k) => SPECS[k]?.fields.includes(EVIDENCE));
    return `${kind} takes no evidence file: leave --evidence-file out (kinds that take one: ${withEvidence.join(", ")})`;
  }
  if (kind === "proof" && clearsEvidence(f))
    return `a proof with result "${clean(f.result)}" removes the evidence folder of the issue, so its evidence would be removed at once: leave --evidence-file out and put what was shown in the "shown" field`;
  return null;
}

/**
 * Every check that needs no gh call and saves nothing: the issue number, the kind, the fields,
 * the evidence flag, and the whole text with a stand-in evidence path at least as long as the
 * one `saveEvidence` gives (so a text that fits now still fits with the real path).
 * @param {string[]} pos @param {Flags} flags @param {(source: string) => string} readInput
 * @returns {RecordRequest}
 */
function request(pos, flags, readInput) {
  const issue = pos[0] ?? "";
  if (!/^[1-9]\d*$/.test(issue)) throw new Error(`record needs the issue number first: ${USAGE}`);
  const kind = str(flags.kind) ?? "";
  if (kind in ELSEWHERE)
    throw new Error(
      `record: "${kind}" is not written here: ${ELSEWHERE[/** @type {keyof typeof ELSEWHERE} */ (kind)]}.`,
    );
  const spec = SPECS[kind];
  if (!spec)
    throw new Error(
      `record: --kind "${kind}" has no template here: use one of ${WRITABLE.join(", ")}. ${USAGE}`,
    );
  const refuse = (/** @type {string} */ m) =>
    new Error(
      `record ${kind} #${issue}: ${m}. Nothing was written. Fields of ${kind}: ${fieldList(spec)}.`,
    );
  const f = readFields(flags, readInput);
  if (typeof f === "string") throw refuse(f);
  const bad = evidenceError(kind, spec, f, flags);
  if (bad) throw refuse(bad);
  const evidenceFile = str(flags["evidence-file"]);
  const repo = standInRepo(flags);
  const error = checkWithStandIns(kind, f, evidenceFile ? ["evidence"] : [], issue, repo);
  if (error) throw new Error(`record ${kind} #${issue}: ${error} Nothing was written.`);
  return { issue, kind, spec, fields: f, evidenceFile };
}

/** The repository the checks before gh use: `--repo` when given (a value with no evidence
 * folder is refused, nothing written), else the longest stand-in. @param {Flags} flags */
export function standInRepo(flags) {
  const given = str(flags.repo);
  if (given === undefined) return LONG_REPO;
  if (!repoFolder(given)) throw new Error(`--repo: ${repoFolderError(given)} Nothing was written.`);
  return given;
}

/** The repository the command resolved, refused (nothing written) when it has no evidence
 * folder. @param {Flags} flags @param {string} cwd */
export function resolvedRepo(flags, cwd) {
  const repo = resolveRepo(flags, cwd);
  if (!repoFolder(repo)) throw new Error(`${repoFolderError(repo)} Nothing was written.`);
  return repo;
}

/**
 * The code repo a qa or review record names (#198), null for every other kind: the code repo of
 * `verbRepos` (the resolution `issuekit commit` uses) run in `cwd`, or in the folder of the child
 * `--child <name>` names. At the parent of a workspace of 2+ repos (in no child nor a child's
 * linked worktree) `--child` is required; a name that is not a child of the manifest is refused.
 * `--repo` (the issue's destination) plays no part: the stamp is the folder's code repo.
 * Refusals throw before any write. @param {string} kind @param {Flags} flags @param {string} cwd
 * @returns {string | null}
 */
export function recordCodeRepo(kind, flags, cwd) {
  if (!STAMPED.includes(kind)) return null;
  const { dir, ws } = judgedFolder(kind, flags, cwd);
  try {
    return verbRepos({}, dir, "record").code; // the folder's repo: `--repo` moves the issue only
  } catch (e) {
    // One code repo that cannot be named (no config repo, no remote): no stamp, as before #198;
    // an unmarked record counts there. With 2+ repos the stamp is needed, so the refusal stands.
    if (ws && ws.repos.length > 1) throw e;
    return null;
  }
}

/** Where the unit tests of a qa or review record are looked for (#241): the git root of the folder
 * it judged (`judgedFolder`), with its child's name and the other children's in a workspace of 2+
 * repos. @param {string} kind @param {Flags} flags @param {string} cwd
 * @returns {import("./issuekit-record.tests.js").TestScope} */
function testScope(kind, flags, cwd) {
  const { dir, ws } = judgedFolder(kind, flags, cwd);
  const many = ws && ws.repos.length > 1 ? ws : null;
  const own = many ? (workspaceChild(many, dir)?.name ?? null) : null;
  const others = many ? many.repos.map((r) => r.name).filter((n) => n !== own) : [];
  return { root: projectDirOf(dir), own, others };
}

/** The folder a qa or review record judged and its workspace (`recordCodeRepo`): `cwd`, or the
 * child `--child` names; refusals throw. @param {string} kind @param {Flags} flags @param {string} cwd
 * @returns {{ dir: string, ws: ReturnType<typeof findWorkspace> }} */
function judgedFolder(kind, flags, cwd) {
  const refuse = (/** @type {string} */ m) =>
    new Error(`record ${kind}: ${m}. Nothing was written.`);
  if (flags.child === true) throw refuse("--child needs a name: pass --child <name>");
  const ws = findWorkspace(cwd);
  const names = ws?.repos.map((r) => r.name).join(", ") ?? "";
  const name = str(flags.child);
  let dir = cwd;
  if (name !== undefined) {
    const child = ws?.repos.find((r) => r.name === name);
    if (!child)
      throw refuse(
        ws
          ? `--child "${name}" is not a child of the workspace ${ws.file}: pass one of ${names}`
          : `--child "${name}": ${cwd} is in no workspace of several repos: leave --child out`,
      );
    dir = child.dir;
  } else if (ws && ws.repos.length > 1 && !workspaceChild(ws, cwd)) {
    throw refuse(
      `${cwd} is the parent of a workspace of ${ws.repos.length} repos, so the code repo this ${kind} judged is not known: pass --child <name>, one of ${names} (or run it in the repo the work is in)`,
    );
  }
  return { dir, ws };
}

/** The project folder: the git toplevel of `cwd`, else `cwd`. @param {string} cwd */
export function projectDirOf(cwd) {
  const top = run("git", ["rev-parse", "--show-toplevel"], { cwd, allowFail: true });
  return top.status === 0 && top.out ? top.out : cwd;
}

/** The folder whose `.xenomoon/` holds this command's state (board, evidence): the project of
 * `resolveProjectDir(cwd)`, which maps a git worktree to its main checkout's project (#103);
 * `projectDirOf(cwd)` when no project is found. @param {string} cwd */
export function stateDirOf(cwd) {
  return resolveProjectDir(cwd) || projectDirOf(cwd);
}

/** The task board the owner answers on, the one the ask tool writes (tasks-store.js
 * `projectTasksFile(ownerBoardDir(PROJECT_DIR))`): inside a multi-repo workspace the session is bound to the
 * workspace parent, so its board (`ownerBoardDir(projectDir)`); else the project's own. A
 * child's own `.xenomoon/tasks.json` is never read. Null when that board does not exist.
 * @param {string} projectDir @returns {string | null} */
export function boardFile(projectDir) {
  const file = projectTasksFile(ownerBoardDir(projectDir));
  return existsSync(file) ? file : null;
}

/** The tasks of a board file (a JSON list, as tasks-store.js `readTasks` reads it); [] when it
 * is missing, corrupt or not a list. @param {string | null} file
 * @returns {import("../../lib/types.js").Task[]} */
function boardTasks(file) {
  if (!file) return [];
  try {
    const v = /** @type {unknown} */ (JSON.parse(readFileSync(file, "utf8")));
    return Array.isArray(v) ? /** @type {import("../../lib/types.js").Task[]} */ (v) : [];
  } catch {
    return [];
  }
}

/** The board the contract check reads (readProjectBoardChecked: the owner board with a legacy
 * child board's tasks); thrown, nothing written, when it is there but cannot be read (#278).
 * @param {string} projectDir @param {string} where @returns {import("../../lib/types.js").Task[]} */
function checkedBoard(projectDir, where) {
  /** @type {ReturnType<typeof readProjectBoardChecked>} */
  let got;
  try {
    got = readProjectBoardChecked(projectDir);
  } catch (e) {
    got = { ok: false };
    where += ` (${/** @type {Error} */ (e).message})`;
  }
  if (got.ok) return got.tasks;
  throw new Error(
    `${where}: the task board cannot be read, so the issue's How far stop is not known. Repair or restore .xenomoon/tasks.json, then record again. Nothing was written.`,
  );
}

/**
 * The contract's How far is the one the issue's flow saved when it entered Contract (#278,
 * `savedStop`): the agent's line must be its label. An issue with no saved stop (it entered
 * Contract before the stop was saved) keeps the card rule: the answer of the newest answered
 * `how-far` question task of this repo and issue on the board (`answeredPreset`). Refused (thrown,
 * before any gh call) when the board cannot be read, when there is no stop, when the card's answer
 * is not one of the contract values, or when the agent's line differs. No settings are read. The
 * line is required by the template, so an omitted one is refused earlier by `checkWithStandIns`.
 * The flow and the card are looked up by the issue's board key (`issueKeyOf`: `x#12` for a repo
 * key, #265); `issue` itself stays the number the gh calls take. The board keys a flow by its
 * number only, so a contract for another repo (`--repo`, `boardOf` false: `boardIsOf`) never reads
 * the saved stop of this project's issue of that number; the card rule, scoped by repo, still holds.
 * @param {Fields} fields @param {string} repo @param {string} issue @param {string} projectDir
 * @param {() => boolean} [boardOf] are the board's flows this repo's issues; asked only when a
 *   saved stop is found (default: yes)
 */
export function checkHowFar(fields, repo, issue, projectDir, boardOf = () => true) {
  const where = `record contract #${issue}`;
  const board = checkedBoard(projectDir, where);
  const key = issueKeyOf(issue);
  const found = savedStop(board, String(cardIssue(key) ?? key));
  const saved = found && boardOf() ? found : null;
  if (saved) {
    const line = clean(fields.howFar);
    if (line === STOP_LABELS[saved]) return;
    throw new Error(
      `${where}: How far is "${line}" but the issue's flow saved "${STOP_LABELS[saved]}" when it entered Contract: write "howFar": "${STOP_LABELS[saved]}". Nothing was written.`,
    );
  }
  const answer = answeredPreset(board, { preset: "how-far", repo, issue: key });
  if (answer === null)
    throw new Error(
      `${where}: the issue's flow saved no How far stop and the owner has not answered How far for ${repo}#${issue}. Move the issue into Contract with the tasks tool (op "flow", to "contract"): that saves the project's default stop, or the owner's How far card when he said this issue is different; then record the contract. Nothing was written.`,
    );
  const values = SPECS.contract?.fields.find((f) => f.name === "howFar")?.values ?? [];
  const owner = answer.trim();
  if (!values.includes(owner))
    throw new Error(
      `${where}: the owner's How far answer "${owner}" is not one of ${values.join(" | ")}: ask again with the ask tool, kind: "how-far", issue ${issue}. Nothing was written.`,
    );
  const line = clean(fields.howFar);
  if (line !== owner)
    throw new Error(
      `${where}: How far is "${line}" but the owner answered "${owner}": write "howFar": "${owner}". Nothing was written.`,
    );
}

/** Remove the evidence files this run saved (a later step refused or failed), then the folders
 * this run created, deepest first, each only when empty (`rmdirSync` on the exact path, never
 * recursive), stopping at the first that cannot go. A folder that existed before is never in
 * `dirs`. @param {string} projectDir @param {string[]} rels @param {string[]} dirs */
function discard(projectDir, rels, dirs) {
  for (const rel of rels) {
    try {
      unlinkSync(path.join(projectDir, rel));
    } catch {
      /* already gone: nothing to undo */
    }
  }
  for (const rel of dirs) {
    try {
      rmdirSync(path.join(projectDir, rel));
    } catch {
      return; /* not empty (or gone): it and its parents stay */
    }
  }
}

/**
 * The check before anything is saved: `checkRecord` with each field of `names` (the fields a
 * saved file fills) set to a stand-in path at least as long as the one `saveEvidence` gives,
 * so a text that fits now still fits with the real paths. The refusal, or null.
 * @param {string} kind @param {Fields} fields @param {string[]} names @param {number | string} issue
 * @param {string} repo owner/name (`standInRepo`)
 * @returns {string | null}
 */
export function checkWithStandIns(kind, fields, names, issue, repo) {
  const standIn = `.xenomoon/evidence/${repoFolder(repo)}/${issue}/0000-00-00T00-00-00Z-${kind}-99.txt`;
  const f = { ...fields };
  for (const name of names) f[name] = standIn;
  return checkRecord(kind, f, { issue, repo }).error ?? null;
}

/**
 * The ONE save-then-write sequence of a record with saved files (after `checkWithStandIns`):
 * save each file of `files` (field name → source path) with `saveEvidence`, put its
 * project-relative path in that field, check the fields again, render the text and hand it to
 * `writeText`. A failed save, a refused check or a failed write discards every file saved in
 * this run and returns `{ error }`; so does anything in the sequence that throws.
 * `writeFile`: the evidence writer passed to `saveEvidence` (a seam of the tests).
 * @param {{ projectDir: string, repo: string, issue: string, kind: string, fields: Fields,
 *   files: Record<string, string>, now: Date,
 *   writeText: (body: string) => { line: string } | { error: string, wrote?: boolean },
 *   writeFile?: import("./issuekit-evidence.js").WriteFileFn }} a
 * @returns {{ line: string, fields: Fields } | { error: string, wrote?: boolean }}
 */
export function saveCheckWrite(a) {
  /** @type {string[]} */
  const saved = [];
  /** @type {string[]} */
  const dirs = [];
  try {
    const r = saveAll(a, saved, dirs);
    if ("error" in r) discard(a.projectDir, saved, dirs);
    return r;
  } catch (e) {
    discard(a.projectDir, saved, dirs);
    return { error: `the save or the write failed (${/** @type {Error} */ (e).message}).` };
  }
}

/** The sequence of `saveCheckWrite`; `saved` and `dirs` get what each save made, for the
 * rollback. @param {Parameters<typeof saveCheckWrite>[0]} a @param {string[]} saved
 * @param {string[]} dirs @returns {ReturnType<typeof saveCheckWrite>} */
function saveAll(a, saved, dirs) {
  const { projectDir, repo, issue, kind, fields, files, now, writeText, writeFile } = a;
  const f = { ...fields };
  for (const [name, file] of Object.entries(files)) {
    const s = saveEvidence({ projectDir, repo, issue, kind, file, now, writeFile });
    if ("error" in s) return s;
    saved.push(s.path);
    dirs.push(...s.created);
    f[name] = s.path;
  }
  const { error } = checkRecord(kind, f, { issue, repo });
  const r = error ? { error } : writeText(renderRecord(kind, f, { issue, repo }));
  return "error" in r ? r : { line: r.line, fields: f };
}

/** Whether `text` is a contract body this command wrote: provenance by the hidden mark, not
 * by its labels. Its LAST line is the record mark of kind contract (the contract render of
 * ui/lib/issue-kinds.body.js puts it there). @param {string} text */
export function isContract(text) {
  return clean(text).split("\n").at(-1)?.trimEnd() === markOf("contract");
}

/** The comment that keeps an original issue text in the thread: the mark of kind `original`
 * first (so a rerun finds it and keeps no second copy), then quoted (so none of its lines
 * reads as a heading or a gate marker), its first KEEP_CHARS characters, and how many were left
 * out. @param {string} original */
function keptText(original) {
  const chars = [...clean(original)];
  const left = chars.length - KEEP_CHARS;
  return [
    markOf("original"),
    "**The original text of this issue**, kept in the thread because the body is now the contract (`issuekit record --kind contract`):",
    "",
    ...chars
      .slice(0, KEEP_CHARS)
      .join("")
      .split("\n")
      .map((l) => `> ${l}`.trimEnd()),
    ...(left > 0
      ? [
          "",
          `*${left} more characters were left out here: the whole original text is in the edit history of the issue body.*`,
        ]
      : []),
  ].join("\n");
}

/**
 * Replace the body of `repo#issue` with the contract. A body that is not empty and is not a
 * contract this command wrote is first kept in the thread as one comment marked `original`,
 * unless such a comment is already there (a rerun after a failed body edit). When the kept
 * comment was written and the body edit fails, the error says so and carries `wrote: true`.
 * @param {string} repo @param {string} issue @param {string} body @param {GhFn} gh
 * @returns {{ kept: string | null, before: boolean } | { error: string, wrote?: boolean }}
 */
function writeContract(repo, issue, body, gh) {
  const r = gh(["api", `repos/${repo}/issues/${issue}`], { allowFail: true });
  if (r.status !== 0) return ghError(`read the body of ${repo}#${issue}`, r);
  const cur = /** @type {{ body?: unknown } | null} */ (parse(r.out));
  const old = typeof cur?.body === "string" ? cur.body : "";
  let kept = null;
  let before = false;
  if (old.trim() && !isContract(old)) {
    const found = findRecord(repo, issue, "original", gh);
    if ("error" in found) return found;
    before = found.id !== null;
    const p = found.id
      ? { id: found.id }
      : post(repo, issue, JSON.stringify({ body: keptText(old) }), gh);
    if ("error" in p) return p;
    kept = p.id;
  }
  const e = gh(["issue", "edit", issue, "-R", repo, "--body-file", "-"], {
    input: body,
    allowFail: true,
  });
  if (e.status === 0) return { kept, before };
  if (!kept || before) return ghError(`replace the body of ${repo}#${issue}`, e);
  return {
    error: `the original text is kept in comment ${kept}; the body of ${repo}#${issue} was not replaced (gh: ${oneLine(e)}): run the same command again (it keeps no second copy).`,
    wrote: true,
  };
}

/** Write the text by the kind's mode; the one line to print, or the error.
 * @param {RecordRequest} req @param {string} repo @param {string} body @param {GhFn} gh
 * @returns {{ line: string } | { error: string, wrote?: boolean }} */
function write({ issue, kind }, repo, body, gh) {
  const mode = SPECS[kind]?.mode;
  if (mode === "body") {
    const r = writeContract(repo, issue, body, gh);
    if ("error" in r) return r;
    const kept = r.kept
      ? `the original text ${r.before ? "already " : ""}kept in comment ${r.kept}`
      : "no original text to keep";
    return { line: `recorded contract #${issue}: replaced the issue body (${kept})` };
  }
  const input = { repo, issue, kind, body };
  const r = mode === "replace" ? upsertComment(input, gh) : appendComment(input, gh);
  if ("error" in r) return r;
  return {
    line: `recorded ${kind} #${issue}: ${r.created ? "created" : "replaced"} comment ${r.id}`,
  };
}

/** After a written proof "works" or "none": remove the evidence folder of this repository's
 * issue and say how many files went. Any other record: nothing. @param {RecordRequest} req
 * @param {Fields} fields @param {string} projectDir @param {string} repo */
function afterProof({ issue, kind }, fields, projectDir, repo) {
  if (kind !== "proof" || !clearsEvidence(fields)) return "";
  const rm = removeEvidence(projectDir, repo, issue);
  if (rm.error)
    return `; evidence folder not removed: ${rm.error}${rm.removed ? ` (${rm.removed} file(s) removed before it stopped)` : ""}`;
  return `; evidence folder: ${rm.removed} file(s) removed`;
}

/**
 * `issuekit record <N> --kind <kind> --from-file <json|-> [--evidence-file <path>]`: reads the
 * fields, refuses what `checkRecord` refuses, renders the text and writes it by the kind's mode
 * (replace: the marked comment; append: a new comment; body: the issue body). `--evidence-file`
 * is saved in the project's evidence folder before the text is written, and the text carries
 * its path. A qa or review text names its code repo (`recordCodeRepo`; `--child` at a workspace
 * parent). A proof "works" or "none" then removes that folder. Every refusal throws before
 * any write and saves nothing. `deps`: the seams of the tests.
 * @param {string[]} pos @param {Flags} flags @param {RecordDeps} [deps]
 */
export function cmdRecord(pos, flags, deps = {}) {
  const { gh = realGh, cwd = process.cwd(), now = new Date(), log = console.log } = deps;
  const req = request(pos, flags, deps.readInput ?? readSource);
  const { issue, kind } = req;
  maybeSwitchUser(flags, { mutating: true, config: findConfig(cwd), gh, cwd });
  const repo = resolvedRepo(flags, cwd);
  const codeRepo = recordCodeRepo(kind, flags, cwd);
  const projectDir = stateDirOf(cwd);
  if (kind === "contract")
    checkHowFar(req.fields, repo, issue, projectDir, () => boardIsOf(flags, cwd, repo));
  const untested = unitTestRefusal({
    kind,
    fields: req.fields,
    issue,
    board: () => (boardIsOf(flags, cwd, repo) ? boardTasks(boardFile(projectDir)) : []),
    readDesign: () => findRecord(repo, issue, "design", gh),
    scope: () => testScope(kind, flags, cwd),
  });
  if (untested) throw new Error(`record ${kind} #${issue}: ${untested} Nothing was written.`);
  // A failed proof stays on the same issue (#232): a closed one is reopened before anything is written.
  const failed = reopenForProof(kind, req.fields, repo, issue, gh);
  const r = saveCheckWrite({
    projectDir,
    repo,
    issue,
    kind,
    fields: req.fields,
    files: req.evidenceFile ? { evidence: req.evidenceFile } : {},
    now,
    writeText: (body) =>
      afterReopen(failed, repo, issue, write(req, repo, codeRepo ? stampCodeRepo(body, codeRepo) : body, gh)), // prettier-ignore
  });
  if ("error" in r) {
    if ("wrote" in r && r.wrote) throw new Error(`record ${kind} #${issue}: ${r.error}`);
    const list = `Fields of ${kind}:`;
    const tail = r.error.includes(list) ? "" : ` ${list} ${fieldList(req.spec)}.`;
    throw new Error(`record ${kind} #${issue}: ${r.error} Nothing was recorded.${tail}`);
  }
  const next = failedProofNext(failed, () => boardTasks(boardFile(projectDir)), issue);
  log(`${r.line}${afterProof(req, r.fields, projectDir, repo)}${next}`);
}
