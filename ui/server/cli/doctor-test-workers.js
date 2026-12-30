// The test-workers row of `npm run doctor` (#336, #343, "Test runs share one machine"). Per test
// command of every package of every repo of a project, the limit it really runs with: the
// variable in front, else its option, else its config file (doctor-test-workers.config.js reads
// the file). Every default config file is read too, used or not. Over 4 or no limit warns; it never
// blocks. What a text read cannot settle is "could not check", with the reason.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { loadWorkspace, cwdGitEnv } from "../../lib/workspace.js";
import { runGit } from "../../lib/git-identity.facts.js";
import { TEST_WORKERS, CAP_FROM_CORES } from "../../lib/test-workers.js";
import { parseJSON } from "../../lib/json.js";
import { maskSource } from "./check-plugin-paths.js";
import { jestConfigLimit, vitestConfigLimit } from "./doctor-test-workers.config.js";
import { unchecked } from "./doctor-row.js";

/** @typedef {import("./doctor-test-workers.config.js").Limit} Limit */
/** @typedef {{ uncapped: string[], unknown: string[] }} Findings */
/** @typedef {{ listFiles?: (dir: string) => string[] | null }} FindDeps */

/** A Vitest or Jest config file by its default name. */
const VITEST_CONFIG = /(?:^|\/)vitest\.(?:config|workspace)\.[cm]?[jt]s$/;
const JEST_CONFIG = /(?:^|\/)jest\.config\.(?:[cm]?[jt]s|json)$/;
/** A Vite config: Vitest reads it when there is no vitest config. */
const VITE_CONFIG = /(?:^|\/)vite\.config\.[cm]?[jt]s$/;
/** A node --test (or tsx --test) call. */
const NODE_TEST = /\b(?:node|tsx)\b[^&|;]*\s--test\b/;
// A runner by name (`vitest`, `npx jest`, `node_modules/.bin/jest`), or its bin file started by
// node: `bin` of the published package.json, jest 30 and jest-cli 30 `./bin/jest.js`, vitest
// `./vitest.mjs`.
const VITEST_CALL = /(?:^|[\s/])vitest(?:\s|$)|node_modules\/vitest\/vitest\.mjs(?:\s|$)/;
const JEST_CALL = /(?:^|[\s/])jest(?:\s|$)|node_modules\/jest(?:-cli)?\/bin\/jest\.js(?:\s|$)/;

/** The tracked files of the repo at `dir` (git ls-files), or null when they cannot be read.
 * @param {string} dir @returns {string[] | null} */
function gitFiles(dir) {
  const r = runGit("git", ["ls-files", "-z"], { cwd: dir, env: cwdGitEnv() });
  return r.status === 0 ? r.stdout.split("\0").filter(Boolean) : null;
}

/** @param {string} file @returns {string | null} */
function read(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/** A worker count given as text: a whole number, NaN for anything else ("50%").
 * @param {string} text @returns {Limit} */
function countOf(text) {
  if (/^["']?\$/.test(text)) return { kind: "unknown", why: `the limit is a variable (${text})` };
  const bare = text.replace(/^["']|["']$/g, "");
  return { kind: "value", n: /^\d+$/.test(bare) ? Number(bare) : NaN, text: bare };
}

/** The value of `--name=value` / `--name value` in a command, or null. @param {string} cmd
 * @param {string} names a regex alternation @returns {string | null} */
function optionValue(cmd, names) {
  let last = null;
  for (const m of cmd.matchAll(new RegExp(String.raw`(?:^|\s)(?:${names})(?:=|\s+)(\S+)`, "g")))
    last = m[1] ?? null;
  return last;
}

/** The Vitest major version a package runs: its installed copy, else the range in its manifest
 * or the repo's. Null when none can be read. @param {string} repoDir @param {string} pkgDir */
function vitestMajor(repoDir, pkgDir) {
  const dirs = [path.join(repoDir, pkgDir), repoDir];
  for (const dir of dirs) {
    const v = installedMajor(dir);
    if (v !== null) return v;
  }
  for (const dir of dirs) {
    const v = rangeMajor(dir);
    if (v !== null) return v;
  }
  return null;
}

/** The major version of the Vitest installed in `dir`, or null. @param {string} dir */
function installedMajor(dir) {
  const text = read(path.join(dir, "node_modules", "vitest", "package.json"));
  const v = text ? /** @type {{ version?: string } | null} */ (safeJSON(text))?.version : null;
  const m = v ? /^\d+/.exec(v) : null;
  return m ? Number(m[0]) : null;
}

/** The major version in the vitest range of `dir`'s package.json, or null. @param {string} dir */
function rangeMajor(dir) {
  const pkg = /** @type {Record<string, Record<string, string> | undefined> | null} */ (safeJSON(read(path.join(dir, "package.json")) ?? "")); // prettier-ignore
  const range = pkg?.devDependencies?.vitest ?? pkg?.dependencies?.vitest;
  const m = range ? /\d+/.exec(range) : null;
  return m ? Number(m[0]) : null;
}

/** @param {string} text @returns {unknown} */
function safeJSON(text) {
  try {
    return parseJSON(text);
  } catch {
    return null;
  }
}

/** @typedef {{ repoDir: string, pkgDir: string, files: string[], major: number | null,
 *   pkg: Record<string, unknown> }} PkgCtx */

/** The limit of a config file of the package (relative to the repo), or why it cannot be read.
 * @param {PkgCtx} ctx @param {string} rel @param {"vitest" | "jest"} runner @returns {Limit & { pool?: string }} */
function fileLimit(ctx, rel, runner) {
  const src = read(path.join(ctx.repoDir, rel));
  if (src === null) return { kind: "unknown", why: `the config file ${rel} is missing` };
  if (/vitest\.workspace\./.test(rel)) return { kind: "unknown", why: "several projects inside" };
  return runner === "vitest" ? vitestConfigLimit(src, ctx.major) : jestConfigLimit(src);
}

/** The default config files of the package, in the runner's order. @param {PkgCtx} ctx */
function defaults(ctx) {
  const here = ctx.files.filter((f) => path.posix.dirname(f) === (ctx.pkgDir || "."));
  const vite = here.filter((f) => VITE_CONFIG.test(f) && /\btest\s*:/.test(maskSource(read(path.join(ctx.repoDir, f)) ?? "").masked)); // prettier-ignore
  return {
    vitest: [...here.filter((f) => VITEST_CONFIG.test(f)), ...vite],
    jest: here.filter((f) => JEST_CONFIG.test(f)),
  };
}

/** The config a runner call uses: its --config, else the first default (null = none).
 * @param {PkgCtx} ctx @param {string} cmd @param {"vitest" | "jest"} runner */
function configOf(ctx, cmd, runner) {
  const named = optionValue(cmd, "--config|-c");
  if (named) return path.posix.normalize(path.posix.join(ctx.pkgDir || ".", named));
  return defaults(ctx)[runner][0] ?? null;
}

/** The Vitest variable that sets the limit for this version and pool, or null when none is set.
 * @param {Record<string, string>} env @param {number | null} major @param {string} pool @returns {Limit | null} */
function vitestEnv(env, major, pool) {
  const names = Object.keys(env).filter((k) => /^VITEST_MAX_(?:WORKERS|FORKS|THREADS)$/.test(k));
  if (!names.length) return null;
  if (major === null) return { kind: "unknown", why: "the Vitest version could not be read, so its variable is unknown" }; // prettier-ignore
  const name = major >= 4 ? "VITEST_MAX_WORKERS" : /threads/i.test(pool) ? "VITEST_MAX_THREADS" : "VITEST_MAX_FORKS"; // prettier-ignore
  return name in env ? countOf(env[name] ?? "") : null;
}

/** The limit a vitest call's own options set, or null. @param {string} cmd @param {number | null} major
 * @param {string} pool @returns {Limit | null} */
function vitestOption(cmd, major, pool) {
  if (/(?:^|\s)--project\b/.test(cmd)) return { kind: "unknown", why: "several projects inside" };
  if (/--no-file-parallelism\b|--fileParallelism(?:=|\s+)false\b/.test(cmd))
    return { kind: "value", n: 1, text: "--no-file-parallelism" };
  const poolFlag = /--poolOptions\.(?:forks|threads)\./.test(cmd);
  if (poolFlag && major === null)
    return { kind: "unknown", why: "the Vitest version could not be read, and pool options count only up to Vitest 3" }; // prettier-ignore
  if (poolFlag && major !== null && major <= 3) {
    const threads = /threads/i.test(pool);
    if (
      new RegExp(
        `--poolOptions\\.${threads ? "threads\\.singleThread" : "forks\\.singleFork"}\\b`,
      ).test(cmd)
    )
      // prettier-ignore
      return { kind: "value", n: 1, text: threads ? "singleThread" : "singleFork" };
    const v = optionValue(cmd, threads ? String.raw`--poolOptions\.threads\.maxThreads` : String.raw`--poolOptions\.forks\.maxForks`); // prettier-ignore
    if (v) return countOf(v);
  }
  const v = optionValue(cmd, "--max-?[wW]orkers");
  return v ? countOf(v) : null;
}

/** The limit a jest call's own options set, or null. @param {string} cmd @returns {Limit | null} */
function jestOption(cmd) {
  if (/(?:^|\s)--(?:selectProjects|projects)\b/.test(cmd))
    return { kind: "unknown", why: "several projects inside" };
  if (/--runInBand\b|(?:^|\s)-i(?:\s|$)/.test(cmd)) return { kind: "value", n: 1, text: "--runInBand" }; // prettier-ignore
  const v = optionValue(cmd, "--max-?[wW]orkers|-w");
  return v ? countOf(v) : null;
}

/** @typedef {{ limit: Limit, file?: string }} CommandLimit file: the config the limit came from */

/** The variables set in front of a command, and the command. @param {string} segment */
function envOf(segment) {
  const m = /^\s*(?:(?:cross-env|env)\s+)?((?:[A-Z_][A-Z0-9_]*=\S*\s+)*)([\s\S]*)$/.exec(segment);
  /** @type {Record<string, string>} */
  const env = {};
  for (const kv of (m?.[1] ?? "").trim().split(/\s+/).filter(Boolean))
    env[kv.slice(0, kv.indexOf("="))] = kv.slice(kv.indexOf("=") + 1);
  return { env, cmd: m?.[2] ?? segment };
}

/** A node --test call's limit: its --test-concurrency, or the skill's core-count script.
 * @param {string} cmd @returns {Limit} */
function nodeTestLimit(cmd) {
  const flag = optionValue(cmd, "--test-concurrency");
  if (flag) return countOf(flag);
  if (/\$\([^)]*test-concurrency[^)]*\)/.test(cmd))
    return { kind: "value", n: TEST_WORKERS, text: "the core-count script" };
  return { kind: "none" };
}

/** A vitest call's limit from the variable in front, else its option; null when neither sets
 * one. The pool is the option's, else the file's, else the version's default.
 * @param {PkgCtx} ctx @param {string} cmd @param {Record<string, string>} env
 * @param {Limit & { pool?: string }} fromFile @returns {Limit | null} */
function vitestCommand(ctx, cmd, env, fromFile) {
  const fallback = ctx.major !== null && ctx.major < 2 ? "threads" : "forks";
  const pool = optionValue(cmd, "--pool") ?? fromFile.pool ?? fallback;
  return vitestEnv(env, ctx.major, pool) ?? vitestOption(cmd, ctx.major, pool);
}

/** The limit one test command runs with, or null when it runs no tests.
 * @param {PkgCtx} ctx @param {string} segment @returns {CommandLimit | null} */
function commandLimit(ctx, segment) {
  const { env, cmd } = envOf(segment);
  if (NODE_TEST.test(cmd)) return { limit: nodeTestLimit(cmd) };
  const runner = VITEST_CALL.test(cmd) ? "vitest" : JEST_CALL.test(cmd) ? "jest" : null;
  if (!runner) return null;
  const file = configOf(ctx, cmd, runner);
  /** @type {Limit & { pool?: string }} */
  const fromFile = file ? fileLimit(ctx, file, runner) : jestKey(ctx, runner);
  const fromCommand = runner === "vitest" ? vitestCommand(ctx, cmd, env, fromFile) : jestOption(cmd); // prettier-ignore
  if (fromCommand) return { limit: fromCommand };
  if (file) return { limit: fromFile, file };
  // The package.json `jest` key is the file: its own line covers it.
  return runner === "jest" && hasJestKey(ctx) ? { limit: fromFile, file: jestKeyOf(ctx) } : { limit: fromFile }; // prettier-ignore
}

/** How the package.json `jest` key of a package is named, as the file a command uses.
 * @param {PkgCtx} ctx */
const jestKeyOf = (ctx) => `${ctx.pkgDir ? `${ctx.pkgDir}/` : ""}package.json (jest)`;

/** @param {PkgCtx} ctx */
const hasJestKey = (ctx) => Boolean(ctx.pkg.jest && typeof ctx.pkg.jest === "object");

/** The `jest` key of package.json as a limit (none when absent). @param {PkgCtx} ctx
 * @param {"vitest" | "jest"} runner @returns {Limit} */
function jestKey(ctx, runner) {
  if (runner !== "jest" || !hasJestKey(ctx)) return { kind: "none" };
  return jestConfigLimit(JSON.stringify(ctx.pkg.jest));
}

/** Whether a limit is a cap: a whole number from 1 to TEST_WORKERS. @param {Limit} l */
const capped = (l) =>
  l.kind === "value" && Number.isInteger(l.n) && l.n >= 1 && l.n <= TEST_WORKERS;

/** Add one finding. @param {Findings} out @param {string} where @param {Limit} limit */
function note(out, where, limit) {
  if (limit.kind === "unknown") out.unknown.push(`${where} (${limit.why})`);
  else if (!capped(limit)) out.uncapped.push(where);
}

/** What one package runs with. `seen`: the config files of the repo already noted, each once.
 * @param {PkgCtx} ctx @param {string} label @param {Findings} out @param {Set<string>} seen */
function packageFindings(ctx, label, out, seen) {
  const at = (/** @type {string} */ f) => (label ? `${label}/${f}` : f);
  const d = defaults(ctx);
  for (const [runner, files] of /** @type {const} */ ([
    ["vitest", d.vitest],
    ["jest", d.jest],
  ]))
    for (const f of files) {
      if (seen.has(f)) continue;
      seen.add(f);
      note(out, at(f), fileLimit(ctx, f, runner));
    }
  const pkgFile = ctx.pkgDir ? `${ctx.pkgDir}/package.json` : "package.json";
  if (hasJestKey(ctx) && !seen.has(jestKeyOf(ctx))) {
    seen.add(jestKeyOf(ctx));
    note(out, at(jestKeyOf(ctx)), jestKey(ctx, "jest"));
  }
  const scripts = /** @type {Record<string, unknown>} */ (ctx.pkg.scripts ?? {});
  for (const [name, value] of Object.entries(scripts)) {
    if (typeof value !== "string") continue;
    const where = at(`${pkgFile} script "${name}"`);
    const runs = scriptFindings(ctx, value, { where, at, seen, out });
    const why = runs ? null : startedByFile(ctx, name, value);
    if (why) note(out, where, { kind: "unknown", why });
  }
}

/** Note what each test command of one script runs with; returns whether any runs tests.
 * A command's limit from a config file is noted once, under that file.
 * @param {PkgCtx} ctx @param {string} value
 * @param {{ where: string, at: (f: string) => string, seen: Set<string>, out: Findings }} into */
function scriptFindings(ctx, value, { where, at, seen, out }) {
  /** @type {PkgCtx | string} the folder the commands run in, or why it cannot be known */
  let here = ctx;
  let runs = false;
  for (const seg of value.split(/\s*(?:&&|\|\||;|\|)\s*/)) {
    const cd = /^\s*cd(?:\s+(\S+))?\s*$/.exec(seg);
    if (cd) {
      here = typeof here === "string" ? here : movedTo(here, cd[1] ?? "");
      continue;
    }
    const run = typeof here === "string" ? ctx : here;
    const forwarded = forwardedLimit(run, seg);
    const r = forwarded ? { limit: forwarded } : commandLimit(run, seg);
    if (!r) continue;
    runs = true;
    if (typeof here === "string") note(out, where, { kind: "unknown", why: here });
    else if (!r.file) note(out, where, r.limit);
    else if (!seen.has(r.file)) {
      seen.add(r.file);
      note(out, at(r.file), r.limit);
    }
  }
  return runs;
}

/** The package context after `cd <target>`: a literal folder of the repo is read like a package
 * there (its own package.json, if any, and Vitest version). Anything else is why the folder
 * cannot be known. @param {PkgCtx} ctx @param {string} target @returns {PkgCtx | string} */
function movedTo(ctx, target) {
  const bare = target.replace(/^(["'])(.*)\1$/, "$2");
  if (!bare || /[$`~*?]/.test(bare) || bare === "-" || path.posix.isAbsolute(bare))
    return `the command changes folder first (to ${target || "the home folder"})`;
  const dir = path.posix.normalize(path.posix.join(ctx.pkgDir || ".", bare));
  if (dir === ".." || dir.startsWith("../")) return `the command changes folder first (to ${target}, outside the repo)`; // prettier-ignore
  const pkgDir = dir === "." ? "" : dir;
  const why = realFolderWhy(ctx.repoDir, pkgDir);
  if (why) return `the command changes folder first (to ${target}, ${why})`;
  const pkg = /** @type {Record<string, unknown> | null} */ (safeJSON(read(path.join(ctx.repoDir, pkgDir, "package.json")) ?? "")); // prettier-ignore
  return { ...ctx, pkgDir, major: vitestMajor(ctx.repoDir, pkgDir), pkg: pkg ?? {} };
}

/** Why the folder `rel` of the repo cannot be read as a package: missing, no folder, outside
 * the repo once links are followed, or inside node_modules. Null when it can.
 * @param {string} repoDir @param {string} rel @returns {string | null} */
function realFolderWhy(repoDir, rel) {
  let repo;
  let real;
  try {
    repo = realpathSync(repoDir);
    real = realpathSync(path.join(repoDir, rel));
  } catch {
    return "which is missing";
  }
  try {
    if (!statSync(real).isDirectory()) return "which is no folder";
  } catch (e) {
    return `which could not be read (${e instanceof Error ? e.message : String(e)})`;
  }
  const inside = path.relative(repo, real);
  if (inside === ".." || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside))
    return "outside the repo";
  if (inside.split(path.sep).includes("node_modules")) return "inside node_modules";
  return null;
}

/** The script a command calls with forwarded arguments (`npm test -- …`, `pnpm run x -- …`),
 * and those arguments; null for any other command. @param {string} seg */
function forwardOf(seg) {
  const m = /^\s*(?:npm|pnpm|yarn|bun)\s+(?:run(?:-script)?\s+)?([\w:.-]+)\s+--(?:\s+([\s\S]*))?$/.exec(seg); // prettier-ignore
  return m ? { name: m[1] ?? "", args: m[2] ?? "" } : null;
}

/** Whether a script runs tests by the check's own rule: a vitest, jest or node --test command,
 * or (when `hops` is left) a forward to a script that does. @param {PkgCtx} ctx
 * @param {unknown} value @param {number} hops @returns {boolean} */
function isTestScript(ctx, value, hops) {
  if (typeof value !== "string") return false;
  const scripts = /** @type {Record<string, unknown>} */ (ctx.pkg.scripts ?? {});
  return value.split(/\s*(?:&&|\|\||;|\|)\s*/).some((seg) => {
    const { cmd } = envOf(seg);
    if (NODE_TEST.test(cmd) || VITEST_CALL.test(cmd) || JEST_CALL.test(cmd)) return true;
    const f = hops > 0 ? forwardOf(seg) : null;
    return f !== null && isTestScript(ctx, scripts[f.name], hops - 1);
  });
}

/** A command that forwards arguments to a test script (one forward deep): a worker option
 * among them is judged by the number rule; without one the other script's limit is not
 * followed, so it is could-not-check. Null for any other command, also a forward to a script
 * that runs no tests. @param {PkgCtx} ctx @param {string} seg @returns {Limit | null} */
function forwardedLimit(ctx, seg) {
  const m = forwardOf(seg);
  const scripts = /** @type {Record<string, unknown>} */ (ctx.pkg.scripts ?? {});
  if (!m || !isTestScript(ctx, scripts[m.name], 1)) return null;
  const args = m.args;
  if (/--runInBand\b|(?:^|\s)-i(?:\s|$)|--no-file-parallelism\b/.test(args))
    return { kind: "value", n: 1, text: "one worker" };
  const v = optionValue(args, "--max-?[wW]orkers|-w|--test-concurrency");
  return v ? countOf(v) : { kind: "unknown", why: `it forwards arguments to ${m.name}` }; // prettier-ignore
}

const CIRCLE = "the test scripts call each other in a circle";

/** Why a test script cannot be followed: it starts a program or shell file and calls no other
 * script, or the scripts it calls (`npm run x`, or `node run-checks.js test:run`) end in a
 * circle or in a script with no test tool. Null when it can be: a chain that ends in a
 * script that runs a test tool is judged on that script's own line.
 * @param {PkgCtx} ctx @param {string} name @param {string} value @returns {string | null} */
function startedByFile(ctx, name, value) {
  return /^test(?:$|:)/.test(name) ? chainWhy(ctx, name, value, new Set([name])) : null;
}

/** A package-manager option or command that sends the call to another package or folder. */
const AWAY = /^(?:--filter|-F|-w|--workspaces?|-ws|-r|--recursive|-C|--dir|--prefix|--cwd|workspaces?)(?:=|$)/; // prettier-ignore
const TEST_NAME = /^test(?:$|:)/;

/** The test scripts (`test`, `test:*`) of this package a script calls: through the package
 * manager (`npm run test:x`, `npm test`, `pnpm test:x`, `yarn test:x`), or by a bare word that
 * names one (`node run-checks.js test:run`). A call to any other script starts no tests and is
 * not followed. A package-manager call sent to another package or folder (`pnpm --filter x
 * test`, `npm test -w x`, `yarn workspace x test`, `pnpm -r test`) is not followed either, and
 * its words name nothing here: `away` says one was seen. `reached`: a script the walk came to
 * from another; its package-manager call to any script of this package is followed (it may be
 * the one that runs the tool). @param {PkgCtx} ctx @param {string} name @param {string} value
 * @param {boolean} [reached] */
function scriptRefs(ctx, name, value, reached = false) {
  const scripts = /** @type {Record<string, unknown>} */ (ctx.pkg.scripts ?? {});
  const isRef = (/** @type {string | undefined} */ w) => Boolean(w && TEST_NAME.test(w) && w in scripts); // prettier-ignore
  const isCall = (/** @type {string | undefined} */ w) => Boolean(w && (reached ? w in scripts : isRef(w))); // prettier-ignore
  /** @type {string[]} */
  const refs = [];
  let away = false;
  for (const seg of value.split(/\s*(?:&&|\|\||;|\|)\s*/)) {
    const words = envOf(seg).cmd.trim().split(/\s+/);
    if (!/^(?:npm|pnpm|yarn|bun)$/.test(words[0] ?? "")) {
      refs.push(...words.filter((w) => w !== name && isRef(w)));
      continue;
    }
    const own = words.slice(1, words.includes("--") ? words.indexOf("--") : undefined);
    if (own.some((w) => AWAY.test(w))) {
      away = true;
      continue;
    }
    const plain = own.filter((w) => !w.startsWith("-"));
    const target = /^run(?:-script)?$/.test(plain[0] ?? "") ? plain[1] : plain[0];
    if (isCall(target)) refs.push(target ?? "");
  }
  return { refs: [...new Set(refs)], away };
}

/** The walk of startedByFile: each script called is followed with a visited set. A call that
 * ends in a script running a test tool is judged on that script's own line (null); a circle,
 * or ends that run no test tool or start a file, are the reason. With no such call, the
 * script's own program or shell file is the reason. @param {PkgCtx} ctx @param {string} name
 * @param {string} value @param {Set<string>} visited @param {boolean} [reached] see scriptRefs
 * @returns {string | null} */
function chainWhy(ctx, name, value, visited, reached = false) {
  const scripts = /** @type {Record<string, unknown>} */ (ctx.pkg.scripts ?? {});
  const { refs } = scriptRefs(ctx, name, value, reached);
  /** @type {string | null} */
  let first = null;
  for (const ref of refs) {
    const why = refWhy(ctx, ref, scripts[ref], visited);
    if (!why) return null;
    first ??= why;
  }
  if (first) return first;
  if (/\b(?:node|tsx)\s+\S+\.[cm]?[jt]s\b/.test(value)) return "a program file starts the tests";
  if (/(?:^|[\s;&|(])\S*\.sh(?:\s|$|[;&|)])/.test(value)) return "a shell file starts the tests";
  return null;
}

/** Why the called script `ref` gives no checked end, or null when it runs a test tool.
 * @param {PkgCtx} ctx @param {string} ref @param {unknown} next @param {Set<string>} visited
 * @returns {string | null} */
function refWhy(ctx, ref, next, visited) {
  if (visited.has(ref)) return `${CIRCLE} (${[...visited, ref].join(" → ")})`;
  if (isTestScript(ctx, next, 1)) return null; // judged on its own line
  if (typeof next !== "string") return `it starts ${ref}, which cannot be read`;
  const why = chainWhy(ctx, ref, next, new Set([...visited, ref]), true);
  if (!why) {
    const { refs, away } = scriptRefs(ctx, ref, next, true);
    return refs.length || away ? null : `it starts ${ref}, which runs no test tool`;
  }
  return why.startsWith(CIRCLE) ? why : `it starts ${ref}: ${why}`;
}

/** Every test command and test config with no cap, or that cannot be read, in the project at
 * `projectDir`: each repo of its repo list (`.xenomoon/workspace.json`), else the folder itself;
 * each package.json of a repo is one package. `listFiles` is git ls-files by default.
 * @param {string} projectDir @param {FindDeps} [deps] @returns {Findings} */
export function testWorkerFindings(projectDir, { listFiles = gitFiles } = {}) {
  /** @type {Findings} */
  const out = { uncapped: [], unknown: [] };
  /** @type {{ dir: string, label: string }[]} */
  let repos = [{ dir: projectDir, label: "" }];
  try {
    const ws = loadWorkspace(projectDir);
    if (ws) repos = ws.repos.map((r) => ({ dir: r.dir, label: r.path }));
  } catch (e) {
    out.unknown.push(`the repo list .xenomoon/workspace.json (${e instanceof Error ? e.message : String(e)})`); // prettier-ignore
    return out;
  }
  for (const { dir, label } of repos) {
    const files = existsSync(dir) ? listFiles(dir) : null;
    if (!files) {
      out.unknown.push(`${label || "the project"} (its file list could not be read: no git repo)`);
      continue;
    }
    /** @type {Set<string>} */
    const seen = new Set();
    for (const f of files.filter((x) => path.posix.basename(x) === "package.json")) {
      const pkgDir = path.posix.dirname(f) === "." ? "" : path.posix.dirname(f);
      const pkg = /** @type {Record<string, unknown> | null} */ (safeJSON(read(path.join(dir, f)) ?? "")); // prettier-ignore
      if (!pkg) {
        out.unknown.push(`${label ? `${label}/` : ""}${f} (it could not be read)`);
        continue;
      }
      packageFindings({ repoDir: dir, pkgDir, files, major: vitestMajor(dir, pkgDir), pkg }, label, out, seen); // prettier-ignore
    }
  }
  return out;
}

/** The doctor rows: a warning naming what has no cap, and a "could not check" row naming what
 * a text read cannot settle. None when everything is capped.
 * @param {Findings} f @returns {import("./doctor-row.js").Row[]} */
export function testWorkersRows(f) {
  /** @type {import("./doctor-row.js").Row[]} */
  const rows = [];
  if (f.uncapped.length)
    rows.push({
      ok: false,
      hard: false,
      label: `test workers: no cap of ${TEST_WORKERS} from ${CAP_FROM_CORES} cores up in ${f.uncapped.join(", ")} (the test-runs skill holds the rule)`, // prettier-ignore
    });
  if (f.unknown.length) rows.push(unchecked("test workers", f.unknown.join("; ")));
  return rows;
}
