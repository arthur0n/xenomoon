// Per-project preparation for `forge new` (ui/server/cli/new.js), moved out of new.js unchanged
// (#65): `npm run install-project` (new.js) prepares every project added to an install through
// it. Two entry points, called by
// new.js at the same two points the code ran before, so the order of effects relative to
// setup.js, materialize, doctor and the integration prompts is unchanged:
//   - prepareProject       — steps 0 to 1d (target + lock, starter, ignores, CLAUDE.md, library
//                            project file, way of working), before setup.js;
//   - seedProjectSettings  — step 6 (first-boot flag + policy block), after the integrations.
// No readline, no questionnaire, no process.exit here: new.js keeps every decision and exit.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  cpSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseJSON } from "../../lib/json.js";
import {
  writeProjectLock,
  resolveProjectTemplate,
  PROJECT_LOCK_FILE,
} from "../core/domain-resolver.js";
import { ensureIgnores, ensurePrettierIgnore } from "../core/project-side.js";
import { listInstallFiles } from "../../lib/own-folder-changes.js";
import { internalLibraryRoot, PROJECT_FILE } from "../features/library/project-library.js";
import {
  hasProjectSetting,
  readGithubSettings,
  readProjectSetting,
  writeProjectSettings,
} from "../../lib/project-settings.js";
import { readWaysOfWorking, writeWaysOfWorking } from "../../lib/ways-of-working.js";
import { loadWorkspace } from "../../lib/workspace.js";
import { SPEND_ANSWERED_KEY } from "../../lib/spend-answer.js";
import { runGit } from "../../lib/framework-remote.js";
import { WEEKLY_FILES } from "./weekly-health.js";

/** @typedef {import("../../lib/framework-remote.js").GitRunner} GitRunner */

/** Template placeholders that stand for the project's name (a pack may call it a workspace). */
const PROJECT_NAME_PLACEHOLDERS = ["{{PROJECT_NAME}}", "{{WORKSPACE_NAME}}"];

/**
 * Fill every project-name placeholder of a CLAUDE.md template; the other `{{…}}` stay for the human.
 * @param {string} template
 * @param {string} projectName
 * @returns {string}
 */
export function fillProjectName(template, projectName) {
  return PROJECT_NAME_PLACEHOLDERS.reduce((t, ph) => t.replaceAll(ph, projectName), template);
}

/**
 * One `## Repos` line for a workspace child: its name, its folder, and a relative link to its own
 * CLAUDE.md (`<repo>/CLAUDE.md`, else `<repo>/.claude/CLAUDE.md`), or "no CLAUDE.md yet".
 * @param {string} root @param {{ name: string, path: string, dir: string }} repo
 * @returns {string}
 */
function repoLine(root, repo) {
  const own = [path.join(repo.dir, "CLAUDE.md"), path.join(repo.dir, ".claude", "CLAUDE.md")].find(
    (f) => existsSync(f),
  );
  const rel = (/** @type {string} */ p) => path.relative(root, p).split(path.sep).join("/");
  const link = own ? `[${rel(own)}](${rel(own)})` : "no CLAUDE.md yet";
  return `- \`${repo.name}\` — folder \`${rel(repo.dir)}/\` — ${link}`;
}

/**
 * The project's name: its package.json `name`, else the folder name.
 * @param {string} target @returns {string}
 */
function projectNameOf(target) {
  try {
    const pkg = /** @type {{ name?: unknown }} */ (
      parseJSON(readFileSync(path.join(target, "package.json"), "utf8"))
    );
    if (typeof pkg.name === "string" && pkg.name) return pkg.name;
  } catch {
    /* no/invalid package.json — keep the folder name */
  }
  return path.basename(target);
}

/**
 * Step 1b: seed a CLAUDE.md "project facts" template the orchestrator + agents treat as
 * authoritative — the active domain's own template if the pack ships one, else the CORE neutral
 * baseline. Written ONLY when the project has none: an existing CLAUDE.md (yours, or one a starter
 * shipped) is never overwritten, and a project whose rules file is `.claude/CLAUDE.md` (Claude Code
 * loads it as project memory too) gets no root one. For a workspace parent (`.xenomoon/workspace.json`) the template's
 * fixed lines get one line per repo linking that repo's own CLAUDE.md (#151). This is the
 * project's OWN committed doc, not framework working-state — so it is intentionally NOT gitignored.
 * @param {string} target @param {string} domainName @param {string} frameworkDir
 * @returns {void}
 */
function seedClaudeMd(target, domainName, frameworkDir) {
  const claudeMd = path.join(target, "CLAUDE.md");
  const ws = loadWorkspace(target);
  if (existsSync(claudeMd)) {
    console.log(
      ws
        ? `new: ${target} already has a CLAUDE.md — kept it; the onboarding will propose the workspace change.`
        : `new: ${target} already has a CLAUDE.md — leaving it untouched.`,
    );
    return;
  }
  // Only a regular file is a rules file: a folder at that path is not, and the root one is seeded.
  if (statSync(path.join(target, ".claude", "CLAUDE.md"), { throwIfNoEntry: false })?.isFile()) {
    console.log(
      `new: ${target} already has its rules file at .claude/CLAUDE.md — kept it; no root CLAUDE.md written.`,
    );
    return;
  }
  const templatePath = resolveProjectTemplate(domainName, frameworkDir);
  if (!templatePath) return;
  let text = fillProjectName(readFileSync(templatePath, "utf8"), projectNameOf(target));
  if (ws) text = `${text.trimEnd()}\n\n${ws.repos.map((r) => repoLine(target, r)).join("\n")}\n`;
  writeFileSync(claudeMd, text);
  const hint = text.includes("{{") ? " (fill in the {{…}} placeholders)" : "";
  console.log(`new: seeded CLAUDE.md project-facts template${hint} → ${claudeMd}`);
}

/**
 * Steps 0 to 1d of `forge new` for one project.
 * @param {{
 *   target: string,
 *   domainName: string,
 *   DOMAIN: import("../core/domain-resolver.js").DomainDescriptor,
 *   waysOfWorking: import("../../lib/ways-of-working.js").WaysOfWorking | null,
 *   frameworkDir: string,
 * }} opts
 * @returns {void}
 */
export function prepareProject({ target, domainName, DOMAIN, waysOfWorking, frameworkDir }) {
  // 0. Ensure the target exists. How the binding is remembered depends on the domain:
  //    - materialize domains (the kind a binary-backed engine needs; a deferred seam) write a
  //      project-owned lock, committed so it travels with the project (the
  //      child steps also resolve it via the XENOMOON_DOMAIN env new.js sets before this call).
  //    - every other domain stays OUT of the project entirely — the binding lives in the framework's
  //      own .xenomoon.json (domain persisted in step 2b), so the project is never touched.
  mkdirSync(target, { recursive: true });
  if (DOMAIN.materializeIntoProject) {
    writeProjectLock(target, domainName);
    console.log(`new: locked ${target} to domain "${domainName}" (${PROJECT_LOCK_FILE}).`);
  } else {
    console.log(
      `new: domain "${domainName}" writes no domain lock into ${target} — the domain is remembered in the framework's .xenomoon.json.`,
    );
  }

  // 1. Scaffold the domain's starter into an empty/new target — ONLY if the domain ships one. An
  //    existing project (marker present) or a starterless domain is wired in place, never overwritten.
  const marker = path.join(target, DOMAIN.engine.projectFile);
  if (existsSync(marker)) {
    console.log(`new: ${target} already has a ${DOMAIN.engine.projectFile} — wiring it in place.`);
  } else if (DOMAIN.starter) {
    cpSync(path.join(frameworkDir, DOMAIN.starter), target, { recursive: true });
    console.log(`new: scaffolded ${DOMAIN.label} starter → ${target}`);
  } else {
    console.log(
      `new: ${target} has no ${DOMAIN.engine.projectFile} and the ${DOMAIN.label} domain ships no ` +
        `starter — installing into it as-is (bring your own project).`,
    );
  }
  // Always — every domain writes <project>/.xenomoon/ state, so it must be gitignored even for a
  // non-materialize (install-in-place) domain like webapp.
  // The install also ignores the internal library (#334); a server start does not.
  const ignored = ensureIgnores(target, DOMAIN.materializeIntoProject, true);
  // A project formatted by Prettier skips the tool-written library records.
  const prettier = ensurePrettierIgnore(target);

  // 1b. Seed CLAUDE.md, create-only (seedClaudeMd).
  const hadClaude = existsSync(path.join(target, "CLAUDE.md"));
  seedClaudeMd(target, domainName, frameworkDir);
  // The install's own files of the repo's own folder go on the list the next real issue takes (#334).
  // A list that cannot be saved stops the install with the reason.
  const listed = listInstallFiles(target, [
    ...(ignored ? [".gitignore"] : []),
    ...(prettier ? [".prettierignore"] : []),
    ...(!hadClaude && existsSync(path.join(target, "CLAUDE.md")) ? ["CLAUDE.md"] : []),
  ]);
  if (!listed)
    throw new Error(
      `new: the install's files could not be listed in ${target}/.xenomoon/own-folder-changes.json (another process holds it); run the install again.`,
    );

  // 1c. Seed the project library (seedProjectLibrary).
  seedProjectLibrary(target);

  // 1c'. Seed the weekly health workflow + its script, when the domain ships one (#203).
  seedWeeklyHealth(target, domainName, frameworkDir);

  // 1d. Record the way of working project-side (the waysOfWorking block of
  //     .xenomoon/settings.json), through its one writer. Create-only: an existing valid block
  //     IS the owner's current choice and is kept.
  recordWaysOfWorking(target, waysOfWorking);
}

/**
 * Seed the project library (#76): the internal part gets `project.md`, the one plain file the
 * CLAUDE.md index points at; business rules are records now, so no flat `business-rules.md` is
 * seeded. The client part (`docs/library`) gets nothing: git keeps no empty folder and the
 * library tool creates the kind folders with the first record. Create-only: an existing file
 * (a flat `business-rules.md` included) is kept as it is.
 * @param {string} target
 * @returns {void}
 */
export function seedProjectLibrary(target) {
  const p = path.join(internalLibraryRoot(target), PROJECT_FILE);
  if (existsSync(p)) return;
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(
    p,
    "# Project details\n\n" +
      "Extended project details too long for a CLAUDE.md one-liner — infra notes, service\n" +
      "map, environment quirks. Keep CLAUDE.md as the index; put the content here.\n",
  );
  console.log(`new: seeded project library stub → ${p}`);
}

/**
 * Seed the weekly health report (#203) when the domain ships `templates/weekly-health.yml`: the
 * workflow goes to `.github/workflows/weekly-health.yml` and a copy of the one script source,
 * `ui/server/cli/weekly-health.js`, to `.github/scripts/weekly-health.mjs`. Create-only, file by
 * file: an existing file is kept as it is. Only a project with no commit yet gets the files (they
 * go in with its first commit); an existing repo gets no loose files that nothing commits (#258),
 * only a line when the check is not in its checked-out commit.
 * @param {string} target @param {string} domainName @param {string} frameworkDir
 * @param {GitRunner} [run]
 * @returns {void}
 */
export function seedWeeklyHealth(target, domainName, frameworkDir, run = runGit) {
  const workflow = path.join(frameworkDir, "domains", domainName, "templates", "weekly-health.yml");
  if (!existsSync(workflow)) return;
  if (run(target, ["rev-parse", "--verify", "--quiet", "HEAD"]).status === 0) {
    const tree = run(target, ["ls-tree", "--name-only", "HEAD", "--", ...WEEKLY_FILES]);
    const found = tree.stdout.split("\n").map((l) => l.trim());
    if (!WEEKLY_FILES.every((f) => found.includes(f)))
      console.log(
        `new: ${target} has no weekly health check in git (${WEEKLY_FILES.join(", ")}): ` +
          "no loose copies written; add both through the project's own change.",
      );
    return;
  }
  /** @type {[string, string][]} */
  const pairs = [
    [workflow, path.join(target, ...WEEKLY_FILES[0].split("/"))],
    [
      path.join(frameworkDir, "ui", "server", "cli", "weekly-health.js"),
      path.join(target, ...WEEKLY_FILES[1].split("/")),
    ],
  ];
  for (const [from, to] of pairs) {
    if (existsSync(to)) {
      console.log(`new: ${to} already exists — kept it.`);
      continue;
    }
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(from, to);
    console.log(`new: seeded weekly health → ${to}`);
  }
}

/**
 * Write the block unless the project already records a valid one; every outcome is printed,
 * except no block to write (new.js prints that one line).
 * @param {string} target
 * @param {import("../../lib/ways-of-working.js").WaysOfWorking | null} ways
 * @returns {void}
 */
export function recordWaysOfWorking(target, ways) {
  const existing = readWaysOfWorking(target);
  if (existing) {
    console.log(
      `new: ${target} already records its way of working (${existing.way}) — keeping it.`,
    );
  } else if (!ways) {
    // Nothing to write: new.js already printed the one "not recorded" line (no terminal).
  } else if (writeWaysOfWorking(target, ways)) {
    console.log(
      `new: way of working "${ways.way}", main \`${ways.main}\`, go live "${ways.goLive}" → ${target}/.xenomoon/settings.json`,
    );
  } else {
    console.warn(
      `new: way of working could not be written to ${target}/.xenomoon/settings.json — the first session asks.`,
    );
  }
}

/** The install flags of the `github` block, by key, with a valid example each. */
const GITHUB_FLAGS = {
  user: ["--github-user", "--github-user=acme-bot"],
  commitEmail: ["--github-commit-email", "--github-commit-email=dev@example.invalid"],
  issuesRepo: ["--github-issues-repo", "--github-issues-repo=acme-co/acme-issues"],
  noAgentPush: ["--no-agent-push", "--no-agent-push"],
};

/** Why both required github flags are needed (#280): any github block installs its user's token
 * (ui/server/core/gh-token.js) and the settings reader refuses a block without both keys. */
const GITHUB_WHY =
  "Both are needed: together they set the account the project works as (the gh user and the commit email).";

/** Why a github flag set without both required flags is refused.
 * @param {string | null} user @param {string | null} commitEmail @param {string | null} issuesRepo
 * @returns {string} */
function githubComboError(user, commitEmail, issuesRepo) {
  const both = `${GITHUB_FLAGS.user[1]} ${GITHUB_FLAGS.commitEmail[1]}`;
  if (user !== null || commitEmail !== null)
    return `--github-user and --github-commit-email go together, e.g. ${both}. ${GITHUB_WHY}`;
  const flag = issuesRepo !== null ? GITHUB_FLAGS.issuesRepo[0] : GITHUB_FLAGS.noAgentPush[0];
  return `${flag} needs --github-user and --github-commit-email, e.g. ${both}. ${GITHUB_WHY}`;
}

/**
 * The `github` block the install flags ask for, checked by readGithubSettings itself (the rules
 * are not exported, so the candidate is read back from a throwaway settings file). Pure for the
 * project and the install: only a temp dir is written, and removed. `block` is null without flags.
 * @param {{ user: string | null, commitEmail: string | null, issuesRepo: string | null, noAgentPush: boolean }} flags
 * @returns {{ block: Record<string, unknown> | null, error: string | null }}
 */
export function githubBlockFromFlags({ user, commitEmail, issuesRepo, noAgentPush }) {
  if (user === null && commitEmail === null && issuesRepo === null && !noAgentPush)
    return { block: null, error: null };
  if (user === null || commitEmail === null)
    return { block: null, error: githubComboError(user, commitEmail, issuesRepo) };
  /** @type {Record<string, unknown>} */
  const block = { user, commitEmail };
  if (issuesRepo !== null) block.issuesRepo = issuesRepo;
  if (noAgentPush) block.noAgentPush = true;
  const dir = mkdtempSync(path.join(tmpdir(), "xm-github-flags-"));
  try {
    mkdirSync(path.join(dir, ".xenomoon"));
    writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ github: block }));
    readGithubSettings(dir);
    return { block, error: null };
  } catch (e) {
    const m = /"github\.(\w+)" is invalid; expected (.*)$/.exec(
      String(e instanceof Error ? e.message : e),
    );
    const [flag, example] = GITHUB_FLAGS[/** @type {keyof typeof GITHUB_FLAGS} */ (m?.[1])] ?? [];
    if (!m || !flag) throw e;
    return { block: null, error: `${flag} is invalid: expected ${m[2]}, e.g. ${example}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The lines to print when the project already has a `github` block and the flags asked for one:
 * the block is kept, and each key that differs is named with both values (no secret in it).
 * @param {string} target @param {unknown} existing @param {Record<string, unknown>} block
 * @returns {string}
 */
function keptGithubLine(target, existing, block) {
  const own =
    existing && typeof existing === "object"
      ? /** @type {Record<string, unknown>} */ (existing)
      : {};
  const diff = Object.keys(GITHUB_FLAGS)
    .filter((k) => JSON.stringify(own[k]) !== JSON.stringify(block[k]))
    .map(
      (k) =>
        `${k} (kept ${JSON.stringify(own[k]) ?? "absent"}, flag ${JSON.stringify(block[k]) ?? "absent"})`,
    );
  return (
    `new: ${target} already has a github block — kept it, the flags are not applied` +
    (diff.length ? `; differs in: ${diff.join(", ")}.` : " (same values).")
  );
}

/**
 * Step 6 of `forge new` for one project: the first-boot flag + the policy block, create-only,
 * and the `github` block when the install flags gave one (create-only too).
 * `spendAnswered`: the date the owner answered the paid-commands question in the terminal (#259),
 * written as `policy.spendPatternsAnswered` so the question is not asked again; absent when it
 * was not asked.
 * @param {{ target: string, hasPolicyBlock: boolean, spendPatterns: string[], spendAnswered?: string, github?: Record<string, unknown> | null }} opts
 * @returns {void}
 */
export function seedProjectSettings({
  target,
  hasPolicyBlock,
  spendPatterns,
  spendAnswered,
  github = null,
}) {
  // 6. First-boot flag: the SERVER kicks off onboarding in the first UI session (the session
  //    has the plugin loaded, so the command exists with full tooling — forms + board). Only
  //    set on a fresh install; a re-install of an already-onboarded project keeps its flag.
  //    Both live in the PROJECT's .xenomoon/settings.json (#84), never the install's .xenomoon.json.
  //    The consequential-action policy block is seeded here too, create-only: the knobs exist
  //    whether or not this writes them (normalizeActionPolicy defaults every absent key to "ask"),
  //    but an invisible knob is an undiscoverable one — the 2026-08 live test parked for days on
  //    gates whose `allow` opt-in nothing had ever surfaced. Only the literal "allow" allows; `ask`
  //    prompts a human, and an AUTONOMOUS run cannot answer a prompt, so a goal that orders a
  //    deploy-reaching push/merge (or an unattended Codex review) needs its key set to "allow".
  {
    /** @type {Record<string, unknown>} */
    const seed = {};
    if (!hasProjectSetting(target, "onboarded")) seed.onboarded = false;
    if (!hasPolicyBlock)
      seed.policy = {
        push: "ask",
        merge: "ask",
        dependencies: "ask",
        branchCreate: "ask",
        spend: "ask",
        spendPatterns,
        ...(spendAnswered ? { [SPEND_ANSWERED_KEY]: spendAnswered } : {}),
        codexReview: "ask",
      };
    if (github && hasProjectSetting(target, "github"))
      console.log(keptGithubLine(target, readProjectSetting(target, "github"), github));
    else if (github) seed.github = github;
    const wrote = Object.keys(seed).length > 0 && writeProjectSettings(target, seed);
    if (wrote && seed.github)
      console.log(
        `new: github block (user ${String(github?.user)}) → ${target}/.xenomoon/settings.json`,
      );
  }
}
