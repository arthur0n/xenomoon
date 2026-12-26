// prepare-project.js step 1d (#124): the way of working goes through the one writer, create-only.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readWaysOfWorking, writeWaysOfWorking } from "../../lib/ways-of-working.js";
import { readGithubSettings, writeProjectSettings } from "../../lib/project-settings.js";
import {
  githubBlockFromFlags,
  prepareProject,
  recordWaysOfWorking,
  seedProjectLibrary,
  seedProjectSettings,
  seedWeeklyHealth,
} from "./prepare-project.js";
import { ensureIgnores } from "../core/project-side.js";

const PIM = /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "ci" });

/** @param {(dir: string, logs: string[]) => void} fn */
function withTmp(fn) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-prep-")));
  /** @type {string[]} */
  const logs = [];
  const { log, warn } = console;
  console.log = console.warn = (/** @type {unknown} */ m) => void logs.push(String(m));
  try {
    fn(dir, logs);
  } finally {
    console.log = log;
    console.warn = warn;
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a fresh project gets the block through the writer, and no branch-model file", () => {
  withTmp((dir) => {
    recordWaysOfWorking(dir, PIM);
    assert.deepEqual(readWaysOfWorking(dir), PIM);
    assert.equal(existsSync(path.join(dir, ".xenomoon", "branch-model")), false);
  });
});

test("an existing valid block is kept and said so", () => {
  withTmp((dir, logs) => {
    const own = { way: "push-to-main", main: "main", goLive: "none" };
    assert.ok(writeWaysOfWorking(dir, own));
    recordWaysOfWorking(dir, PIM);
    assert.deepEqual(readWaysOfWorking(dir), own);
    assert.match(
      logs.join("\n"),
      /already records its way of working \(push-to-main\) — keeping it/,
    );
  });
});

// new.js prints the one "not recorded" line on a non-interactive install; this prints none.
test("no block to write leaves the project unrecorded and prints nothing", () => {
  withTmp((dir, logs) => {
    recordWaysOfWorking(dir, null);
    assert.equal(readWaysOfWorking(dir), null);
    assert.deepEqual(logs, []);
  });
});

/**
 * Run prepareProject on a project dir from a synthetic pack template (step 1b).
 * @param {string} dir @param {string} template
 * @param {Record<string, string>} [files] project files laid down first, by relative path
 * @returns {string} the project dir
 */
function prepareAcme(dir, template, files = {}) {
  const frameworkDir = path.join(dir, "fw");
  const target = path.join(dir, "acme-api");
  mkdirSync(path.join(frameworkDir, "domains", "acme", "templates"), { recursive: true });
  writeFileSync(path.join(frameworkDir, "domains", "acme", "templates", "CLAUDE.md"), template);
  const DOMAIN = /** @type {import("../core/domain-resolver.js").DomainDescriptor} */ (
    /** @type {unknown} */ ({
      label: "Acme",
      materializeIntoProject: false,
      engine: { projectFile: "package.json" },
    })
  );
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(target, rel)), { recursive: true });
    writeFileSync(path.join(target, rel), text);
  }
  prepareProject({ target, domainName: "acme", DOMAIN, waysOfWorking: null, frameworkDir });
  return target;
}

/** @param {string} dir @param {string} template @returns {string} the written CLAUDE.md */
function seedFrom(dir, template) {
  return readFileSync(path.join(prepareAcme(dir, template), "CLAUDE.md"), "utf8");
}

test("a {{WORKSPACE_NAME}} template is seeded with the project name", () => {
  withTmp((dir) => {
    const out = seedFrom(dir, "# {{WORKSPACE_NAME}} workspace\n\n- {{path}}\n");
    assert.equal(out, "# acme-api workspace\n\n- {{path}}\n");
  });
});

test("a {{PROJECT_NAME}} template keeps today's fill and leaves no name placeholder", () => {
  withTmp((dir) => {
    const out = seedFrom(dir, "# {{PROJECT_NAME}}\n{{PROJECT_NAME}} / {{WORKSPACE_NAME}}\n");
    assert.equal(out, "# acme-api\nacme-api / acme-api\n");
    assert.doesNotMatch(out, /\{\{(PROJECT|WORKSPACE)_NAME\}\}/);
  });
});

// #166: a project whose rules file is .claude/CLAUDE.md gets no root CLAUDE.md.
test("a project with only .claude/CLAUDE.md gets no root file and keeps its own, and says so", () => {
  withTmp((dir, logs) => {
    const own = "# own rules\n{{keep}}\n";
    const target = prepareAcme(dir, "# {{WORKSPACE_NAME}}\n", { ".claude/CLAUDE.md": own });
    assert.equal(existsSync(path.join(target, "CLAUDE.md")), false);
    assert.equal(readFileSync(path.join(target, ".claude", "CLAUDE.md"), "utf8"), own);
    assert.ok(
      logs.includes(
        `new: ${target} already has its rules file at .claude/CLAUDE.md — kept it; no root CLAUDE.md written.`,
      ),
    );
  });
});

test("a folder at .claude/CLAUDE.md is not a rules file: the root CLAUDE.md is seeded", () => {
  withTmp((dir) => {
    const target = prepareAcme(dir, "# {{WORKSPACE_NAME}}\n", { ".claude/CLAUDE.md/x": "" });
    assert.equal(readFileSync(path.join(target, "CLAUDE.md"), "utf8"), "# acme-api\n");
  });
});

test("a project with a root CLAUDE.md, or with both files, keeps each byte for byte", () => {
  withTmp((dir, logs) => {
    const target = prepareAcme(dir, "# {{WORKSPACE_NAME}}\n", {
      "CLAUDE.md": "# root\n",
      ".claude/CLAUDE.md": "# dot\n",
    });
    assert.equal(readFileSync(path.join(target, "CLAUDE.md"), "utf8"), "# root\n");
    assert.equal(readFileSync(path.join(target, ".claude", "CLAUDE.md"), "utf8"), "# dot\n");
    assert.ok(logs.some((l) => l.includes("already has a CLAUDE.md — leaving it untouched.")));
    assert.equal(logs.filter((l) => l.includes("no root CLAUDE.md written")).length, 0);
  });
});

test("this repo's own .gitignore already holds every rule the installer needs, plus the library", () => {
  const own = path.resolve(import.meta.dirname, "..", "..", "..", ".gitignore");
  withTmp((dir) => {
    const copy = path.join(dir, ".gitignore");
    writeFileSync(copy, readFileSync(own));
    const before = readFileSync(copy, "utf8");
    assert.equal(ensureIgnores(dir, false), 0);
    assert.equal(readFileSync(copy, "utf8"), before);
    assert.ok(before.split(/\r?\n/).includes(".claude/library/"));
  });
});

// #140: the install flags write the optional github block, checked by readGithubSettings.
/** @type {Parameters<typeof githubBlockFromFlags>[0]} */
const NO_FLAGS = { user: null, commitEmail: null, issuesRepo: null, noAgentPush: false };
const ACME = { ...NO_FLAGS, user: "acme-bot", commitEmail: "dev@example.invalid" };

test("github flags build the block; no flags build none and refuse nothing", () => {
  assert.deepEqual(githubBlockFromFlags(NO_FLAGS), { block: null, error: null });
  const full = { ...ACME, issuesRepo: "acme-co/acme-issues", noAgentPush: true };
  assert.deepEqual(githubBlockFromFlags(full), {
    block: {
      user: "acme-bot",
      commitEmail: "dev@example.invalid",
      issuesRepo: "acme-co/acme-issues",
      noAgentPush: true,
    },
    error: null,
  });
});

test("an incomplete github flag set is refused, naming the flag and an example", () => {
  /** @type {[typeof NO_FLAGS, RegExp][]} */
  const cases = [
    [
      { ...NO_FLAGS, user: "acme-bot" },
      /go together, e\.g\. --github-user=acme-bot --github-commit-email=dev@example\.invalid\. /,
    ],
    [
      { ...NO_FLAGS, commitEmail: "dev@example.invalid" },
      /^--github-user and --github-commit-email go together/,
    ],
    [
      { ...NO_FLAGS, issuesRepo: "acme-co/acme-issues" },
      /^--github-issues-repo needs --github-user and --github-commit-email, e\.g\./,
    ],
    [{ ...NO_FLAGS, noAgentPush: true }, /^--no-agent-push needs --github-user/],
  ];
  // #280: each refusal also says why both are needed; --no-agent-push alone stays refused.
  for (const [flags, re] of cases) {
    const r = githubBlockFromFlags(flags);
    assert.equal(r.block, null);
    assert.match(String(r.error), re);
    assert.match(String(r.error), /\. Both are needed: together they set the account the project works as \(the gh user and the commit email\)\.$/, JSON.stringify(flags)); // prettier-ignore
  }
});

test("a bad github flag value is refused by the reader's own rules, naming the flag", () => {
  /** @type {[typeof NO_FLAGS, RegExp][]} */
  const cases = [
    [
      { ...ACME, user: "-acme-bot" },
      /^--github-user is invalid: expected a GitHub login .* e\.g\. --github-user=acme-bot$/,
    ],
    [
      { ...ACME, commitEmail: "dev example.invalid" },
      /^--github-commit-email is invalid: .* e\.g\. --github-commit-email=dev@example\.invalid$/,
    ],
    [
      { ...ACME, issuesRepo: "acme-issues" },
      /^--github-issues-repo is invalid: .* e\.g\. --github-issues-repo=acme-co\/acme-issues$/,
    ],
    [{ ...ACME, user: "" }, /^--github-user is invalid/],
  ];
  for (const [flags, re] of cases) {
    const r = githubBlockFromFlags(flags);
    assert.equal(r.block, null);
    assert.match(String(r.error), re);
  }
});

test("the seed writes the github block only when given one", () => {
  withTmp((dir) => {
    const block = { user: "acme-bot", commitEmail: "dev@example.invalid" };
    seedProjectSettings({ target: dir, hasPolicyBlock: false, spendPatterns: [] });
    assert.equal(readGithubSettings(dir), null);
    seedProjectSettings({ target: dir, hasPolicyBlock: true, spendPatterns: [], github: block });
    assert.deepEqual(readGithubSettings(dir), { ...block, issuesRepo: null, noAgentPush: false });
  });
});

test("an existing github block is kept and the differing keys are named", () => {
  withTmp((dir, logs) => {
    const own = { user: "acme-bot", commitEmail: "old@example.invalid" };
    assert.ok(writeProjectSettings(dir, { github: own }));
    const github = { user: "acme-bot", commitEmail: "dev@example.invalid", noAgentPush: true };
    seedProjectSettings({ target: dir, hasPolicyBlock: true, spendPatterns: [], github });
    assert.equal(readGithubSettings(dir)?.commitEmail, "old@example.invalid");
    const out = logs.join("\n");
    assert.match(out, /already has a github block — kept it, the flags are not applied/);
    assert.match(
      out,
      /differs in: commitEmail \(kept "old@example\.invalid", flag "dev@example\.invalid"\), noAgentPush \(kept absent, flag true\)\./,
    );
    assert.doesNotMatch(out, /user \(/);
  });
});

const SETTINGS = (/** @type {string} */ dir) => path.join(dir, ".xenomoon", "settings.json");
/** @param {string} dir @returns {Record<string, unknown>} */
const rawSettings = (dir) => {
  const out = /** @type {unknown} */ (JSON.parse(readFileSync(SETTINGS(dir), "utf8")));
  return /** @type {Record<string, unknown>} */ (out);
};

test("every refused github flag set names its FLAG (never the settings key) and holds an example", () => {
  /** @type {typeof NO_FLAGS[]} */
  const sets = [
    { ...NO_FLAGS, user: "acme-bot" },
    { ...NO_FLAGS, commitEmail: "dev@example.invalid" },
    { ...NO_FLAGS, issuesRepo: "acme-co/acme-issues" },
    { ...NO_FLAGS, noAgentPush: true },
    { ...ACME, user: "" },
    { ...ACME, commitEmail: "" },
    { ...ACME, issuesRepo: "" },
    { ...ACME, user: "-acme-bot" },
    { ...ACME, commitEmail: "dev @example.invalid" },
    { ...ACME, issuesRepo: "acme-issues" },
  ];
  for (const flags of sets) {
    const { block, error } = githubBlockFromFlags(flags);
    assert.equal(block, null, JSON.stringify(flags));
    assert.match(String(error), /^--[a-z-]+ .* e\.g\. --[a-z-]+/, JSON.stringify(flags));
    assert.doesNotMatch(String(error), /commitEmail|issuesRepo|noAgentPush|github\./);
  }
});

test("the full flag set is written exactly, and the two required alone read back with defaults", () => {
  withTmp((dir) => {
    const full = { user: "acme-bot", commitEmail: "dev@example.invalid" };
    const flags = { ...ACME, issuesRepo: "acme-co/acme-issues", noAgentPush: true };
    const { block } = githubBlockFromFlags(flags);
    seedProjectSettings({ target: dir, hasPolicyBlock: true, spendPatterns: [], github: block });
    const expected = { ...full, issuesRepo: "acme-co/acme-issues", noAgentPush: true };
    assert.deepEqual(rawSettings(dir).github, expected);
    assert.deepEqual(readGithubSettings(dir), expected);
  });
  withTmp((dir) => {
    const { block } = githubBlockFromFlags(ACME);
    seedProjectSettings({ target: dir, hasPolicyBlock: true, spendPatterns: [], github: block });
    assert.deepEqual(rawSettings(dir).github, {
      user: "acme-bot",
      commitEmail: "dev@example.invalid",
    });
    const read = readGithubSettings(dir);
    assert.equal(read?.issuesRepo, null);
    assert.equal(read?.noAgentPush, false);
  });
});

test("the validation temp dir is gone after a valid, a refused and an incomplete call", () => {
  const priv = mkdtempSync(path.join(tmpdir(), "xm-flags-leak-"));
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = priv; // os.tmpdir() reads it per call: the prefix dir lands in `priv` only
  try {
    githubBlockFromFlags({ ...ACME, noAgentPush: true });
    githubBlockFromFlags({ ...ACME, issuesRepo: "acme-issues" });
    githubBlockFromFlags({ ...NO_FLAGS, user: "acme-bot" });
    assert.deepEqual(readdirSync(priv), []);
    // the prefix is really used: a leak would show up here, so the empty listing means something
    assert.equal(path.dirname(path.join(tmpdir(), "x")), priv);
  } finally {
    if (saved === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved;
    rmSync(priv, { recursive: true, force: true });
  }
});

test("no github flags: the settings file has no github key and the other keys match the plain seed", () => {
  const seedOf = (/** @type {Record<string, unknown> | null | undefined} */ github) => {
    /** @type {Record<string, unknown>} */
    let out = {};
    withTmp((dir) => {
      seedProjectSettings({ target: dir, hasPolicyBlock: false, spendPatterns: ["x"], github });
      out = rawSettings(dir);
    });
    return out;
  };
  const plain = seedOf(undefined);
  assert.equal("github" in plain, false);
  assert.deepEqual(Object.keys(plain).sort(), ["onboarded", "policy"]);
  assert.equal("github" in seedOf(null), false);
  const { github, ...rest } = seedOf({ user: "acme-bot", commitEmail: "dev@example.invalid" });
  assert.ok(github);
  assert.deepEqual(rest, plain);
});

test("an existing github block leaves the file byte-identical and the line names exactly the differing keys", () => {
  withTmp((dir, logs) => {
    const own = { user: "acme-bot", commitEmail: "old@example.invalid", noAgentPush: true };
    assert.ok(writeProjectSettings(dir, { onboarded: true, github: own }));
    const before = readFileSync(SETTINGS(dir), "utf8");
    const github = {
      ...own,
      commitEmail: "dev@example.invalid",
      issuesRepo: "acme-co/acme-issues",
    };
    seedProjectSettings({ target: dir, hasPolicyBlock: true, spendPatterns: [], github });
    assert.equal(readFileSync(SETTINGS(dir), "utf8"), before);
    const named = [...logs.join("\n").matchAll(/(\w+) \(kept /g)].map((m) => m[1]);
    assert.deepEqual(named, ["commitEmail", "issuesRepo"]);
    logs.length = 0;
    seedProjectSettings({ target: dir, hasPolicyBlock: true, spendPatterns: [], github: own });
    assert.equal(readFileSync(SETTINGS(dir), "utf8"), before);
    assert.match(logs.join("\n"), /\(same values\)\./);
  });
});

// #151 row 14: a workspace parent's CLAUDE.md is the template's fixed lines plus one line per repo
// linking that repo's own CLAUDE.md; an existing one is kept.
const COGHATCH_TEMPLATE = path.resolve(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "domains",
  "coghatch",
  "templates",
  "CLAUDE.md",
);

/**
 * Run prepareProject on a workspace parent with three repos: one with CLAUDE.md, one with
 * .claude/CLAUDE.md, one with neither. Returns the parent folder.
 * @param {string} dir @param {string | null} existing a CLAUDE.md already in the parent
 * @returns {string}
 */
function prepareWorkspace(dir, existing) {
  const frameworkDir = path.join(dir, "fw");
  const target = path.join(dir, "alpha-shop");
  const tpl = path.join(frameworkDir, "domains", "acme", "templates");
  mkdirSync(tpl, { recursive: true });
  writeFileSync(path.join(tpl, "CLAUDE.md"), readFileSync(COGHATCH_TEMPLATE, "utf8"));
  mkdirSync(path.join(target, ".xenomoon"), { recursive: true });
  mkdirSync(path.join(target, "acme-api"), { recursive: true });
  mkdirSync(path.join(target, "web", "acme-web", ".claude"), { recursive: true });
  mkdirSync(path.join(target, "acme-docs"), { recursive: true });
  writeFileSync(path.join(target, "acme-api", "CLAUDE.md"), "# api\n");
  writeFileSync(path.join(target, "web", "acme-web", ".claude", "CLAUDE.md"), "# web\n");
  const repos = [
    ["acme-api", "acme-api"],
    ["acme-web", "web/acme-web"],
    ["acme-docs", "acme-docs"],
  ].map(([name, p]) => ({ name, path: p, remote: `git@github.com:acme-co/${name}.git` }));
  writeFileSync(
    path.join(target, ".xenomoon", "workspace.json"),
    JSON.stringify({ version: 1, repos }),
  );
  if (existing !== null) writeFileSync(path.join(target, "CLAUDE.md"), existing);
  const DOMAIN = /** @type {import("../core/domain-resolver.js").DomainDescriptor} */ (
    /** @type {unknown} */ ({
      label: "Acme",
      materializeIntoProject: false,
      engine: { projectFile: ".xenomoon/workspace.json" },
    })
  );
  prepareProject({ target, domainName: "acme", DOMAIN, waysOfWorking: null, frameworkDir });
  return target;
}

test("a workspace parent with no CLAUDE.md gets the fixed lines and one link per repo", () => {
  withTmp((dir, logs) => {
    const out = readFileSync(path.join(prepareWorkspace(dir, null), "CLAUDE.md"), "utf8");
    assert.match(out, /^# alpha-shop — workspace\n/);
    assert.ok(
      out.endsWith(
        "## Repos\n\n" +
          "- `acme-api` — folder `acme-api/` — [acme-api/CLAUDE.md](acme-api/CLAUDE.md)\n" +
          "- `acme-web` — folder `web/acme-web/` — " +
          "[web/acme-web/.claude/CLAUDE.md](web/acme-web/.claude/CLAUDE.md)\n" +
          "- `acme-docs` — folder `acme-docs/` — no CLAUDE.md yet\n",
      ),
      out,
    );
    assert.doesNotMatch(out, /\{\{/);
    const seeded = logs.filter((l) => l.includes("seeded CLAUDE.md"));
    assert.equal(seeded.length, 1);
    assert.doesNotMatch(seeded[0] ?? "", /placeholders/);
  });
});

test("an existing workspace CLAUDE.md is kept byte for byte, also on a re-install", () => {
  withTmp((dir, logs) => {
    const own = "# ours\n{{keep me}}\n";
    const target = prepareWorkspace(dir, own);
    assert.equal(readFileSync(path.join(target, "CLAUDE.md"), "utf8"), own);
    const frameworkDir = path.join(dir, "fw");
    const DOMAIN = /** @type {import("../core/domain-resolver.js").DomainDescriptor} */ (
      /** @type {unknown} */ ({
        label: "Acme",
        materializeIntoProject: false,
        engine: { projectFile: ".xenomoon/workspace.json" },
      })
    );
    prepareProject({ target, domainName: "acme", DOMAIN, waysOfWorking: null, frameworkDir });
    assert.equal(readFileSync(path.join(target, "CLAUDE.md"), "utf8"), own);
    const kept = logs.filter((l) => l.includes("already has a CLAUDE.md"));
    assert.equal(kept.length, 2);
    for (const l of kept)
      assert.match(l, /kept it; the onboarding will propose the workspace change/);
    assert.equal(logs.filter((l) => l.includes("seeded CLAUDE.md")).length, 0);
  });
});

test("the workspace template carries no command placeholder and only the name token", () => {
  const tpl = readFileSync(COGHATCH_TEMPLATE, "utf8");
  assert.deepEqual([...new Set(tpl.match(/\{\{[^}]*\}\}/g))], ["{{WORKSPACE_NAME}}"]);
  assert.doesNotMatch(tpl, /^- (Gate|Dev \/ run|Local proof):/m);
});

test("a new project gets project.md in the internal library, no flat business-rules.md and no client library", () => {
  withTmp((dir) => {
    seedProjectLibrary(dir);
    assert.deepEqual(readdirSync(path.join(dir, ".claude", "library")), ["project.md"]);
    assert.match(
      readFileSync(path.join(dir, ".claude", "library", "project.md"), "utf8"),
      /^# Project details\n/,
    );
    assert.equal(existsSync(path.join(dir, "docs", "library")), false);
  });
});

// #203: a domain that ships templates/weekly-health.yml seeds the workflow and the script copy.
const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const WF = path.join(".github", "workflows", "weekly-health.yml");
const SCRIPT = path.join(".github", "scripts", "weekly-health.mjs");

test("a webapp project gets the weekly workflow and the script copy from the one source", () => {
  withTmp((dir) => {
    const DOMAIN = /** @type {import("../core/domain-resolver.js").DomainDescriptor} */ (
      /** @type {unknown} */ ({
        label: "Webapp",
        materializeIntoProject: false,
        engine: { projectFile: "package.json" },
      })
    );
    prepareProject({
      target: dir,
      domainName: "webapp",
      DOMAIN,
      waysOfWorking: null,
      frameworkDir: REPO_ROOT,
    });
    const tpl = path.join(REPO_ROOT, "domains", "webapp", "templates", "weekly-health.yml");
    assert.equal(readFileSync(path.join(dir, WF), "utf8"), readFileSync(tpl, "utf8"));
    const src = path.join(REPO_ROOT, "ui", "server", "cli", "weekly-health.js");
    assert.equal(readFileSync(path.join(dir, SCRIPT), "utf8"), readFileSync(src, "utf8"));
    assert.match(
      readFileSync(path.join(dir, WF), "utf8"),
      /node \.github\/scripts\/weekly-health\.mjs/,
    );
  });
});

test("an existing repo gets no loose weekly files, only a line when the check is not in git", () => {
  /** @param {string} tree @returns {import("../../lib/framework-remote.js").GitRunner} */
  const git = (tree) => (_dir, args) =>
    args[0] === "rev-parse" ? { status: 0, stdout: "abc\n" } : { status: 0, stdout: tree };
  withTmp((dir, logs) => {
    seedWeeklyHealth(dir, "webapp", REPO_ROOT, git(".github/workflows/weekly-health.yml\n"));
    assert.equal(existsSync(path.join(dir, ".github")), false);
    assert.equal(logs.length, 1);
    assert.match(logs[0] ?? "", /has no weekly health check in git .*no loose copies written/);
  });
  withTmp((dir, logs) => {
    seedWeeklyHealth(dir, "webapp", REPO_ROOT, git(`${WF}\n${SCRIPT}\n`.replaceAll(path.sep, "/")));
    assert.equal(existsSync(path.join(dir, ".github")), false);
    assert.deepEqual(logs, []);
  });
});

test("existing weekly files are never overwritten, and a domain without the template seeds none", () => {
  withTmp((dir, logs) => {
    mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true });
    writeFileSync(path.join(dir, WF), "own\n");
    seedWeeklyHealth(dir, "webapp", REPO_ROOT);
    assert.equal(readFileSync(path.join(dir, WF), "utf8"), "own\n");
    assert.ok(existsSync(path.join(dir, SCRIPT)));
    writeFileSync(path.join(dir, SCRIPT), "own script\n");
    seedWeeklyHealth(dir, "webapp", REPO_ROOT);
    assert.equal(readFileSync(path.join(dir, SCRIPT), "utf8"), "own script\n");
    assert.equal(logs.filter((l) => l.includes("already exists — kept it.")).length, 3);
  });
  withTmp((dir) => {
    seedWeeklyHealth(dir, "coghatch", REPO_ROOT);
    assert.equal(existsSync(path.join(dir, ".github")), false);
  });
});

test("an existing project library is kept byte for byte, a flat business-rules.md included", () => {
  withTmp((dir) => {
    const lib = path.join(dir, ".claude", "library");
    mkdirSync(lib, { recursive: true });
    writeFileSync(path.join(lib, "project.md"), "own project text\n");
    writeFileSync(path.join(lib, "business-rules.md"), "own rules\n");
    seedProjectLibrary(dir);
    assert.deepEqual(readdirSync(lib).sort(), ["business-rules.md", "project.md"]);
    assert.equal(readFileSync(path.join(lib, "project.md"), "utf8"), "own project text\n");
    assert.equal(readFileSync(path.join(lib, "business-rules.md"), "utf8"), "own rules\n");
  });
});
