// Epic tool: the contract surface for the xeno-epic convention (a tiny wayfinder —
// see plugin/skills/xeno-epic/SKILL.md). An epic is ONE durable container for an
// effort bigger than a slice: goal, open decisions (the frontier), decisions ledger,
// fog (not-yet-specified), out-of-scope, child slices. The TOOL owns the shape and
// the writes — agents pass params, never hand-edit the body — so the ceremony stays
// deterministic. Store: a GitHub issue labelled `epic` on the project repo (raw `gh`,
// issuekit-style) when the project names an issues repo (settings `github.issuesRepo`, every gh
// call then carries -R) or has an origin remote; otherwise a local design/epics/<slug>.md.
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { PROJECT_DIR } from "../core/config.js";
import { loadWorkspace } from "../../lib/workspace.js";
import { resolveGithubContext } from "../../lib/github-context.js";
import { projectConfig } from "../cli/issuekit-lib.js";
import { clean } from "../../lib/issue-texts.js";
import { assertIdentityCurrent } from "../core/gh-token.js";
import { inputError } from "../../lib/epic-limits.js";
import {
  append,
  items,
  opError,
  parse,
  removeMatch,
  rawText,
  serialize,
  snapshot,
} from "./epic-tool.body.js";

/** The one seam for child processes (gh, git): `makeEpicTool({ exec })` swaps it so a test
 * fakes gh and sees every call. @typedef {(cmd: string, args: string[], opts: object) => string} Exec */
let run = /** @type {Exec} */ (/** @type {unknown} */ (execFileSync));

/** The repo every gh call targets: the issues repo, or null for gh's own (today's) choice.
 * @typedef {string | null} Repo */
/** @param {Repo} repo @returns {string[]} */
const repoArgs = (repo) => (repo ? ["-R", repo] : []);

/** @param {string[]} args @param {Repo} repo @param {object} [more] extra run options
 * @returns {string} */
function gh(args, repo, more = {}) {
  return run("gh", [...args, ...repoArgs(repo)], {
    cwd: PROJECT_DIR,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...more,
  });
}

/** issuekit-lib's runner shape over the one seam, for `projectConfig` (its git probe).
 * @type {NonNullable<Parameters<typeof projectConfig>[1]>["run"]} */
const kitRun = (cmd, args, opts = {}) => {
  try {
    const out = run(cmd, args, {
      cwd: opts.cwd,
      input: opts.input,
      encoding: "utf8",
      stdio: "pipe",
    });
    return { status: 0, out: String(out).trim(), err: "" };
  } catch (e) {
    if (!opts.allowFail) throw e;
    const x = /** @type {{ status?: number, stderr?: string, message?: string }} */ (e);
    return { status: x.status ?? 1, out: "", err: (x.stderr ?? x.message ?? "").trim() };
  }
};

/** The issues repo the project's settings name (`github.issuesRepo`), else null. Read on every
 * op, never cached. THROWS, naming the settings file, when the binding cannot be read.
 * @returns {Repo} */
function issuesRepo() {
  const config = (/** @type {string} */ dir) => projectConfig(dir, { run: kitRun });
  const { github } = resolveGithubContext(PROJECT_DIR, { config });
  assertIdentityCurrent(github); // a token of a user the settings no longer name (#140)
  return github?.issuesRepo ?? null;
}

/** @returns {boolean} whether the project repo has an origin remote (→ GitHub store). */
function hasOrigin() {
  try {
    run("git", ["-C", PROJECT_DIR, "remote", "get-url", "origin"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** The GitHub store: a named issues repo, else an origin remote. @param {Repo} repo */
const githubStore = (repo) => !!repo || hasOrigin();

/** A multi-repo workspace parent (ui/lib/workspace.js) has no origin, so hasOrigin() picks the
 * LOCAL store — a correct-looking answer that is a silent choice (probe #35 item 5). Say it on
 * every result instead. Empty when the store is GitHub or the project is not a workspace.
 * @param {Repo} repo @returns {string} */
function workspaceNote(repo) {
  if (githubStore(repo)) return "";
  try {
    const ws = loadWorkspace(PROJECT_DIR);
    return ws
      ? `\n⚠ workspace parent (${ws.repos.length} repos, no origin): epics use the LOCAL store ` +
          `(design/epics/ under the parent), not any child repo's GitHub issues.`
      : "";
  } catch (e) {
    return `\n⚠ ${e instanceof Error ? e.message : String(e)}`;
  }
}

const localDir = () => path.join(PROJECT_DIR, "design", "epics");
/** @param {string} ref @returns {{ kind: "github", num: string } | { kind: "local", file: string }} */
function resolveRef(ref) {
  const num = /^#?(\d+)$/.exec(ref.trim());
  if (num) return { kind: "github", num: num[1] ?? "" };
  return { kind: "local", file: path.join(localDir(), `${ref.trim()}.md`) };
}

/** A GitHub ref that is not labelled `epic` is refused before any write: its body may be
 * the Contract of a flow issue. @param {string} num */
const notEpic = (num) =>
  `#${num} is not an epic (it has no "epic" label), so the epic tool does not read or edit ` +
  `it; nothing was written. Use op:"list" to find the epic's number, or op:"chart" to create one.`;

/** The refusal for an op's ref, or null: a missing ref, or a local ref ending in `.archive` (it
 * names the decisions archive op:"archive" writes, never an epic, so it is refused for every op
 * and no op rewrites the archive as an epic). @param {EpicInput} input */
function refError(input) {
  if (!input.ref) return `op "${input.op}" needs a ref (issue number or local slug).`;
  const m = /^(.*)\.archive$/i.exec(input.ref.trim());
  if (!m) return null;
  return (
    `"${input.ref.trim()}" is the decisions archive of an epic, not an epic, so the epic tool does not ` +
    `read or edit it; nothing was written. Use the epic's own ref "${m[1]}".`
  );
}

/** @param {ReturnType<typeof resolveRef>} loc @param {Repo} repo
 * @returns {{ title: string, body: string, epic: boolean }} */
function load(loc, repo) {
  if (loc.kind === "github") {
    const raw = /** @type {unknown} */ (
      JSON.parse(gh(["issue", "view", loc.num, "--json", "title,body,labels"], repo))
    );
    const j = /** @type {{ title: string, body?: string, labels?: Array<{ name?: string }> }} */ (
      raw
    );
    const epic = (j.labels ?? []).some((l) => l?.name === "epic");
    return { title: j.title, body: j.body ?? "", epic };
  }
  const text = readFileSync(loc.file, "utf8");
  const m = /^# (.*)\n?/.exec(text);
  return {
    title: m?.[1] ?? path.basename(loc.file, ".md"),
    body: text.replace(/^# .*\n?/, ""),
    epic: true,
  };
}

/** @param {ReturnType<typeof resolveRef>} loc @param {string} title @param {string} body
 * @param {Repo} repo */
function store(loc, title, body, repo) {
  if (loc.kind === "github") {
    run("gh", ["issue", "edit", loc.num, "--body-file", "-", ...repoArgs(repo)], {
      cwd: PROJECT_DIR,
      input: body,
      encoding: "utf8",
    });
  } else {
    writeFileSync(loc.file, `# ${title}\n\n${body}`);
  }
}

/** @param {string} title @param {Map<string, string[]>} map @returns {string} */
function summary(title, map) {
  const open = items(map, "Open decisions");
  const fog = items(map, "Not yet specified");
  const done = items(map, "Decisions so far").length;
  const slices = items(map, "Slices");
  return [
    `epic: ${title}`,
    `goal: ${items(map, "Goal").join(" ") || "—"}`,
    `open decisions (${open.length}):${open.length ? "\n" + open.join("\n") : " none — frontier clear"}`,
    `decided: ${done} · fog: ${fog.length} · slices: ${slices.length}`,
    fog.length ? `fog:\n${fog.join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** @typedef {{ op: string, ref?: string, title?: string, goal?: string, notes?: string,
 *   question?: string, owner?: string, from_fog?: string, name?: string, answer?: string,
 *   link?: string, reason?: string }} EpicInput */

/** op:"chart" — create the epic on the picked store. @param {EpicInput} input @param {Repo} repo
 * @returns {string} */
function opChart(input, repo) {
  const title = input.title ?? "untitled epic";
  const map = parse("");
  const before = snapshot(map);
  /** @type {Array<[string, string]>} */
  const added = [];
  append(map, "Goal", input.goal ?? "—");
  if (input.notes) append(map, "Notes", input.notes, added);
  const err = opError(before, map, added);
  if (err) return `${err} Nothing was written.`;
  const body = serialize(map);
  if (githubStore(repo)) {
    try {
      gh(["label", "create", "epic", "--color", "B08D57", "--description", "Xenomoon epic"], repo);
    } catch {
      /* label already exists */
    }
    const url = run(
      "gh",
      [
        "issue",
        "create",
        "--title",
        `Epic: ${title}`,
        "--label",
        "epic",
        "--body-file",
        "-",
        "--assignee",
        "@me",
        ...repoArgs(repo),
      ],
      { cwd: PROJECT_DIR, input: body, encoding: "utf8" },
    );
    return `epic charted (github): ${String(url).trim()}\nUse the issue number as ref.`;
  }
  mkdirSync(localDir(), { recursive: true });
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const file = path.join(localDir(), `${slug}.md`);
  store({ kind: "local", file }, `Epic: ${title}`, body, null);
  return `epic charted (local): design/epics/${slug}.md — ref "${slug}".`;
}

/** op:"list" — open epics on the active store. @param {Repo} repo @returns {string} */
function opList(repo) {
  if (githubStore(repo))
    return (
      gh(["issue", "list", "--label", "epic", "--state", "open"], repo).trim() || "no open epics"
    );
  const files = existsSync(localDir())
    ? readdirSync(localDir()).filter((f) => f.endsWith(".md") && !f.endsWith(".archive.md"))
    : [];
  return files.length
    ? files.map((f) => `- ${f.replace(/\.md$/, "")}`).join("\n")
    : "no open epics";
}

/** op:"next" — the first open decision. @param {Map<string, string[]>} map @returns {string} */
function opNext(map) {
  const open = items(map, "Open decisions");
  return open[0]
    ? `next decision: ${open[0]}`
    : "frontier clear — no open decisions; check fog/status.";
}

/** op:"archive" — move every line of "Decisions so far", word for word, out of the epic (GitHub:
 * one comment on the epic issue; local: appended to design/epics/<slug>.archive.md) and leave one
 * pointer line. The new epic passes opError() before the archive is written; then it is saved.
 * @param {ReturnType<typeof resolveRef>} loc @param {string} title
 * @param {Map<string, string[]>} map @param {Repo} repo @param {string} today
 * @returns {string} */
function opArchive(loc, title, map, repo, today) {
  const S = "Decisions so far";
  if (!items(map, S).length)
    return `"${S}" is empty: there is nothing to archive. Nothing was written.`;
  const old = rawText(map, S);
  const before = snapshot(map);
  const archiveFile = loc.kind === "local" ? loc.file.replace(/\.md$/, ".archive.md") : "";
  const where = archiveFile
    ? `design/epics/${path.basename(archiveFile)}`
    : "a comment on this issue";
  map.set(S, []);
  /** @type {Array<[string, string]>} */
  const added = [];
  append(map, S, `- Earlier decisions moved word for word to ${where} (${today}).`, added);
  const err = opError(before, map, added);
  if (err) return `${err} Nothing was written.`;
  if (loc.kind === "github")
    run("gh", ["issue", "comment", loc.num, "--body-file", "-", ...repoArgs(repo)], {
      cwd: PROJECT_DIR,
      input: old,
      encoding: "utf8",
    });
  else appendFileSync(archiveFile, `${old}\n`);
  store(loc, title, serialize(map), repo);
  return summary(title, map);
}

/** Mutating ops on a loaded epic. Each returns an error string, or null when the
 * mutation applied and the epic should be stored + summarized.
 * @type {Record<string, (input: EpicInput, map: Map<string, string[]>, today: string, added: Array<[string, string]>) => string | null>} */
const MUTATIONS = {
  goal(input, map, _today, added) {
    if (!input.goal) return "goal needs `goal`.";
    map.set("Goal", []);
    append(map, "Goal", input.goal, added);
    return null;
  },
  open(input, map, _today, added) {
    if (!input.question) return "open needs `question`.";
    if (input.from_fog) removeMatch(map, "Not yet specified", input.from_fog);
    append(
      map,
      "Open decisions",
      `- [ ] ${input.question}${input.owner ? ` (owner: ${input.owner})` : ""}`,
      added,
    );
    return null;
  },
  decide(input, map, today, added) {
    if (!input.name || !input.answer) return "decide needs `name` and `answer`.";
    removeMatch(map, "Open decisions", input.name);
    append(
      map,
      "Decisions so far",
      `- **${input.name}** — ${input.answer}${input.link ? ` ([detail](${input.link}))` : ""} (${today})`,
      added,
    );
    return null;
  },
  fog(input, map, _today, added) {
    if (!input.question) return "fog needs `question`.";
    append(map, "Not yet specified", `- ${input.question}`, added);
    return null;
  },
  scope_out(input, map, _today, added) {
    if (!input.question) return "scope_out needs `question` (the ruled-out work).";
    append(
      map,
      "Out of scope",
      `- ${input.question}${input.reason ? ` — ${input.reason}` : ""}`,
      added,
    );
    return null;
  },
  slice(input, map, _today, added) {
    if (!input.link) return "slice needs `link` (issue #/URL or PRD path).";
    append(map, "Slices", `- [ ] ${input.link}`, added);
    return null;
  },
};

/** The epic maps read from GitHub, per repo key, with the time of the read (#155). One project
 * server serves one project, so the key "" (the project's own origin) is one repository and the
 * map holds one entry per repository of that project.
 * @type {Map<string, { at: number, maps: EpicMap[] }>} */
const ghMaps = new Map();
/** How long a GitHub read of the maps stands, and how long it may take. */
export const EPIC_MAPS_TTL_MS = 5 * 60_000;
export const EPIC_MAPS_TIMEOUT_MS = 10_000;

/** The maps of the epics on GitHub (one `gh issue list`, open and closed, at most 200), cached
 * for EPIC_MAPS_TTL_MS per repo. A read that fails or passes EPIC_MAPS_TIMEOUT_MS counts as no
 * epic and is cached too, so the next Codex calls do not wait on it again.
 * @param {Repo} repo @param {(body: string) => string[]} slicesOf @param {number} now
 * @returns {EpicMap[]} */
function githubEpicMaps(repo, slicesOf, now) {
  const key = repo ?? "";
  const hit = ghMaps.get(key);
  if (hit && now - hit.at < EPIC_MAPS_TTL_MS) return hit.maps;
  /** @type {EpicMap[]} */
  let maps;
  try {
    const args = ["issue", "list", "--label", "epic", "--state", "all", "--limit", "200"];
    const raw = /** @type {unknown} */ (
      JSON.parse(
        gh([...args, "--json", "number,title,body"], repo, { timeout: EPIC_MAPS_TIMEOUT_MS }),
      )
    );
    const list = /** @type {Array<{ number: number, title: string, body?: string }>} */ (raw);
    maps = list.map((j) => ({
      ref: String(j.number),
      title: j.title,
      slices: slicesOf(j.body ?? ""),
    }));
  } catch {
    maps = [];
  }
  ghMaps.set(key, { at: now, maps });
  return maps;
}

/** An epic map as a reader sees it: its ref (issue number or local slug), title and the
 * content lines of its "Slices" section (`items`, the tool's own parsing).
 * @typedef {{ ref: string, title: string, slices: string[] }} EpicMap */

/** Every epic map on the store the tool uses (#155): the GitHub store's (githubEpicMaps: cached,
 * time-limited, never throws), else the files in design/epics/, read each time. THROWS when the
 * local store cannot be read. `now` is the clock (tests). @param {{ now?: () => number }} [deps]
 * @returns {EpicMap[]} */
export function readEpicMaps(deps = {}) {
  const repo = issuesRepo();
  /** @param {string} body */
  const slicesOf = (body) => items(parse(body), "Slices");
  if (githubStore(repo)) return githubEpicMaps(repo, slicesOf, (deps.now ?? Date.now)());
  if (!existsSync(localDir())) return [];
  return readdirSync(localDir())
    .filter((f) => f.endsWith(".md"))
    .map((f) => {
      const { title, body } = load({ kind: "local", file: path.join(localDir(), f) }, null);
      return { ref: f.replace(/\.md$/, ""), title, slices: slicesOf(body) };
    });
}

/** The text params an op writes into the epic. */
const TEXT_FIELDS = /** @type {const} */ ([
  "title",
  "goal",
  "notes",
  "question",
  "owner",
  "from_fog",
  "name",
  "answer",
  "link",
  "reason",
]);

/** The input with every text param cleaned (CRLF → LF, trimmed); an empty one is dropped.
 * @param {EpicInput} input @returns {EpicInput} */
function cleanInput(input) {
  /** @type {Record<string, string | undefined>} */
  const out = { ...input };
  for (const f of TEXT_FIELDS) out[f] = clean(input[f]) || undefined;
  return /** @type {EpicInput} */ (out);
}

/** The op parameter: every op, with what it does. */
const OP = z
  .enum([
    "chart",
    "goal",
    "status",
    "next",
    "open",
    "decide",
    "archive",
    "fog",
    "scope_out",
    "slice",
    "list",
  ])
  .describe(
    "chart: create an epic · goal: set or replace the goal of an existing epic · " +
      "status: full summary · next: first open decision · " +
      "open: add an open decision (optionally graduating a fog line) · decide: resolve " +
      "a decision into the ledger · archive: move every decision of the ledger word for word " +
      "out of the epic (a comment on the epic issue, or design/epics/<slug>.archive.md) and " +
      "leave one pointer line, to make an over-limit epic shorter · fog: note a " +
      "not-yet-specifiable question · scope_out: rule work beyond the goal · " +
      "slice: link a child slice · list: open epics",
  );

/**
 * @param {{ exec?: Exec }} [deps] `exec`
 *   replaces execFileSync for gh and git (tests only).
 */
export function makeEpicTool(deps = {}) {
  if (deps.exec) run = deps.exec;
  return tool(
    "epic",
    "Contract surface for xeno-epics — durable containers for efforts bigger than one " +
      "slice (goal, open decisions, decisions ledger, fog, out-of-scope, slices). The tool " +
      "owns the body shape and every write; never edit an epic by hand. Stored as a GitHub " +
      "issue labelled `epic` on the project's issues repo (settings github.issuesRepo) or, " +
      "without one, on the project repo when it has an origin remote, else " +
      "design/epics/<slug>.md. `ref` is the issue number (e.g. 42) or the local slug. " +
      "Route each open decision to its owning agent (see the xeno-epic skill); resolve ONE " +
      "decision per session. A GitHub ref must carry the `epic` label. Each new entry, each " +
      "section and the whole body have size limits: an op past one is refused, never cut; " +
      'op "archive" moves the decisions ledger out of an epic that is over its limit.',
    {
      op: OP,
      ref: z
        .string()
        .optional()
        .describe("issue number or local slug (all ops except chart/list; archive needs only ref)"),
      title: z.string().optional().describe("chart: epic title; also the local slug fallback"),
      goal: z
        .string()
        .optional()
        .describe("chart, goal: destination, 1–2 lines — what done looks like"),
      notes: z
        .string()
        .optional()
        .describe("chart: skills/conventions/preferences for this effort"),
      question: z.string().optional().describe("open/fog: the decision or dim question"),
      owner: z
        .string()
        .optional()
        .describe("open: owning agent for the decision (e.g. product-owner)"),
      from_fog: z
        .string()
        .optional()
        .describe("open: substring of the fog line this graduates (removed)"),
      name: z
        .string()
        .optional()
        .describe("decide: short decision name (matched against open decisions)"),
      answer: z
        .string()
        .optional()
        .describe("decide: the resolution — verbatim where it is user intent"),
      link: z
        .string()
        .optional()
        .describe("decide/slice: URL or path holding the detail (PRD, issue, doc)"),
      reason: z.string().optional().describe("scope_out: why this is beyond the goal"),
    },
    async (rawInput) => {
      /** @type {Repo | undefined} undefined until the op has read the settings */
      let repo;
      /** @param {string} text */
      const ok = (text) => ({
        content: [
          {
            type: /** @type {const} */ ("text"),
            text: text + (repo === undefined ? "" : workspaceNote(repo)),
          },
        ],
      });
      try {
        repo = issuesRepo();
        const input = cleanInput(rawInput);
        const textErr = inputError(Object.fromEntries(TEXT_FIELDS.map((f) => [f, input[f]])));
        if (textErr) return ok(`${textErr} Nothing was written.`);
        if (input.op === "chart") return ok(opChart(input, repo));
        if (input.op === "list") return ok(opList(repo));
        const refErr = refError(input);
        if (refErr) return ok(refErr);
        const loc = resolveRef(String(input.ref));
        const { title, body, epic } = load(loc, repo);
        if (!epic && loc.kind === "github") return ok(notEpic(loc.num));
        const map = parse(body);
        if (input.op === "status") return ok(summary(title, map));
        if (input.op === "next") return ok(opNext(map));
        const today = new Date().toISOString().slice(0, 10);
        if (input.op === "archive") return ok(opArchive(loc, title, map, repo, today));
        const mutation = MUTATIONS[input.op];
        if (!mutation) return ok(`unknown op "${input.op}".`);
        const before = snapshot(map);
        /** @type {Array<[string, string]>} */
        const added = [];
        const err = mutation(input, map, today, added) ?? opError(before, map, added);
        if (err) return ok(`${err} Nothing was written.`);
        store(loc, title, serialize(map), repo);
        return ok(summary(title, map));
      } catch (e) {
        return ok(`epic tool error: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );
}
