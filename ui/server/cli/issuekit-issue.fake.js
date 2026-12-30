// The fake gh and runner of the issuekit new / patch / close tests (issuekit-issue.test.js,
// issuekit-issue.labels.test.js). No call reaches gh or the network; the cwd is a temp folder.
import { testTempDir } from "../../lib/test-temp-dir.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */
/** @typedef {{ args: string[], input?: string, allowFail?: boolean }} Call */

/** A failed gh result, as the real runner gives it (issuekit-lib.js `run`): it throws unless the
 * caller passed `allowFail`. @param {string} err @param {{ allowFail?: boolean }} [opts]
 * @returns {RunResult} */
function failed(err, opts) {
  if (!opts?.allowFail) throw new Error(err);
  return { status: 1, out: "", err };
}

/** A fake gh: `search` answers `dups`, `label list` the repo's `labels` (default: the intake's
 * three; `readFails`: the read fails though they exist), `label create` adds one (`raced`: another
 * run made it first, so the create answers "already exists"), everything else succeeds. `strict`:
 * an issue create or edit naming a label the repo lacks fails as GitHub's does, by name.
 * @param {unknown[]} [dups]
 * @param {{ labels?: string[], strict?: boolean, readFails?: boolean, raced?: boolean }} [repo] */
export function fakeGh(
  dups = [],
  { labels = ["bug", "feedback", "design"], strict = false, readFails = false, raced = false } = {},
) {
  /** @type {Call[]} */
  const calls = [];
  const have = new Set(labels);
  /** @param {string[]} args @param {{ input?: string, allowFail?: boolean }} [opts] @returns {RunResult} */
  const gh = (args, opts) => {
    calls.push({ args, input: opts?.input, allowFail: opts?.allowFail });
    if (args[0] === "search") return { status: 0, out: JSON.stringify(dups), err: "" };
    if (args[0] === "label" && args[1] === "list")
      return readFails
        ? failed("HTTP 403", opts)
        : { status: 0, out: JSON.stringify([...have].map((name) => ({ name }))), err: "" };
    if (args[0] === "label" && args[1] === "create") {
      have.add(args[2] ?? "");
      return raced
        ? failed(`label with name "${args[2]}" already exists; use \`--force\` to update its color and description`, opts) // prettier-ignore
        : { status: 0, out: "", err: "" };
    }
    const missing = args.find((a, i) => /^--(add-)?label$/.test(args[i - 1] ?? "") && !have.has(a));
    if (strict && args[0] === "issue" && missing !== undefined)
      throw new Error(`could not add label: '${missing}' not found`); // what gh says (#332)
    if (args[1] === "create")
      return { status: 0, out: "https://github.com/octo/app/issues/9", err: "" };
    return { status: 0, out: "", err: "" };
  };
  return { gh, calls };
}

/** @param {Call[]} calls */
export const writes = (calls) => calls.filter((c) => c.args[0] === "issue");

export const cwd = testTempDir("issuekit-issue-");
process.env.XENOMOON_REGISTRY = `${cwd}/no-registry.json`; // `close` reads the install registry
export const fields = {
  whatHappened: "the stats page is blank",
  steps: ["finish a session", "open Stats"],
};

export const NEW = { title: "Stats page blank", "from-file": "-", repo: "octo/app" };

/** Runs `fn` with the fake; the printed lines, the warnings, the exit code, or the refusal.
 * @param {(deps: import("./issuekit-issue.js").IssueDeps) => void} fn
 * @param {ReturnType<typeof fakeGh>} fake @param {string} [input]
 * @param {Record<string, string | undefined>} [env] the shell's variables: none, outside a project session */
export function run(fn, fake, input = JSON.stringify(fields), env = {}) {
  /** @type {string[]} */
  const lines = [];
  /** @type {string[]} */
  const warned = [];
  /** @type {number | null} */
  let code = null;
  try {
    fn({
      gh: fake.gh,
      cwd,
      log: (l) => lines.push(l),
      warn: (l) => warned.push(l),
      readInput: () => input,
      env,
      exit: (c) => {
        code = c;
      },
    });
  } catch (e) {
    return { lines, warned, code, error: /** @type {Error} */ (e).message };
  }
  return { lines, warned, code, error: null };
}
