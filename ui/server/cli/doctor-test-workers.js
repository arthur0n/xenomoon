// The test-workers row of `npm run doctor` (#336, "Test runs share one machine"): lists the test
// configs and test scripts of a project that set no worker cap, in every package of every repo of
// a workspace. It only warns, never blocks, and prints nothing when all are capped.
// A text read, not a run: it can miss a cap from an imported config or an environment variable,
// and a capped part can hide an uncapped one. The warning says so.
import { readFileSync } from "node:fs";
import path from "node:path";
import { loadWorkspace, cwdGitEnv } from "../../lib/workspace.js";
import { runGit } from "../../lib/git-identity.facts.js";
import { TEST_WORKERS, CAP_FROM_CORES } from "../../lib/test-workers.js";
import { parseJSON } from "../../lib/json.js";
import { maskSource } from "./check-plugin-paths.js";

/** A Vitest or Jest config file. */
const RUNNER_CONFIG = /(?:^|\/)(?:vitest|jest)\.(?:config|workspace)\.[cm]?[jt]s$/;
/** A Vite config: a test config only when it holds a `test:` block. */
const VITE_CONFIG = /(?:^|\/)vite\.config\.[cm]?[jt]s$/;
/** A node --test (or tsx --test) call. */
const NODE_TEST = /\b(?:node|tsx)\b[^&|;]*\s--test\b/;
/** A vitest or jest call. */
const RUNNER_CALL = /\b(?:vitest|jest)\b/;

/** The tracked files of the repo at `dir` (git ls-files), or [] when it is no git repo.
 * @param {string} dir @returns {string[]} */
function gitFiles(dir) {
  const r = runGit("git", ["ls-files", "-z"], { cwd: dir, env: cwdGitEnv() });
  return r.status === 0 ? r.stdout.split("\0").filter(Boolean) : [];
}

/** Whether a whole worker-count token is a cap: a whole number from 1 to TEST_WORKERS, so
 * "25", "25%" and "50%" are not. @param {string} token */
const isCap = (token) => /^\d+$/.test(token) && Number(token) >= 1 && Number(token) <= TEST_WORKERS;

/** Whether a config's source caps its workers: `maxWorkers`, or Vitest's pool options
 * `poolOptions.forks.maxForks` / `poolOptions.threads.maxThreads`, set to a whole number ≤ 4, or one
 * worker (`fileParallelism: false`). Comments and strings are blanked first, so a cap only in a
 * comment and `"50%"` count as no cap. @param {string} src @returns {boolean} */
export function configHasCap(src) {
  const { masked } = maskSource(src);
  if (/\bfileParallelism\s*:\s*false\b/.test(masked)) return true;
  return [...masked.matchAll(/\b(?:maxWorkers|maxForks|maxThreads)\s*:\s*([^\s,}\]]+)/g)].some(
    (m) => isCap(m[1] ?? ""),
  );
}

/** Whether a script line caps the workers itself. A node --test call is capped by a
 * `--test-concurrency` value ≤ 4, or by a helper that prints the flag (`$(node …test-concurrency…)`).
 * @param {string} line @returns {boolean} */
function scriptHasCap(line) {
  if (NODE_TEST.test(line)) {
    const flag = /--test-concurrency(?:=|\s+)(\S+)/.exec(line);
    if (flag) return isCap(flag[1] ?? "");
    return /\$\([^)]*test-concurrency[^)]*\)/.test(line);
  }
  if (/--runInBand\b|(?:^|\s)-i(?:\s|$)/.test(line)) return true;
  const m = /--max-?[wW]orkers(?:=|\s+)(\S+)/.exec(line);
  return Boolean(m && isCap(m[1] ?? ""));
}

/** @param {string} file @returns {string} */
function read(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** The test configs among `files` (Vitest or Jest configs, a Vite config with a `test:` block),
 * each with whether it caps its workers. @param {string} repoDir @param {string[]} files
 * @returns {{ file: string, capped: boolean }[]} */
function testConfigs(repoDir, files) {
  return files.flatMap((f) => {
    const isRunner = RUNNER_CONFIG.test(f);
    if (!isRunner && !VITE_CONFIG.test(f)) return [];
    const src = read(path.join(repoDir, f));
    if (!isRunner && !/\btest\s*:/.test(maskSource(src).masked)) return [];
    return [{ file: f, capped: configHasCap(src) }];
  });
}

/** A package.json, or null when it cannot be parsed.
 * @param {string} file @returns {{ scripts?: Record<string, unknown>, jest?: unknown } | null} */
function readPackage(file) {
  try {
    return /** @type {{ scripts?: Record<string, unknown>, jest?: unknown }} */ (
      parseJSON(read(file) || "{}")
    );
  } catch {
    return null;
  }
}

/** What has no cap in one package of a repo. @param {string} repoDir @param {string} pkgDir the
 * package's folder, relative to the repo ("" = its top) @param {string[]} files the repo's tracked
 * files @param {string} label how the repo is named in the output ("" = the project itself)
 * @returns {string[]} */
function packageFindings(repoDir, pkgDir, files, label) {
  const at = (/** @type {string} */ f) => (label ? `${label}/${f}` : f);
  const configs = testConfigs(
    repoDir,
    files.filter((f) => path.posix.dirname(f) === (pkgDir || ".")),
  );
  const out = configs.filter((c) => !c.capped).map((c) => at(c.file));
  const pkgFile = pkgDir ? `${pkgDir}/package.json` : "package.json";
  const pkg = readPackage(path.join(repoDir, pkgFile));
  if (!pkg) return out;
  const jest = jestCapped(pkg.jest);
  if (jest === false) out.push(at(`${pkgFile} (jest)`));
  const hasConfig = configs.length > 0 || jest !== null;
  for (const name of uncappedScripts(pkg.scripts ?? {}, hasConfig))
    out.push(at(`${pkgFile} script "${name}"`));
  return out;
}

/** Whether a package.json `jest` key caps its workers; null when there is no such key.
 * @param {unknown} jest @returns {boolean | null} */
function jestCapped(jest) {
  if (!jest || typeof jest !== "object") return null;
  const workers = "maxWorkers" in jest ? jest.maxWorkers : null;
  return typeof workers === "number" && isCap(String(workers));
}

/** The names of the test scripts with no cap: a node --test call, or a vitest or jest call in a
 * package with no test config of its own. @param {Record<string, unknown>} scripts
 * @param {boolean} hasConfig @returns {string[]} */
function uncappedScripts(scripts, hasConfig) {
  return Object.entries(scripts)
    .filter(([, value]) => {
      if (typeof value !== "string") return false;
      const runs = NODE_TEST.test(value) || (RUNNER_CALL.test(value) && !hasConfig);
      return runs && !scriptHasCap(value);
    })
    .map(([name]) => name);
}

/** Every test config and test script with no worker cap in the project at `projectDir`: each repo
 * of its workspace (`.xenomoon/workspace.json`), else the folder itself; each package.json of a
 * repo is one package. A broken workspace list reads the folder itself; a folder that is no git
 * repo gives nothing. `listFiles` is git ls-files by default (tests give their own).
 * @param {string} projectDir @param {{ listFiles?: (dir: string) => string[] }} [opts]
 * @returns {string[]} */
export function uncappedTestConfigs(projectDir, { listFiles = gitFiles } = {}) {
  /** @type {{ dir: string, label: string }[]} */
  let repos = [{ dir: projectDir, label: "" }];
  try {
    const ws = loadWorkspace(projectDir);
    if (ws) repos = ws.repos.map((r) => ({ dir: r.dir, label: r.path }));
  } catch {
    /* a broken workspace list: read the folder itself */
  }
  return repos.flatMap(({ dir, label }) => {
    const files = listFiles(dir);
    const pkgDirs = files
      .filter((f) => path.posix.basename(f) === "package.json")
      .map((f) => (path.posix.dirname(f) === "." ? "" : path.posix.dirname(f)));
    return pkgDirs.flatMap((p) => packageFindings(dir, p, files, label));
  });
}

/** The doctor row: a warning naming what has no cap, or none when nothing is uncapped.
 * @param {string[]} uncapped @returns {{ ok: boolean, hard: boolean, label: string }[]} */
export function testWorkersRows(uncapped) {
  if (!uncapped.length) return [];
  return [
    {
      ok: false,
      hard: false,
      label:
        `test workers: no cap of ${TEST_WORKERS} from ${CAP_FROM_CORES} cores up in ${uncapped.join(", ")} ` +
        "(the test-runs skill holds the rule). A text read: it can miss a cap from an imported " +
        "config or an environment variable, and a capped part can hide an uncapped one.",
    },
  ];
}
