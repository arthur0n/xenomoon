// issuekit commit — the split of one staged change into up to three commits (#138): code, then
// tests, then docs/chore. Pure functions: the sorting of the staged paths and the subject of each
// commit. The git side lives in issuekit-commit.js. The split is a guideline, not a check: nothing
// here compares the content of the commits. The issue is named in the project's form (#140):
// `(#N)`, or `(issue N)` when its issues live in another repo (github-context.js `renderIssueRef`).
import { citesIssue, renderIssueRef } from "../../lib/github-context.js";

/** @typedef {import("../../lib/github-context.js").IssueRefForm} IssueRefForm */

/** A staged path's kind, in commit order. @typedef {"code" | "tests" | "docs"} Kind */
/** One commit of the split; `all`: the whole change, not split. @typedef {{ kind: Kind | "all", paths: string[], message: string }} Step */

/** The commit order. @type {readonly Kind[]} */
export const KINDS = ["code", "tests", "docs"];

/** Extensions of source files: a staged path with one of these (and not a test or a doc) is code. */
export const SOURCE_EXTENSIONS = new Set([
  "js",
  "mjs",
  "cjs",
  "jsx",
  "ts",
  "tsx",
  "mts",
  "cts",
  "sh",
  "bash",
  "py",
  "go",
  "rs",
  "swift",
  "kt",
  "kts",
  "java",
  "rb",
  "php",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "m",
  "mm",
  "css",
  "scss",
  "html",
  "vue",
  "svelte",
  "sql",
  "lua",
  "dart",
]);

/**
 * The kind of one staged path. Tests: a `*.test.*` file or anything under a `tests/` or
 * `__tests__/` folder (checked first). Docs/chore: a `.md` file, anything under a `docs/` folder,
 * and every file that is neither code nor tests. Code: a source file by its extension.
 * @param {string} file a repo-relative path with `/` separators @returns {Kind}
 */
export function kindOf(file) {
  const parts = file.split("/");
  const base = parts[parts.length - 1] ?? "";
  const dirs = parts.slice(0, -1);
  if (/\.test\./.test(base) || dirs.some((d) => d === "tests" || d === "__tests__")) return "tests";
  if (/\.md$/i.test(base) || dirs.includes("docs")) return "docs";
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
  return SOURCE_EXTENSIONS.has(ext) ? "code" : "docs";
}

/** The agent's subject without its `<type>:` prefix and without its trailing reference (`(#N)`,
 * or `(issue N)` in the `words` form).
 * @param {string} subject @param {string} num @param {IssueRefForm} [form] @returns {string} */
export function summaryOf(subject, num, form = "hash") {
  const ref = renderIssueRef(num, form).replace(/[()|.]/g, "\\$&");
  const bare = subject.replace(new RegExp(`\\s*${ref}\\s*$`), "").trim();
  return bare.replace(/^[\w-]+(?:\([^)]*\))?!?:\s*/, "").trim() || bare;
}

/**
 * The commits of a staged change, in order, an empty kind left out. One kind: one commit with the
 * agent's message verbatim. More: the code commit keeps the message; the tests commit is
 * `test: <summary> <ref>`; the docs/chore one is `docs: …` when it holds a `.md` or `docs/` file,
 * else `chore: …`; `<ref>` is the issue in the project's `form`, as the code commit's subject has it.
 * @param {string[]} files the staged paths @param {string} message the full message (its subject has the reference)
 * @param {string} num @param {IssueRefForm} [form] @returns {Step[]}
 */
export function commitPlan(files, message, num, form = "hash") {
  /** @type {Record<Kind, string[]>} */
  const by = { code: [], tests: [], docs: [] };
  for (const f of files) by[kindOf(f)].push(f);
  const kinds = KINDS.filter((k) => by[k].length);
  const summary = summaryOf(message.split("\n")[0] ?? "", num, form);
  const docsType = by.docs.some(
    (f) => /\.md$/i.test(f) || f.split("/").slice(0, -1).includes("docs"),
  )
    ? "docs"
    : "chore";
  /** @param {Kind} k */
  const messageOf = (k) => {
    if (kinds.length === 1 || k === "code") return message;
    const own = `${k === "tests" ? "test" : docsType}: ${summary}`;
    return citesIssue(own, num, form) ? own : `${own} ${renderIssueRef(num, form)}`;
  };
  return kinds.map((kind) => ({ kind, paths: by[kind], message: messageOf(kind) }));
}
