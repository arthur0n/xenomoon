// Test support for the epic tool tests, not a test file itself: the one gh/git stand-in for the
// tool's runner seam (`makeEpicTool({ exec })`), with the call log and the helpers that read it.
// It runs no process and touches no network. State: `calls`, `issues` (by number), `origin`.

/** @typedef {{ cmd: string, args: string[], input?: string }} Call */

/** A fresh stand-in. `calls` is reset by assigning `fake.calls = []`. A `gh issue edit` keeps
 * its body (stdin) on the issue, so a later `issue view` reads the saved epic.
 * @returns {{ calls: Call[], issues: Record<string, Record<string, unknown>>, origin: boolean,
 *   exec: (cmd: string, args: string[], opts?: { input?: string }) => string }} */
export function makeFakeRunner() {
  const fake = {
    /** @type {Call[]} */ calls: [],
    /** @type {Record<string, Record<string, unknown>>} */ issues: {},
    /** Whether the fake project has an origin remote (false → no remote, no git repo). */
    origin: true,
    /** @param {string} cmd @param {string[]} args @param {{ input?: string }} [opts] */
    exec(cmd, args, opts = {}) {
      fake.calls.push({ cmd, args, input: opts.input });
      if (cmd === "gh") keepEditBody(fake.issues, args, opts.input);
      if (cmd === "git") {
        if (args.includes("rev-parse"))
          throw Object.assign(new Error("git failed"), {
            status: 128,
            stderr: "fatal: not a git repository",
          });
        if (!fake.origin) throw new Error("no origin");
        return "git@example.test:acme-co/acme-api.git";
      }
      if (args[0] === "issue" && args[1] === "view") {
        const it = fake.issues[args[2] ?? ""];
        if (!it) throw new Error(`no issue ${args[2]}`);
        return JSON.stringify(it);
      }
      if (args[0] === "issue" && args[1] === "create") return "https://example.test/o/r/issues/9\n";
      return "";
    },
  };
  return fake;
}

/** A `gh issue edit <n>` saves its stdin as the issue's body.
 * @param {Record<string, Record<string, unknown>>} issues @param {string[]} args
 * @param {string | undefined} input */
function keepEditBody(issues, args, input) {
  const it = args[0] === "issue" && args[1] === "edit" ? issues[args[2] ?? ""] : undefined;
  if (it && typeof input === "string") it.body = input;
}

/** The gh calls only. @param {Call[]} calls */
export const ghCalls = (calls) => calls.filter((c) => c.cmd === "gh");

/** The write calls: an issue edit, create or comment, or a label create. @param {Call[]} calls */
export const writesOf = (calls) =>
  ghCalls(calls).filter(
    (c) =>
      (c.args[0] === "issue" && ["edit", "create", "comment"].includes(c.args[1] ?? "")) ||
      (c.args[0] === "label" && c.args[1] === "create"),
  );

/** The tool's text reply to one input.
 * @param {ReturnType<typeof import("./epic-tool.js").makeEpicTool>} t @param {object} input
 * @returns {Promise<string>} */
export async function callTool(t, input) {
  const r = await t.handler(/** @type {any} */ (input), {});
  return r.content.map((c) => ("text" in c ? c.text : "")).join("");
}
