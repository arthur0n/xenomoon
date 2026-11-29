// Epic tool: the contract surface for the xeno-epic convention (a tiny wayfinder —
// see plugin/skills/xeno-epic/SKILL.md). An epic is ONE durable container for an
// effort bigger than a slice: goal, open decisions (the frontier), decisions ledger,
// fog (not-yet-specified), out-of-scope, child slices. The TOOL owns the shape and
// the writes — agents pass params, never hand-edit the body — so the ceremony stays
// deterministic. Store: a GitHub issue labelled `epic` on the project repo (raw `gh`,
// issuekit-style) when the project has an origin remote; otherwise a local
// design/epics/<slug>.md with the identical body.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { PROJECT_DIR } from "../core/config.js";
import { loadWorkspace } from "../../lib/workspace.js";
import { clean } from "../../lib/issue-texts.js";
import {
  EPIC_LIMITS,
  entryError,
  grownError,
  inputError,
  sectionLimit,
} from "../../lib/epic-limits.js";

const SECTIONS = /** @type {const} */ ([
  "Goal",
  "Notes",
  "Open decisions",
  "Decisions so far",
  "Not yet specified",
  "Out of scope",
  "Slices",
]);

/** The one seam for child processes (gh, git): `makeEpicTool({ exec })` swaps it so a test
 * fakes gh and sees every call. @typedef {(cmd: string, args: string[], opts: object) => string} Exec */
let run = /** @type {Exec} */ (/** @type {unknown} */ (execFileSync));

/** @param {string[]} args @returns {string} */
function gh(args) {
  return run("gh", args, {
    cwd: PROJECT_DIR,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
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

/** A multi-repo workspace parent (ui/lib/workspace.js) has no origin, so hasOrigin() picks the
 * LOCAL store — a correct-looking answer that is a silent choice (probe #35 item 5). Say it on
 * every result instead. Empty when the project has an origin or is not a workspace.
 * @returns {string} */
function workspaceNote() {
  if (hasOrigin()) return "";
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

/** Parse an epic body into its sections. Unknown leading text is kept under "".
 * @param {string} body @returns {Map<string, string[]>} */
function parse(body) {
  const map = new Map([["", /** @type {string[]} */ ([])]]);
  let cur = "";
  for (const line of body.split("\n")) {
    const h = /^## (.+)$/.exec(line);
    if (h) {
      cur = (h[1] ?? "").trim();
      if (!map.has(cur)) map.set(cur, []);
    } else {
      const arr = map.get(cur);
      if (arr) arr.push(line);
    }
  }
  return map;
}

/** @param {Map<string, string[]>} map @returns {string} */
function serialize(map) {
  const parts = [];
  const head = (map.get("") ?? []).join("\n").trim();
  if (head) parts.push(head);
  for (const s of SECTIONS) {
    const lines = (map.get(s) ?? [])
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    parts.push(`## ${s}\n\n${lines || "_none_"}`);
  }
  return parts.join("\n\n") + "\n";
}

/** Non-empty content lines of a section. @param {Map<string, string[]>} map @param {string} s */
const items = (map, s) =>
  (map.get(s) ?? []).map((l) => l.trim()).filter((l) => l && l !== "_none_");

/** Append a line to a section, and record it in `added` (the new entries an op writes,
 * each checked against the entry limit).
 * @param {Map<string, string[]>} map @param {string} s @param {string} line
 * @param {Array<[string, string]>} [added] */
function append(map, s, line, added) {
  map.set(s, [...items(map, s), line]);
  added?.push([s, line]);
}

/** The text of a section as it is measured and compared: its content lines, each line of a
 * multi-line entry trimmed as `items` trims a stored line.
 * @param {Map<string, string[]>} map @param {string} s */
const sectionText = (map, s) =>
  items(map, s)
    .flatMap((l) => l.split("\n"))
    .map((l) => l.trim())
    .filter((l) => l && l !== "_none_")
    .join("\n");

/**
 * The refusal for an op that would change, once the stored text is read back (serialise,
 * reparse), a section other than what the op wrote: every section must read back exactly as
 * the op left it, so a section the op does not target stays as it was before the op. Null when
 * the shape holds. @param {ReturnType<typeof snapshot>} before @param {Map<string, string[]>} map
 */
function shapeError(before, map) {
  const back = parse(serialize(map));
  for (const s of SECTIONS) {
    const meant = sectionText(map, s);
    if (sectionText(back, s) === meant) continue;
    const role = meant === before.sections.get(s) ? "a section this op does not target" : "";
    return (
      `this op would change the section "${s}"${role ? ` (${role})` : ""} once the epic is read ` +
      `back: a line in the epic reads as a section heading and would move the lines after it. ` +
      `Remove that heading line (a line starting with "#") from the epic, then run the op again.`
    );
  }
  return null;
}

/** What an epic measured before an op. @param {Map<string, string[]>} map */
const snapshot = (map) => ({
  sections: new Map(SECTIONS.map((s) => [s, sectionText(map, s)])),
  body: serialize(map),
});

/**
 * The refusal for an op whose result passes a limit, or null: each new entry against the
 * entry limit, then each section and the whole body against theirs. A section or body that
 * is already over its limit is refused only when the op makes it longer (more non-blank
 * lines or more characters, `longer` in ui/lib/epic-limits.js). The sections and the body are
 * measured as they will be PARSED BACK from the stored text (serialise, reparse), so the
 * check and the stored result cannot disagree.
 * @param {ReturnType<typeof snapshot>} before @param {Map<string, string[]>} map
 * @param {Array<[string, string]>} added
 */
function sizeError(before, map, added) {
  for (const [s, line] of added) {
    const e = entryError(s, line);
    if (e) return e;
  }
  const body = serialize(map);
  const back = parse(body);
  for (const s of SECTIONS) {
    const e = grownError(
      `the section "${s}"`,
      before.sections.get(s) ?? "",
      sectionText(back, s),
      sectionLimit(s),
    );
    if (e) return e;
  }
  return grownError("the whole epic body", before.body, body, EPIC_LIMITS.body);
}

/** The refusal for an op's result, or null: the sizes first, then the shape.
 * @param {ReturnType<typeof snapshot>} before @param {Map<string, string[]>} map
 * @param {Array<[string, string]>} added */
const opError = (before, map, added) => sizeError(before, map, added) ?? shapeError(before, map);

/** Remove the first line containing `match` (case-insensitive). Returns whether one was removed.
 * @param {Map<string, string[]>} map @param {string} s @param {string} match */
function removeMatch(map, s, match) {
  const list = items(map, s);
  const i = list.findIndex((l) => l.toLowerCase().includes(match.toLowerCase()));
  if (i === -1) return false;
  list.splice(i, 1);
  map.set(s, list);
  return true;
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

/** @param {ReturnType<typeof resolveRef>} loc
 * @returns {{ title: string, body: string, epic: boolean }} */
function load(loc) {
  if (loc.kind === "github") {
    const raw = /** @type {unknown} */ (
      JSON.parse(gh(["issue", "view", loc.num, "--json", "title,body,labels"]))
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

/** @param {ReturnType<typeof resolveRef>} loc @param {string} title @param {string} body */
function store(loc, title, body) {
  if (loc.kind === "github") {
    run("gh", ["issue", "edit", loc.num, "--body-file", "-"], {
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

/** op:"chart" — create the epic on the picked store. @param {EpicInput} input @returns {string} */
function opChart(input) {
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
  if (hasOrigin()) {
    try {
      gh(["label", "create", "epic", "--color", "B08D57", "--description", "Xenomoon epic"]);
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
  store({ kind: "local", file: path.join(localDir(), `${slug}.md`) }, `Epic: ${title}`, body);
  return `epic charted (local): design/epics/${slug}.md — ref "${slug}".`;
}

/** op:"list" — open epics on the active store. @returns {string} */
function opList() {
  if (hasOrigin())
    return gh(["issue", "list", "--label", "epic", "--state", "open"]).trim() || "no open epics";
  const files = existsSync(localDir())
    ? readdirSync(localDir()).filter((f) => f.endsWith(".md"))
    : [];
  return files.length
    ? files.map((f) => `- ${f.replace(/\.md$/, "")}`).join("\n")
    : "no open epics";
}

/** Mutating ops on a loaded epic. Each returns an error string, or null when the
 * mutation applied and the epic should be stored + summarized.
 * @type {Record<string, (input: EpicInput, map: Map<string, string[]>, today: string, added: Array<[string, string]>) => string | null>} */
const MUTATIONS = {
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
      "issue labelled `epic` on the project repo when it has an origin remote, else " +
      "design/epics/<slug>.md. `ref` is the issue number (e.g. 42) or the local slug. " +
      "Route each open decision to its owning agent (see the xeno-epic skill); resolve ONE " +
      "decision per session. A GitHub ref must carry the `epic` label. Each new entry, each " +
      "section and the whole body have size limits: an op past one is refused, never cut.",
    {
      op: z
        .enum(["chart", "status", "next", "open", "decide", "fog", "scope_out", "slice", "list"])
        .describe(
          "chart: create an epic · status: full summary · next: first open decision · " +
            "open: add an open decision (optionally graduating a fog line) · decide: resolve " +
            "a decision into the ledger · fog: note a not-yet-specifiable question · " +
            "scope_out: rule work beyond the goal · slice: link a child slice · list: open epics",
        ),
      ref: z.string().optional().describe("issue number or local slug (all ops except chart/list)"),
      title: z.string().optional().describe("chart: epic title; also the local slug fallback"),
      goal: z.string().optional().describe("chart: destination, 1–2 lines — what done looks like"),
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
      /** @param {string} text */
      const ok = (text) => ({
        content: [{ type: /** @type {const} */ ("text"), text: text + workspaceNote() }],
      });
      try {
        const input = cleanInput(rawInput);
        const textErr = inputError(Object.fromEntries(TEXT_FIELDS.map((f) => [f, input[f]])));
        if (textErr) return ok(`${textErr} Nothing was written.`);
        if (input.op === "chart") return ok(opChart(input));
        if (input.op === "list") return ok(opList());
        if (!input.ref) return ok(`op "${input.op}" needs a ref (issue number or local slug).`);
        const loc = resolveRef(input.ref);
        const { title, body, epic } = load(loc);
        if (!epic && loc.kind === "github") return ok(notEpic(loc.num));
        const map = parse(body);
        if (input.op === "status") return ok(summary(title, map));
        if (input.op === "next") {
          const open = items(map, "Open decisions");
          return ok(
            open[0]
              ? `next decision: ${open[0]}`
              : "frontier clear — no open decisions; check fog/status.",
          );
        }
        const mutation = MUTATIONS[input.op];
        if (!mutation) return ok(`unknown op "${input.op}".`);
        const before = snapshot(map);
        /** @type {Array<[string, string]>} */
        const added = [];
        const err =
          mutation(input, map, new Date().toISOString().slice(0, 10), added) ??
          opError(before, map, added);
        if (err) return ok(`${err} Nothing was written.`);
        store(loc, title, serialize(map));
        return ok(summary(title, map));
      } catch (e) {
        return ok(`epic tool error: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );
}
