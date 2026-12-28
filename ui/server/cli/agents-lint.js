// Agent model/effort policy guard — every agent .md (CORE `plugin/agents/` AND every domain pack
// `domains/*/plugin/agents/`; gen-skill-scope.js deliberately covers CORE only, so this check must
// walk the domain packs itself) is linted against the owner's standing model policy
// (plugin/docs/process/model-effort-policy.md):
//   FAIL — missing `effort`; unknown `model`; opus without effort: high; sonnet+high without an
//          `effort-justification:` note (sonnet is only for quick research or a precisely planned
//          activity — high effort on it needs a stated reason).
//   WARN — haiku above low (haiku = mechanical work); two+ agents sharing a model with no
//          `roster-justification:` note (same-model multiplicity needs parallel-execution or a
//          specialized-prompt case).
// It also fails on a text that orders a refused action (rules and patterns: lint-agent-text.js): a
// skill load or a file write the agent has no tool for, a raw `gh` label command in any agent or skill.
// Mirrors structure.check.js: bare-node; wired into `npm run validate`, pre-commit, and CI.
//   node ui/server/cli/agents-lint.js            # --check (default): exits 1 on any violation
//   node ui/server/cli/agents-lint.js --table    # advisory: print the roster table (docs/ROSTER.md)
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { frameworkPluginDir, domainPluginDirOf } from "../core/project-domain.js";
import { parseSkillsList } from "../features/skills/skill-registry.js";
import { findFileWrites, findRawLabels, findSkillLoads } from "./lint-agent-text.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const MODELS = new Set(["opus", "sonnet", "haiku"]);

/** @typedef {{ name: string, file: string, model: string, effort: string,
 *              effortJustified: boolean, rosterJustified: boolean, skills: string[], tools: string[], text: string }} AgentMeta */

/** The `agents` or `skills` dirs to scan: CORE plus every domain pack.
 * @param {"agents" | "skills"} kind @returns {string[]} */
function pluginDirs(kind) {
  const dirs = [path.join(frameworkPluginDir(ROOT), kind)];
  const domains = path.join(ROOT, "domains");
  if (existsSync(domains))
    for (const d of readdirSync(domains, { withFileTypes: true }))
      if (d.isDirectory()) dirs.push(path.join(domainPluginDirOf(ROOT, d.name), kind));
  return dirs.filter((d) => existsSync(d));
}

/** Parse one agent file's frontmatter + justification notes. @param {string} file @returns {AgentMeta | null} */
function readAgent(file) {
  const text = readFileSync(file, "utf8");
  const fm = text.match(/^---\n([\s\S]*?)\n---/)?.[1];
  if (!fm) return null;
  const field = (/** @type {string} */ k) =>
    fm.match(new RegExp(`^${k}:\\s*(\\S+)`, "m"))?.[1] ?? "";
  return {
    name: field("name") || path.basename(file, ".md"),
    file: path.relative(ROOT, file),
    model: field("model"),
    effort: field("effort"),
    effortJustified: /effort-justification:/.test(text),
    rosterJustified: /roster-justification:/.test(text),
    skills: parseSkillsList(fm),
    // No `tools:` line = the agent inherits every tool.
    tools: (fm.match(/^tools:\s*(.+)$/m)?.[1] ?? "Skill, Write").split(",").map((t) => t.trim()),
    // The frontmatter is blanked, not cut, so a hit's line is the file's line.
    text: text.replace(/^---\n[\s\S]*?\n---/, (m) => m.replace(/[^\n]/g, "")),
  };
}

/** The skill that holds the terse-output rule; every agent preloads it. */
const TERSE_SKILL = "caveman-forge";

/** @type {AgentMeta[]} */
const all = [];
for (const dir of pluginDirs("agents"))
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
    const a = readAgent(path.join(dir, f));
    if (a) all.push(a);
  }

/** @type {string[]} */ const errors = [];
/** @type {string[]} */ const warnings = [];

for (const a of all) {
  if (!a.model || !MODELS.has(a.model))
    errors.push(
      `${a.file}: model \`${a.model || "(missing)"}\` — must be one of ${[...MODELS].join("/")}`,
    );
  if (!a.effort)
    errors.push(`${a.file}: missing \`effort\` — every agent declares its effort explicitly`);
  if (a.model === "opus" && a.effort !== "high")
    errors.push(
      `${a.file}: opus must run effort: high (policy: opus = judgment work, never throttled)`,
    );
  if (a.model === "sonnet" && a.effort === "high" && !a.effortJustified)
    errors.push(
      `${a.file}: sonnet + effort: high needs an \`effort-justification:\` note ` +
        `(sonnet is for quick research or a precisely planned activity — say why high)`,
    );
  if (a.model === "haiku" && a.effort && a.effort !== "low")
    warnings.push(`${a.file}: haiku above effort: low — haiku is for mechanical, no-judgment work`);
  // The terse rule has one home, the preloaded skill: no agent file carries its own phrasing.
  if (!a.skills.includes(TERSE_SKILL))
    errors.push(`${a.file}: \`skills:\` must list \`${TERSE_SKILL}\`, the home of the terse rule`);
}

// Texts that order a refused action. A skill is read once per agent that preloads it.
/** @type {Map<string, { file: string, text: string }[]>} */
const skillTexts = new Map();
for (const dir of pluginDirs("skills"))
  for (const s of readdirSync(dir)) {
    const file = path.join(dir, s, "SKILL.md");
    if (!existsSync(file)) continue;
    const entry = { file: path.relative(ROOT, file), text: readFileSync(file, "utf8") };
    skillTexts.set(s, [...(skillTexts.get(s) ?? []), entry]);
  }
for (const a of all) {
  for (const h of findSkillLoads(a.text, a))
    errors.push(
      `${a.file}:${h.line}: orders a load of \`${h.what}\`, but the agent has no \`Skill\` tool and ` +
        `does not preload it — point to the skill's SKILL.md path instead`,
    );
  for (const t of [a, ...a.skills.flatMap((s) => skillTexts.get(s) ?? [])])
    for (const h of findFileWrites(t.text, a))
      errors.push(
        `${t.file}:${h.line}: orders \`${a.name}\` to write a file ("${h.what}"), but it has neither ` +
          `\`Write\` nor \`Edit\` — let it return the text as its final message`,
      );
}
for (const t of [...all, ...[...skillTexts.values()].flat()])
  for (const h of findRawLabels(t.text))
    errors.push(
      `${t.file}:${h.line}: raw label command ("${h.what}") — a hook refuses it; use ` +
        `\`issuekit patch <N> --add-label|--remove-label\``,
    );

// Same-model multiplicity: flag models carried by 2+ agents where any of them lacks a
// roster-justification (parallel execution or a specialized prompt substituting for skills).
/** @type {Map<string, AgentMeta[]>} */
const byModel = new Map();
for (const a of all) byModel.set(a.model, [...(byModel.get(a.model) ?? []), a]);
for (const [model, group] of byModel)
  if (group.length > 1)
    for (const a of group)
      if (!a.rosterJustified)
        warnings.push(
          `${a.file}: shares model \`${model}\` with ${group.length - 1} other agent(s) but has no ` +
            `\`roster-justification:\` note (justify: parallel execution, or a specialized prompt)`,
        );

if (process.argv.includes("--table")) {
  console.log("| agent | model | effort | file |");
  console.log("|---|---|---|---|");
  for (const a of [...all].sort((x, y) => x.file.localeCompare(y.file)))
    console.log(`| ${a.name} | ${a.model} | ${a.effort} | ${a.file} |`);
}

for (const w of warnings) console.warn(`⚠ agents-lint: ${w}`);
if (errors.length) {
  console.error(`✗ agents-lint: ${errors.length} policy violation(s):`);
  for (const e of errors) console.error(`    ${e}`);
  console.error("  Policy: plugin/docs/process/model-effort-policy.md · roster: docs/ROSTER.md");
  process.exit(1);
}
console.log(
  `ok  agents-lint: ${all.length} agents, model/effort policy satisfied` +
    (warnings.length ? ` (${warnings.length} warning(s) above)` : ""),
);
