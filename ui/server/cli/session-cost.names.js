// session-cost.names.js — what a tool call, a shell command and a refused result are counted as. Fixed
// names only: a command, a path or a project's own agent or server name is never a row of a table.

/** @typedef {import("./session-cost.log.js").ToolCall} ToolCall */
/** @typedef {import("./session-cost.log.js").ToolResult} ToolResult */

/** One step of a command line: up to a `;`, `|`, `&` or line end that is not in quotes. */
const STEP = /(?:"(?:[^"\\]|\\.)*"|'[^']*'|\\.|\d?>&\d?|&>|[^"'\\;|&\n])+/g;
/** What can stand before the program: a bracket, a shell word, settings, programs that run another. */
const BEFORE =
  /^[\s({]*(?:(?:\w+=(?:"[^"]*"|'[^']*'|\S*)|rtk(?: (?:proxy|test|err))?|env(?: -u \w+| -\w)*|time|command|nohup|exec|timeout \S+|do|then|else|if|while|!)\s+)*/;
const REDIRECT = /\s*(?:\d|&)?>>?\s*(?:&\d|\S+)/g;
/** A heredoc's text, from the line after its `<<WORD` to the line that is WORD. */
const HEREDOC = /(<<-?\s*(['"]?)(\w+)\2[^\n]*)\n(?:[\s\S]*?\n)??\s*\3(?=\s|$)/g;
const COMMENT = /^\s*#.*$/gm;
/** A package manager with its options. */
const PACKAGES =
  "(?:npm|pnpm|yarn)(?: (?:-C|--dir|--prefix|-w|--filter) \\S+| --?[\\w-]+(?:=\\S+)?)*";
const TOOLS = "(?:\\S*/)?(?:vitest|jest|tsc|eslint|playwright test)";
/** The programs that are a gate or a test run, as the first word of a step. */
const GATES = [
  new RegExp(`^${PACKAGES}(?: run)?(?: --?[\\w-]+)* (?:validate|gate|check|test)\\b`),
  new RegExp(`^(?:(?:npx|bunx)(?: --?[\\w-]+)* |${PACKAGES}(?: exec| dlx)?(?: --)? )?${TOOLS}(?=\\s|$)`),
  /^node (?:.* )?--test(?=[\s=]|$)/,
  /^node \S*\/(?:vitest|jest|tsc|eslint)(?:\.m?js)?(?=\s|$)/,
]; // prettier-ignore
const NO_RUN = / --?(?:version|help)\b/;

/** The steps of a shell command, without comments and heredoc text: what stands before the program, and
 * the rest. @param {string} command @returns {{ before: string, run: string }[]} */
const stepsOf = (command) =>
  (command.replace(HEREDOC, "$1").replace(COMMENT, "").match(STEP) ?? []).map((step) => {
    const before = BEFORE.exec(step)?.[0] ?? "";
    const run = step.slice(before.length).replace(REDIRECT, "").replace(/[\s)}]+$/, "");
    return { before, run: run.replace(/\s+/g, " ") };
  }); // prettier-ignore

/** @param {string} run */
const isGate = (run) => GATES.some((re) => re.test(run)) && !NO_RUN.test(run);

/** @type {[(command: string) => boolean, string][]} */
const SHELL = [
  [has(/issuekit(?:\.js)?"? +(?:show|ui)\b|\bgh issue view\b/), "Bash: issue read"],
  [has(/issuekit/), "Bash: issuekit, other"],
  [has(/\bgh /), "Bash: gh"],
  [(command) => gateKey(command) !== null, "Bash: gate or test"],
  [has(/\bgit\b/), "Bash: git"],
  [has(/\b(?:cat|sed|head|tail)\b/), "Bash: cat, sed, head, tail"],
  [has(/\b(?:rg|grep|find|ls)\b/), "Bash: search"],
];
/** @param {RegExp} re @returns {(command: string) => boolean} */
function has(re) {
  return (command) => re.test(command);
}

/** The tool, or the command family of a shell call. @param {ToolCall | undefined} t @returns {string} */
export function familyOf(t) {
  if (!t) return "call in an earlier log";
  if (t.name === "Bash") {
    const command = t.input.command ?? "";
    return SHELL.find(([fits]) => fits(command))?.[1] ?? "Bash: other";
  }
  if (t.name.startsWith("mcp__ui__")) return `ui: ${t.name.slice("mcp__ui__".length)}`;
  if (t.name.startsWith("mcp__claude-in-chrome__")) return "browser";
  return t.name.startsWith("mcp__") ? "other MCP tool" : t.name;
}

/** An agent type as a row name: a project's own agent (`p-…`) has no name here. @param {string} type */
export const agentName = (type) => (/^(?:[\w-]+:)?p-/.test(type) ? "project's own agent" : type);

/** The gates and tests a shell command runs, as one key; null when it runs none. The folder it goes to,
 * the settings before the program and its arguments count: one test file is another run than all. A run
 * inside a shell function or a script file is not seen.
 * @param {string} command @returns {string | null} */
export function gateKey(command) {
  const steps = stepsOf(command);
  const gates = steps.filter((s) => isGate(s.run));
  if (!gates.length) return null;
  const dir = steps.find((s) => /^cd\s/.test(s.run))?.run ?? "";
  const runs = gates.map((s) => `${(s.before.match(/\w+=\S*/g) ?? []).join(" ")} ${s.run}`.trim());
  return [dir, ...runs].join("|");
}

const SHELL_WRITE =
  /\bgit (?:-C \S+ |-c \S+ )*(?:commit|merge|checkout|rebase|pull|apply|switch|reset|worktree|restore|stash|cherry-pick|revert|am)\b|sed -i|<<|\btee |\bperl -|\bpython|\binstall\b|\b(?:npm|pnpm|yarn) (?:-\S+ )*(?:ci|i|add|remove|update)\b|\b(?:mv|cp|rm|touch|patch|rsync)\s|--(?:write|fix)\b|\bnode (?:-e|--eval)\b|(?:^|[^2&=-])>\s*[\w./"$~]/;
/** Can this call have changed a file? A shell command that may write counts as a change.
 * @param {ToolCall} t @returns {boolean} */
export function changesFiles(t) {
  if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(t.name)) return true;
  if (t.name !== "Bash") return false;
  return SHELL_WRITE.test(
    (t.input.command ?? "").replace(
      /2>&1|(?:>|\btee(?: -a)?)\s*(?:\/dev\/null|"?(?:\/private)?\/tmp\S*)/g,
      "",
    ),
  );
}

/** Does this call read a file whole or in part? Null when it reads none. In a shell command a file read
 * is a step that starts with cat, sed -n, head or tail; a `cat` cut by head, tail or sed is a part.
 * @param {ToolCall} t @returns {"whole" | "part" | null} */
export function readKind(t) {
  if (t.name === "Read") return t.input.ranged ? "part" : "whole";
  if (t.name !== "Bash") return null;
  const steps = (t.input.command ?? "").split("<<")[0]?.split(/&&|\|\||;|\n/) ?? [];
  /** @type {"whole" | "part" | null} */
  let kind = null;
  for (const step of steps) {
    const tool = /^\s*(?:rtk (?:proxy )?)?(cat|sed -n|head|tail)\s+[^>]/.exec(step)?.[1];
    if (!tool) continue;
    if (tool === "cat" && !/\|\s*(?:rtk (?:proxy )?)?(?:head|tail|sed)\b/.test(step))
      return "whole";
    kind = "part";
  }
  return kind;
}

/** @type {[RegExp, string][]} */
const FAILURES = [
  [/^Exit code[\s\S]*issuekit: /, "issuekit refused a field"],
  [/^Exit code/, "command failed"],
  [/tool_use_error|No such tool|not been read|does not exist|InputValidation/, "wrong tool use"],
  [/hook error|refused|never implements|blocked|denied/i, "refused by a hook or a gate"],
  [/doesn't want to proceed|rejected|interrupted/i, "stopped by the owner"],
];
/** Why a tool call gave no result; null when it gave one. @param {ToolResult} r @returns {string | null} */
export function failureOf(r) {
  if (!r.error && !/^\w+ refused\b/.test(r.head)) return null;
  return FAILURES.find(([re]) => re.test(r.head))?.[1] ?? "other";
}
