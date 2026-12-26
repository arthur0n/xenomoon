// A test run never writes to the real GitHub. On 2026-12-26 a test run reopened two real issues of
// this repo through the default runner (`gh issue reopen`): a store test with no injected readers
// counts on its temp project folder having no GitHub repo, but a temp folder inside a checkout of
// this repo finds the checkout's repo (git climbs to it), and placing a closed issue reopens it
// (tasks-store.reopen.js). Nothing stopped a test that gave no fake. The process runners (issuekit-lib `run`, the Publish parts' `defaultRun`) ask this
// guard before they start `gh`: under node's test runner a gh WRITE (ui/lib/remote-write.js
// isRemoteWrite) is refused unless the `gh` it would start is a fake one, made by the test in the
// temp dir or kept in this repo. Reads are not refused.
import { accessSync, constants, realpathSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { isRemoteWrite } from "../../lib/remote-write.js";

/** This repo's root: a fake `gh` kept in it is no real one. */
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Whether THIS process runs under node's test runner (it sets NODE_TEST_CONTEXT in each test
 * file's process), or was started with `--test`. Never judged from the child's env: a test that
 * hands `run` a replacement env without the marker is still a test. */
const underTest = () =>
  !!process.env.NODE_TEST_CONTEXT || process.execArgv.some((a) => a === "--test" || a.startsWith("--test=")); // prettier-ignore

/** @param {string} file @returns {string} */
const real = (file) => {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
};

/** The file `cmd` starts with the PATH of `env`, or undefined when none is found.
 * @param {string} cmd @param {Record<string, string | undefined>} env */
export function resolveCmd(cmd, env) {
  const dirs = cmd.includes("/") ? [""] : (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const file = dir ? path.join(dir, cmd) : cmd;
    try {
      accessSync(file, constants.X_OK);
      return real(file);
    } catch {
      // not here: the next folder of PATH
    }
  }
  return undefined;
}

/** @param {string} file @param {string} dir */
const inside = (file, dir) => file === dir || file.startsWith(dir + path.sep);

/** The refusal of `cmd args` in a test run, or null: a gh write while this process is under the
 * test runner, whose `gh` (found on the PATH of `env`, the child's env: used only to find which `gh`
 * it would start) is the real one, neither in the temp dir nor in this repo.
 * @param {string} cmd @param {string[]} args @param {Record<string, string | undefined>} [env]
 * @returns {string | null} */
export function ghTestRefusal(cmd, args, env = process.env) {
  if (path.basename(cmd) !== "gh" || !underTest() || !isRemoteWrite("gh", args)) return null;
  const file = resolveCmd(cmd, env);
  if (!file || inside(file, real(tmpdir())) || inside(file, REPO)) return null;
  return (
    `a test reached the real gh to write to GitHub (\`gh ${args.slice(0, 3).join(" ")}\`, ${file}) and was stopped: ` +
    "inject the fake the code offers (a `gh` / `run` dependency, e.g. publishDeps.gh) — a test never writes to the real GitHub"
  );
}

/** Throw ghTestRefusal's refusal. @param {string} cmd @param {string[]} args
 * @param {Record<string, string | undefined>} [env] */
export function assertNoRealGhWriteInTest(cmd, args, env) {
  const refusal = ghTestRefusal(cmd, args, env);
  if (refusal) throw new Error(refusal);
}
