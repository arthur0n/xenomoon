// Keep the README's "Skills" / "Agents" / "Domains" badges, the marketplace tags AND
// FEATURES.md's catalog in sync with what the framework actually ships — the xenomoon
// plugin + the domains/ catalog (the single sources of truth). Counts skill folders and
// agent files in plugin/, discovers the installable packs (domains/*/domain.json),
// rewrites the badges in README.md, the `tags` in .claude-plugin/marketplace.json and
// the "## Agents (N)" / "## Skills (N)" headings in FEATURES.md, cross-checks every
// backticked name in the FEATURES.md Agents section against plugin/agents/ (both
// directions: ghosts and missing), and re-stages what changed. Wired into
// .husky/pre-commit so none of it can drift. Run manually with: npm run badges
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseJSON } from "../../lib/json.js";
import { frameworkPluginDir } from "../core/project-domain.js";

// Deliberately NOT imported from core/config.js: config resolves the active domain at
// import time and THROWS on an unbound framework — but badges must stay committable on
// the unbound trunk (this runs in pre-commit). The two paths are derivable locally.
const FRAMEWORK_DIR = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "..");
const FRAMEWORK_PLUGIN_DIR = frameworkPluginDir(FRAMEWORK_DIR);

/** Count what the repo SHIPS — i.e. what git tracks — never what happens to be on disk.
 * A clone with a domain pack installed carries the pack's agents/skills in plugin/ as
 * untracked install output; counting the filesystem published one machine's install state
 * (Skills 20 / Agents 7 for a trunk that ships 13 / 5, twice in one day — the second time
 * silently reverting a commit that had just corrected it).
 *
 * `git ls-files` is the authority. Outside a git checkout (a tarball install, a fresh
 * `forge new` before `git init`) there is nothing to publish badges from, so fall back to
 * the filesystem read rather than failing the pre-commit hook.
 * @param {string} sub plugin-relative dir, e.g. "skills"
 * @param {(name: string) => boolean} keep filter over the first path segment under `sub`
 * @returns {number | null} */
function countTracked(sub, keep) {
  try {
    const out = execFileSync("git", ["ls-files", "-z", `plugin/${sub}`], {
      cwd: FRAMEWORK_DIR,
      encoding: "utf8",
    });
    const entries = new Set(
      out
        .split("\0")
        .filter(Boolean)
        .map((f) => f.slice(`plugin/${sub}/`.length).split("/")[0] ?? "")
        .filter((name) => name && keep(name)),
    );
    if (entries.size) return entries.size;
  } catch {
    /* not a git checkout — fall through to the filesystem read */
  }
  return count(path.join(FRAMEWORK_PLUGIN_DIR, sub), () => true);
}

/** @param {string} dir @param {(d: import("node:fs").Dirent) => boolean} keep @returns {number | null} */
function count(dir, keep) {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter(keep).length;
  } catch {
    return null;
  }
}

/** Replace the count in both the alt text and the shields.io URL for one badge.
 * @param {string} text @param {string} label @param {number} n @returns {string} */
function setBadge(text, label, n) {
  const re = new RegExp(
    `(!\\[${label}: )\\d+(\\]\\(https://img\\.shields\\.io/badge/${label}-)\\d+`,
  );
  return text.replace(re, `$1${n}$2${n}`);
}

/** Rewrite the count in a FEATURES.md section heading, e.g. "## Agents (17)" → "## Agents (20)".
 * @param {string} text @param {string} label @param {number} n @returns {string} */
function setHeadingCount(text, label, n) {
  return text.replace(new RegExp(`^## ${label} \\(\\d+\\)$`, "m"), `## ${label} (${n})`);
}

/** Extract the "## Agents …" section body (heading to the next "## "). @param {string} text
 * @returns {string} */
function agentsSection(text) {
  const match = /^## Agents \(\d+\)\n([\s\S]*?)(?=^## )/m.exec(text);
  return match?.[1] ?? "";
}

/** The installable domain packs: dirs under domains/ carrying a domain.json, sorted.
 * @returns {string[]} */
function domainPacks() {
  try {
    return readdirSync(path.join(FRAMEWORK_DIR, "domains"), { withFileTypes: true })
      .filter(
        (d) =>
          d.isDirectory() && existsSync(path.join(FRAMEWORK_DIR, "domains", d.name, "domain.json")),
      )
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

/** Rewrite the Domains badge (alt text + shields message) with the pack names.
 * Shields.io wants literal dashes doubled and spaces as underscores.
 * @param {string} text @param {string[]} names @returns {string} */
function setDomainsBadge(text, names) {
  const label = names.length > 0 ? names.join(" · ") : "none";
  const message = (names.length > 0 ? names.join("_·_") : "none").replaceAll("-", "--");
  return text.replace(
    /(!\[Domains: )[^\]]+(\]\(https:\/\/img\.shields\.io\/badge\/Domains-).*?(-b08d57\))/,
    `$1${label}$2${message}$3`,
  );
}

const skills = countTracked("skills", (name) => !name.endsWith(".md")); // skill = a directory
const agents = countTracked("agents", (name) => name.endsWith(".md"));
if (skills === null || agents === null) {
  console.warn("update-badges: plugin/{skills,agents} not found — skipping.");
  process.exit(0);
}

/** @type {string[]} */
const staged = [];

const domains = domainPacks();

const readmePath = path.join(FRAMEWORK_DIR, "README.md");
const readmeBefore = readFileSync(readmePath, "utf8");
const readmeAfter = setDomainsBadge(
  setBadge(setBadge(readmeBefore, "Skills", skills), "Agents", agents),
  domains,
);
if (readmeAfter !== readmeBefore) {
  writeFileSync(readmePath, readmeAfter);
  staged.push(readmePath);
}

// Marketplace tags follow the domains/ catalog — the pack list IS the tag list, so a
// new pack (or a rename) lands in the marketplace metadata on the next commit.
const marketplacePath = path.join(FRAMEWORK_DIR, ".claude-plugin", "marketplace.json");
if (existsSync(marketplacePath)) {
  const marketplaceBefore = readFileSync(marketplacePath, "utf8");
  const marketplace = /** @type {{ plugins?: { tags?: string[] }[] }} */ (
    parseJSON(marketplaceBefore)
  );
  if (marketplace.plugins?.[0]) {
    marketplace.plugins[0].tags = ["agents", "skills", "framework", ...domains];
    const marketplaceAfter = `${JSON.stringify(marketplace, null, 2)}\n`;
    if (marketplaceAfter !== marketplaceBefore) {
      writeFileSync(marketplacePath, marketplaceAfter);
      staged.push(marketplacePath);
    }
  }
}

// FEATURES.md is an upstream catalog this fork deliberately does not carry (SEAMS.md
// "intentional divergences") — skip its sync + cross-check entirely when absent.
const featuresPath = path.join(FRAMEWORK_DIR, "FEATURES.md");
if (existsSync(featuresPath)) {
  const featuresBefore = readFileSync(featuresPath, "utf8");
  const featuresAfter = setHeadingCount(
    setHeadingCount(featuresBefore, "Skills", skills),
    "Agents",
    agents,
  );
  if (featuresAfter !== featuresBefore) {
    writeFileSync(featuresPath, featuresAfter);
    staged.push(featuresPath);
  }

  // Cross-check the FEATURES.md agent catalog against plugin/agents/ — both directions.
  // Only names that exist as agent files may be backticked in the section (ghosts), and
  // every agent file must appear in the section (missing).
  const agentFiles = readdirSync(path.join(FRAMEWORK_PLUGIN_DIR, "agents"), {
    withFileTypes: true,
  })
    .filter((d) => d.isFile() && d.name.endsWith(".md"))
    .map((d) => d.name.replace(/\.md$/, ""));
  const listed = new Set(
    [...agentsSection(featuresAfter).matchAll(/`([a-z0-9-]+)`/g)].map((m) => String(m[1])),
  );
  const ghosts = [...listed].filter(
    (name) => !agentFiles.includes(name) && !name.startsWith("xenomoon"),
  );
  const missing = agentFiles.filter((name) => !listed.has(name));
  if (ghosts.length > 0 || missing.length > 0) {
    if (ghosts.length > 0)
      console.error(`update-badges: FEATURES.md lists unknown agents: ${ghosts.join(", ")}`);
    if (missing.length > 0)
      console.error(`update-badges: FEATURES.md is missing agents: ${missing.join(", ")}`);
    process.exit(1);
  }
}

if (staged.length === 0) {
  console.log(
    `update-badges: already current (Skills: ${skills}, Agents: ${agents}, Domains: ${domains.join(", ") || "none"}).`,
  );
  process.exit(0);
}

execFileSync("git", ["add", ...staged], { stdio: "ignore" });
console.log(
  `update-badges: ${staged.map((p) => path.basename(p)).join(" + ")} updated → Skills: ${skills}, Agents: ${agents}, Domains: ${domains.join(", ") || "none"} (re-staged).`,
);
