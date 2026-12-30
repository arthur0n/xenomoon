// Per-project settings (#84): `<project>/.xenomoon/settings.json` holds the settings that
// belong to one project, not to the install (the `onboarded` flag and the approvals
// `policy`). Pure: no config import, no side effect at import, so both the server and a
// Claude Code hook process can import it.
import { spawnSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseJSON } from "./json.js";
import { projectSettingsFile, realPathOr } from "./project-paths.js";

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isPlainObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/** @param {string} p @returns {import("node:fs").Stats | null} lstat (links not followed), null when absent. */
function lstatOrNull(p) {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
}

/** A real directory, never a symlink to one. @param {string} p @returns {boolean} */
function isRealDir(p) {
  return lstatOrNull(p)?.isDirectory() === true;
}

/**
 * Whether the settings path stays inside the project: `.xenomoon` is absent or a real
 * directory, and `settings.json` is absent or a regular file. A symlink at either level, or
 * anything else there, could point at another project's "allow", so it reads as defaults and
 * is never written through. Shared by every read and the write.
 * @param {string} projectDir @returns {boolean}
 */
function settingsPathIsSafe(projectDir) {
  const file = projectSettingsFile(projectDir);
  const marker = lstatOrNull(path.dirname(file));
  if (!marker) return true;
  if (!marker.isDirectory()) return false;
  const st = lstatOrNull(file);
  return !st || st.isFile();
}

/** The file's content as an object, `{}` only when the file does not exist. THROWS, naming
 * the file and the cause, when it is unsafe (see settingsPathIsSafe), unreadable, not JSON or
 * not an object: a reader that must not fall back uses this one.
 * `lenient(text)` true: a file that is not JSON or not an object reads as `{}` instead.
 * @param {string} projectDir @param {(text: string) => boolean} [lenient] @returns {Record<string, unknown>} */
function readRawStrict(projectDir, lenient = () => false) {
  const file = projectSettingsFile(projectDir);
  /** @param {string} cause @returns {never} */
  const fail = (cause) => {
    throw new Error(`${file}: ${cause}; fix or remove the file`);
  };
  if (!settingsPathIsSafe(projectDir)) fail("not a regular file inside the project");
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === "ENOENT") return {};
    fail(`cannot be read (${/** @type {Error} */ (e).message})`);
  }
  let data;
  try {
    data = parseJSON(text);
  } catch (e) {
    if (lenient(text)) return {};
    fail(`not valid JSON (${/** @type {Error} */ (e).message})`);
  }
  if (isPlainObject(data)) return data;
  return lenient(text) ? {} : fail("not a JSON object");
}

/** The file's content as an object, or `{}` when missing, unreadable, unsafe, not JSON or
 * not an object (readRawStrict, every failure read as defaults).
 * @param {string} projectDir @returns {Record<string, unknown>} */
function readRaw(projectDir) {
  try {
    return readRawStrict(projectDir);
  } catch {
    return {};
  }
}

/** @param {string} p @returns {boolean} */
function isDir(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The project's settings. A missing or bad file reads as not onboarded with an empty policy.
 * @param {string} projectDir
 * @returns {{ onboarded: boolean, policy: Record<string, unknown> }}
 */
export function readProjectSettings(projectDir) {
  const raw = readRaw(projectDir);
  return {
    onboarded: raw.onboarded === true,
    policy: isPlainObject(raw.policy) ? raw.policy : {},
  };
}

/**
 * Whether the settings file holds `key` at the top level, whatever its value. The install's
 * create-only seed needs this: `readProjectSettings` reads a missing key as its default.
 * @param {string} projectDir @param {string} key @returns {boolean}
 */
export function hasProjectSetting(projectDir, key) {
  return Object.hasOwn(readRaw(projectDir), key);
}

/**
 * The raw value of one top-level key, `undefined` when absent or when the file is missing,
 * unsafe or bad (same read as every other reader here). The caller validates the shape.
 * @param {string} projectDir @param {string} key @returns {unknown}
 */
export function readProjectSetting(projectDir, key) {
  const raw = readRaw(projectDir);
  return Object.hasOwn(raw, key) ? raw[key] : undefined;
}

/**
 * readProjectSetting for a writer that must not replace a file it could not read: `undefined`
 * when the key or the file is absent; THROWS (readRawStrict's message) when the file exists but
 * is unsafe, unreadable, not JSON or not an object.
 * @param {string} projectDir @param {string} key @returns {unknown}
 */
export function readProjectSettingStrict(projectDir, key) {
  const raw = readRawStrict(projectDir);
  return Object.hasOwn(raw, key) ? raw[key] : undefined;
}

/**
 * Consequential-action policy: the `policy` block of the project's settings file.
 *
 * `push` does not answer "may an agent publish" — a LANE answers that (`pushDecision` in
 * ui/lib/consequential.js: in a project session the main session publishes with the publish tool,
 * mcp__ui__publish; in a plain terminal session PUSH_AGENT with push-method pushes). It answers
 * "does a typed push that reaches the deploy branch ask a human first".
 * `merge` is the same gate on `gh pr merge` / `issuekit pr merge|promote`. `ask` is the default;
 * `allow` is the per-project opt-in an unattended pipeline needs, since it cannot answer a prompt.
 *
 * KNOWN BOUNDARY: this layer governs sessions the framework server drives; a plain `claude`
 * session in the project does not pass through it.
 *
 * @typedef {{ push?: "ask" | "allow", merge?: "ask" | "allow", dependencies?: "ask" | "allow", branchCreate?: "ask" | "allow", spend?: "ask" | "allow", spendPatterns?: string[], migrationPush?: "ask" | "allow", migrationsPending?: string, codexReview?: "ask" | "allow" }} ActionPolicy
 */

/**
 * The full policy from a raw `policy` value. ASK is the default AND the fallback for anything
 * unrecognised: the file is hand-edited, so a typo, a stale value or a boolean must not switch
 * the prompt off — only the exact string "allow" allows. Failing open on a corrupted file is the
 * one direction that cannot be undone. Pure.
 * @param {unknown} raw
 * @returns {Required<ActionPolicy>}
 */
export function normalizeActionPolicy(raw) {
  const p = isPlainObject(raw) ? raw : {};
  /** @param {unknown} v @returns {"ask" | "allow"} */
  const mode = (v) => (v === "allow" ? "allow" : "ask");
  return {
    push: mode(p.push),
    merge: mode(p.merge),
    dependencies: mode(p.dependencies),
    branchCreate: mode(p.branchCreate),
    spend: mode(p.spend),
    migrationPush: mode(p.migrationPush),
    // Codex review consent (require-codex-consent.sh reads the same key): `allow` lets an
    // unattended run fire reviews. A knob, never billing-derived.
    codexReview: mode(p.codexReview),
    // The NAME of one of the project's own npm scripts that answers "are there unapplied
    // migrations?" by its exit code. A name, never a command line: a shell string from a file
    // would run at push time, before the human sees the prompt. Project-local, never a pack
    // default: whether a pending migration is a hazard is a fact of this project's deployment.
    migrationsPending: typeof p.migrationsPending === "string" ? p.migrationsPending : "",
    // The project's own paid commands (CORE already knows the model endpoints). Non-strings are
    // dropped rather than trusted into a matcher.
    spendPatterns: Array.isArray(p.spendPatterns)
      ? /** @type {unknown[]} */ (p.spendPatterns).filter(
          /** @returns {s is string} */ (s) => typeof s === "string" && s.length > 0,
        )
      : [],
  };
}

/** The project's normalised action policy. @param {string} projectDir @returns {Required<ActionPolicy>} */
export function readActionPolicy(projectDir) {
  return normalizeActionPolicy(readProjectSettings(projectDir).policy);
}

/**
 * The project's Chrome profile: `browser.deviceId`, written by hand by the owner. "" when the
 * file, the block or the key is missing, or the value is not a non-empty string.
 * @param {string} projectDir @returns {{ deviceId: string }}
 */
export function readBrowserSettings(projectDir) {
  const b = readRaw(projectDir).browser;
  const id = isPlainObject(b) ? b.deviceId : undefined;
  return { deviceId: typeof id === "string" && id.length > 0 ? id : "" };
}

/**
 * The project's size as the owner wrote it (#155): `projectSize`, a short free text the Codex
 * prompts carry as one line. Its whitespace (line breaks included) is folded to single spaces so
 * it stays one line. "" when the file or the key is missing, or the value is not a string with text.
 * @param {string} projectDir @returns {string}
 */
export function readProjectSize(projectDir) {
  const v = readRaw(projectDir).projectSize;
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
}

/**
 * Whether the project's building is done outside the hub (#191): true only for the exact
 * `"build": "outside"` in the settings file; anything else (missing, other value, bad file)
 * means the hub builds.
 * @param {string} projectDir @returns {boolean}
 */
export function readBuildOutside(projectDir) {
  return readRaw(projectDir).build === "outside";
}

/** The orchestrator models the owner picks from in Settings (#210), the first the default. Each is
 * an alias that means the newest model of its kind. @type {readonly string[]} */
export const ORCHESTRATOR_MODELS = Object.freeze(["opus", "fable"]);

/**
 * The project's orchestrator model (#210): `orchestratorModel` when it is one of
 * ORCHESTRATOR_MODELS; "opus" when the file or the key is missing, or the value is any other
 * (a saved "sonnet" or "haiku" from before the list was opus and fable reads as "opus").
 * @param {string} projectDir @returns {string}
 */
export function readOrchestratorModel(projectDir) {
  const v = readRaw(projectDir).orchestratorModel;
  return typeof v === "string" && ORCHESTRATOR_MODELS.includes(v) ? v : "opus";
}

/** `findingsRepo`: the private repo a weekly finding's issue is filed in (#326), when set.
 * @typedef {{ user: string, commitEmail: string, issuesRepo: string | null, noAgentPush: boolean, findingsRepo?: string }} GithubSettings */

// A GitHub login as the signup form states it: letters, digits and single hyphens, no leading
// or trailing hyphen, at most 39 characters. Kept conservative: legacy logins outside it fail.
const GITHUB_LOGIN = /^(?=.{1,39}$)[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const GITHUB_REPO_NAME = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

/** @param {unknown} v @returns {boolean} */
const isGithubRepo = (v) => {
  const [owner = "", name = "", ...rest] = typeof v === "string" ? v.split("/") : [];
  return rest.length === 0 && GITHUB_LOGIN.test(owner) && GITHUB_REPO_NAME.test(name);
};

/** Per key: its check (an absent key is `undefined`) and what a valid value looks like.
 * @type {[string, (v: unknown) => boolean, string][]} */
const GITHUB_RULES = [
  [
    "user",
    (v) => typeof v === "string" && GITHUB_LOGIN.test(v),
    'a GitHub login such as "octo-cat" (letters, digits, single hyphens)',
  ],
  [
    "commitEmail",
    (v) => typeof v === "string" && /^[^@\s]+@[^@\s]+$/.test(v),
    'an email such as "dev@example.invalid" (one @, no spaces)',
  ],
  [
    "issuesRepo",
    (v) => v === undefined || isGithubRepo(v),
    'absent, or "<owner>/<name>" such as "acme-co/acme-issues"',
  ],
  ["noAgentPush", (v) => v === undefined || typeof v === "boolean", "absent, true or false"],
  // The private repo a weekly finding's issue is filed in (#326).
  [
    "findingsRepo",
    (v) => v === undefined || isGithubRepo(v),
    'absent, or "<owner>/<name>" of a private repo such as "acme-co/acme-findings"',
  ],
];
const GITHUB_KEYS = GITHUB_RULES.map(([key]) => key);

/** An unparseable settings file reads as no block only when, BOM removed, it has no "github" in
 * any case, no \u or \x escape, no NUL and no invalid UTF-8 (read as U+FFFD); else it stops (#140).
 * @param {string} text */
const noBlockText = (text) => {
  const t = text.startsWith("\uFEFF") ? text.slice(1) : text;
  return !/github|\\[ux]/i.test(t) && !t.includes("\u0000") && !t.includes("\uFFFD");
};

/**
 * The project's GitHub binding: the `github` block of the settings file. `null` when the file
 * or the block is absent (the binding is off). A file that exists but cannot be read safely
 * (see readRawStrict), or a block that is there but broken, THROWS, naming
 * the file, the key and a valid value: an explicit binding that cannot be read must stop the
 * caller, never fall back to the unbound behaviour.
 * @param {string} projectDir @returns {GithubSettings | null}
 */
export function readGithubSettings(projectDir) {
  const raw = readRawStrict(projectDir, noBlockText);
  if (!Object.hasOwn(raw, "github")) return null;
  const g = raw.github;
  /** @param {string} key @param {string} valid @returns {never} */
  const fail = (key, valid) => {
    throw new Error(`${projectSettingsFile(projectDir)}: "${key}" is invalid; expected ${valid}`);
  };
  if (!isPlainObject(g)) return fail("github", "an object with user and commitEmail");
  for (const key of Object.keys(g)) {
    if (!GITHUB_KEYS.includes(key))
      fail(`github.${key}`, `only the keys ${GITHUB_KEYS.join(", ")}`);
  }
  for (const [key, check, valid] of GITHUB_RULES) {
    if (!check(g[key])) fail(`github.${key}`, valid);
  }
  return {
    user: /** @type {string} */ (g.user),
    commitEmail: /** @type {string} */ (g.commitEmail),
    issuesRepo: typeof g.issuesRepo === "string" ? g.issuesRepo : null,
    noAgentPush: g.noAgentPush === true,
    ...(typeof g.findingsRepo === "string" ? { findingsRepo: g.findingsRepo } : {}),
  };
}

/**
 * Merge `patch` (top-level keys) into the settings file, keeping every other key. Creates
 * `.xenomoon/` when absent, never the project dir itself. Replaces the file atomically (temp
 * file + rename). False, nothing written, when the settings path is unsafe (see
 * settingsPathIsSafe). Never throws.
 * @param {string} projectDir
 * @param {Record<string, unknown>} patch
 * @returns {boolean} true when written
 */
export function writeProjectSettings(projectDir, patch) {
  if (!projectDir || !isDir(projectDir) || !settingsPathIsSafe(projectDir)) return false;
  const file = projectSettingsFile(projectDir);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const text = `${JSON.stringify({ ...readRaw(projectDir), ...patch }, null, 2)}\n`;
    // Full content to a sibling temp file ("wx": never through an existing path), then one
    // rename: a reader sees the old file or the new one, never a half-written one.
    writeFileSync(tmp, text, { flag: "wx" });
    renameSync(tmp, file);
    return true;
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // `force` swallows only ENOENT; "never throws" holds even when cleanup fails.
    }
    return false;
  }
}

/**
 * Where the project walk starts (#103). Inside a git worktree (no `.xenomoon/`: it is
 * git-ignored) the walk starts from the MAIN checkout (the parent of the common `.git`) plus
 * the same subpath when that folder exists, else from the main checkout. Anything else (not
 * a repo, git missing or failing, a bare repo, a nested repo whose common dir is its own
 * `.git`) starts at `realCwd`, as before. `GIT_*` variables are dropped so a hook run under a
 * git hook does not read the wrong repo.
 * @param {string} realCwd real path of an existing directory
 * @returns {string}
 */
function walkStart(realCwd) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  const r = spawnSync(
    "git",
    ["-C", realCwd, "rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"],
    { encoding: "utf8", timeout: 2000, env, stdio: ["ignore", "pipe", "ignore"] },
  );
  if (r.status !== 0 || typeof r.stdout !== "string") return realCwd;
  const [commonDir = "", top = ""] = r.stdout.split("\n");
  if (path.basename(commonDir) !== ".git" || !top) return realCwd;
  const main = realPathOr(path.dirname(commonDir), path.normalize);
  const realTop = realPathOr(top, path.normalize);
  if (main === realTop) return realCwd;
  const sub = path.relative(realTop, realCwd);
  if (sub.startsWith("..") || path.isAbsolute(sub)) return realCwd;
  const mapped = path.join(main, sub);
  return isDir(mapped) ? realPathOr(mapped, path.normalize) : main;
}

/**
 * The nearest ancestor of `cwd` (itself included) that holds a `.xenomoon` directory (a
 * real one: a symlinked `.xenomoon` does not mark a project), compared on real paths. `cwd`
 * must be an absolute path to an existing directory, else "": a relative one would resolve
 * against this process's folder, not the payload's. `home` is never a project (its `.xenomoon/` is the install
 * registry) and nothing at or above it is searched. "" when none. Never throws.
 * @param {string} cwd
 * @param {string} [home]
 * @returns {string}
 */
export function resolveProjectDir(cwd, home = os.homedir()) {
  if (typeof cwd !== "string" || !path.isAbsolute(cwd) || !isDir(cwd)) return "";
  try {
    // Real path of an absolute home, else home normalised: never resolved against process.cwd().
    const realHome = !home
      ? ""
      : path.isAbsolute(home)
        ? realPathOr(home, path.normalize)
        : path.normalize(home);
    let dir = walkStart(realpathSync(cwd));
    for (;;) {
      const parent = path.dirname(dir);
      if (dir === realHome || parent === dir) return "";
      if (isRealDir(path.join(dir, ".xenomoon"))) return dir;
      dir = parent;
    }
  } catch {
    return "";
  }
}
