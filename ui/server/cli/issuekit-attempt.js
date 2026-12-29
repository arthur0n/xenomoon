// issuekit attempt / resolve (issue #114): moved out of issuekit.js, which runs its CLI on
// import. The agent gives FIELDS; the comment text is the `attempt` kind of
// ui/lib/issue-kinds.body.js (it keeps the `<!-- issuekit:attempt n=… result=… -->` marker and
// the `## 🔁 Attempt <n>` heading that issuekit-show.js reads). Long output is not pasted:
// `--commands-file` / `--evidence-file` are saved in the project's evidence folder and the
// comment carries the path. A text over its limit is refused, nothing is saved or written.

import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import {
  gh as realGh,
  str,
  parseObject,
  findConfig,
  maybeSwitchUser,
  tmpPath,
  agentName,
  shortHead,
} from "./issuekit-lib.js";
import {
  appendComment,
  checkWithStandIns,
  saveCheckWrite,
  stateDirOf,
  resolvedRepo,
  standInRepo,
} from "./issuekit-record.js";
import { assertMayClose } from "./issuekit-close.js";
import { isAttempt } from "./issuekit-show.js";
import { KINDS } from "../../lib/issue-kinds.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {import("./issuekit-record.js").GhFn} GhFn */
/** @typedef {Record<string, unknown>} Fields */
/** @typedef {{ gh?: GhFn, cwd?: string, now?: Date, log?: (line: string) => void,
 *   readInput?: (source: string) => string,
 *   writeTemp?: (file: string, body: string) => void,
 *   writeEvidence?: import("./issuekit-evidence.js").WriteFileFn }} AttemptDeps */

const KIND = "attempt";
/** The results an attempt takes: one home, the kind's `result` field. */
const RESULTS =
  KINDS[KIND].fields.find((fs) => fs.name === "result")?.values ?? /** @type {string[]} */ ([]);
/** The fields the agent gives (the tool sets n, result, agent, head, time and the file paths). */
const GIVEN = ["hypothesis", "approach", "touched", "commands", "evidence", "conclusion"];
/** The field a saved file fills → its flag. */
const FILE_FLAGS = Object.freeze({ commandsFile: "commands-file", evidenceFile: "evidence-file" });
const SHAPE = `{${GIVEN.join(",")}}`;
/** The longest attempt number the kind takes, for the check before gh is asked for the real one. */
const N_STAND_IN = "999999";

/** @param {string} source */
const readSource = (source) => readFileSync(source === "-" ? 0 : source, "utf8");

/** The `--from-file` JSON object, or {} when the flag is absent; a throw on a bad one.
 * @param {Flags} flags @param {(source: string) => string} readInput @returns {Fields} */
function fromFile(flags, readInput) {
  const src = str(flags["from-file"]);
  if (!src) return {};
  let raw;
  try {
    raw = readInput(src);
  } catch {
    throw new Error(
      `--from-file "${src}" could not be read: write the JSON to that file first, or pass - and send it on stdin`,
    );
  }
  const f = parseObject(raw);
  if (!f || Array.isArray(f))
    throw new Error(`--from-file must be a JSON object ${SHAPE}: write one`);
  const extra = Object.keys(f).find((k) => !GIVEN.includes(k));
  if (extra)
    throw new Error(
      `--from-file: "${extra}" is not a field you give: use only ${SHAPE} (the tool sets n, result, agent, head and time; pass long output as a file with --commands-file / --evidence-file)`,
    );
  return f;
}

/** The agent's fields: `--from-file` JSON, then the flags over it; `touched` as a list
 * ("a:1,b:2" is split on commas). @param {Flags} flags @param {(source: string) => string} readInput */
function gatherFields(flags, readInput) {
  const f = fromFile(flags, readInput);
  for (const k of GIVEN) {
    const v = str(flags[k]);
    if (v !== undefined) f[k] = v;
  }
  if (typeof f.touched === "string")
    f.touched = f.touched
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
  return f;
}

/** The `--commands-file` / `--evidence-file` sources, field → path. @param {Flags} flags */
function fileFlags(flags) {
  /** @type {Record<string, string>} */
  const files = {};
  for (const [field, flag] of Object.entries(FILE_FLAGS)) {
    const v = flags[flag];
    if (v === undefined) continue;
    if (typeof v !== "string" || !v)
      throw new Error(`--${flag} needs a path: write the output to a file and pass its path`);
    files[field] = v;
  }
  const stdin = [flags["from-file"], ...Object.values(files)].filter((v) => v === "-");
  if (stdin.length > 1)
    throw new Error(
      "only one of --from-file, --commands-file, --evidence-file can read stdin (-): pass the others as files",
    );
  return files;
}

/** Whether `num` is an issue number, else a throw. @param {string} verb @param {string | undefined} num */
function issueOf(verb, num) {
  if (!num || !/^[1-9]\d*$/.test(num))
    throw new Error(`${verb} needs the issue number first, such as: issuekit ${verb} 114 …`);
  return num;
}

/** How many attempt comments the issue has (`isAttempt`: old and new shapes alike, never a
 * quoted marker in another record).
 * @param {string} repo @param {string} num @param {GhFn} gh */
function attemptCount(repo, num, gh) {
  const r = gh(["issue", "view", num, "-R", repo, "--json", "comments"], { allowFail: true });
  if (r.status !== 0)
    throw new Error(
      `gh could not read the comments of ${repo}#${num} (${r.err || "no output"}): check \`gh auth status\` and the issue number, then run it again. Nothing was written.`,
    );
  const comments = parseObject(r.out)?.comments;
  /** @type {Array<{ body?: unknown } | null>} */
  const list = Array.isArray(comments) ? comments : [];
  return list.filter((c) => isAttempt(c?.body)).length;
}

/** Replace each stdin source (`-`) of `files` by a temp copy of stdin; the temp paths made,
 * for `dropTemps`. Exception-safe: each path is registered before it is written, and when a
 * read or a write throws, every registered path is removed before the throw goes on.
 * @param {Record<string, string>} files @param {string} num
 * @param {(source: string) => string} readInput
 * @param {(file: string, body: string) => void} writeTemp @returns {string[]} */
function stdinTemps(files, num, readInput, writeTemp) {
  /** @type {string[]} */
  const temps = [];
  try {
    for (const [field, v] of Object.entries(files))
      if (v === "-") {
        const body = readInput("-");
        const p = tmpPath(`${field}-${num}`);
        temps.push(p);
        writeTemp(p, body);
        files[field] = p;
      }
  } catch (e) {
    dropTemps(temps);
    throw e;
  }
  return temps;
}

/** Remove the temp copies of stdin, whatever happened. @param {string[]} temps */
function dropTemps(temps) {
  for (const t of temps) {
    try {
      unlinkSync(t);
    } catch {
      /* already gone */
    }
  }
}

/** @param {string} repo @param {string} num @param {string[]} labels @param {GhFn} gh */
function addLabels(repo, num, labels, gh) {
  gh(["issue", "edit", num, "-R", repo, ...labels.flatMap((l) => ["--add-label", l])], {
    allowFail: true,
  });
}

/**
 * Check, number, save the files, render through the `attempt` kind and post one new comment;
 * then the attempt labels. Every refusal throws before anything is saved or written.
 * @param {string} verb @param {string} num @param {string} result @param {Fields} given
 * @param {Flags} flags @param {AttemptDeps} deps @returns {{ n: number, repo: string, line: string }}
 */
function postAttempt(verb, num, result, given, flags, deps) {
  const { gh = realGh, cwd = process.cwd(), now = new Date(), readInput = readSource } = deps;
  const files = fileFlags(flags);
  const footer = { agent: agentName(), head: shortHead(), time: now.toISOString() };
  const base = { ...given, result, ...footer };
  const fields = { ...base, n: N_STAND_IN };
  const early = checkWithStandIns(KIND, fields, Object.keys(files), num, standInRepo(flags));
  if (early) throw new Error(`${verb} #${num}: ${early} Nothing was written.`);
  maybeSwitchUser(flags, { mutating: true, config: findConfig(cwd), gh, cwd });
  const repo = resolvedRepo(flags, cwd);
  const n = attemptCount(repo, num, gh) + 1;
  const temps = stdinTemps(files, num, readInput, deps.writeTemp ?? writeFileSync);
  let r;
  try {
    r = saveCheckWrite({
      projectDir: stateDirOf(cwd),
      repo,
      issue: num,
      kind: KIND,
      fields: { ...base, n: String(n) },
      files,
      now,
      writeFile: deps.writeEvidence,
      writeText: (body) => {
        const p = appendComment({ repo, issue: num, kind: KIND, body }, gh);
        return "error" in p ? p : { line: `comment ${p.id}` };
      },
    });
  } finally {
    dropTemps(temps);
  }
  if ("error" in r) throw new Error(`${verb} #${num}: ${r.error} Nothing was written.`);
  addLabels(
    repo,
    num,
    ["issuekit:attempted", ...(result === "blocked" ? ["issuekit:blocked"] : [])],
    gh,
  );
  return { n, repo, line: r.line };
}

/**
 * `issuekit attempt <N> --result failed|fixed|partial|blocked [fields] [--from-file json|-]
 * [--commands-file f] [--evidence-file f]`. `deps`: the seams of the tests.
 * @param {string[]} pos @param {Flags} flags @param {AttemptDeps} [deps]
 */
export function cmdAttempt(pos, flags, deps = {}) {
  const num = issueOf("attempt", pos[0]);
  const result = str(flags.result) ?? "";
  if (!RESULTS.includes(result))
    throw new Error(
      `--result must be one of: ${RESULTS.join("|")}: pass the outcome of this attempt`,
    );
  const readInput = deps.readInput ?? readSource;
  const { n, line } = postAttempt(
    "attempt",
    num,
    result,
    gatherFields(flags, readInput),
    flags,
    deps,
  );
  (deps.log ?? console.log)(`logged Attempt ${n} (${result}) on #${num}: ${line}`);
}

/**
 * `issuekit resolve <N> --cause "…" [--fix "…"] [--close] [--label L]`: a "fixed" attempt whose
 * conclusion is `ROOT CAUSE (verified): <cause>` and approach the fix, then the resolved label,
 * and the issue closed with `--close` (refused before Proof, nothing written: issuekit-close.js).
 * `deps`: the seams of the tests.
 * @param {string[]} pos @param {Flags} flags @param {AttemptDeps} [deps]
 */
export function cmdResolve(pos, flags, deps = {}) {
  const num = issueOf("resolve", pos[0]);
  const cause = str(flags.cause);
  if (!cause) throw new Error('resolve needs --cause "<verified root cause>": pass it');
  const fix = str(flags.fix);
  const fields = {
    hypothesis: "(resolved)",
    ...(fix ? { approach: fix } : {}),
    conclusion: `ROOT CAUSE (verified): ${cause}`,
    ...gatherFields(flags, deps.readInput ?? readSource),
  };
  const { gh = realGh, cwd = process.cwd() } = deps;
  if (flags.close)
    assertMayClose({ verb: "resolve --close", num, repo: resolvedRepo(flags, cwd), cwd, flags });
  const { n, repo, line } = postAttempt("resolve", num, "fixed", fields, flags, deps);
  const label = str(flags.label) ?? "issuekit:resolved";
  addLabels(repo, num, [label], gh);
  if (flags.close) gh(["issue", "close", num, "-R", repo], { allowFail: true });
  (deps.log ?? console.log)(
    `resolved #${num} (Attempt ${n}, label ${label}${flags.close ? ", closed" : ""}): ${line}`,
  );
}
