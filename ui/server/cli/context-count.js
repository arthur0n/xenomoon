// context-count.js — read-only: the texts the framework gives a session of a domain, in words.
//
//   node ui/server/cli/context-count.js [--domain=<name>] [--repeats] [--words] [--json]
//   node ui/server/cli/context-count.js --check [--domain=<name>]     (npm run check:context-budget)
//
// The list comes from the code that loads the texts, so a new text is counted with no edit here:
//   spine + domain text   the two files getOrchestratorPrompt() joins (core/config.js)
//   blocks                every `get*Block` export of core/config.js, and every ui/*-block.md file;
//                         a block is "at start" when orchestratorAppend() (core/session.js) holds it;
//                         text that function adds outside a block is its own row
//   agents, skills        the .md files of the framework's plugin folder and of the domain's
//   tool descriptions     the tools registered by buildUiServer() (mcp-tools/ui-server.js)
// "At start" = in the main session's context when it opens. An agent's prompt goes to that agent
// only, a deferred tool's description arrives with a tool search, and a skill whose `agents:` tag
// names neither `orchestrator` nor `all` is listed to the agents only.
// `--check` holds the spine, the domain texts, every block and the total at start under CEILINGS.
// The blocks are built for Codex and Hermes on, Kimi off, and a project with no settings file.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { availableDomains, loadDomain } from "../core/domain-resolver.js";
import { domainPluginDirOf, frameworkPluginDir } from "../core/plugin-dirs.js";
import { split } from "../features/skills/skill-registry.js";

/** The most words each always-loaded text may have, and each domain's texts at session start
 * together (so the agent, skill and tool descriptions are held too). A row is raised only in a reviewed commit.
 * @type {Readonly<Record<string, number>>} */
export const CEILINGS = Object.freeze({
  "ui/orchestrator-spine.md": 2450,
  "domains/webapp/orchestrator.md": 625,
  "domains/expoapp/orchestrator.md": 520,
  "domains/coghatch/orchestrator.md": 580,
  "domains/framework/orchestrator.md": 335,
  "ui/hermes-block.md": 950,
  "ui/codex-block.md": 1065,
  "ui/claude-reviewer-block.md": 220,
  "ui/kimi-block.md": 290,
  "ui/server/core/config.js getEconomicsBlock()": 175,
  "ui/server/core/config.js getIssuekitBlock()": 30,
  "ui/server/core/config.js getBranchModelBlock()": 195,
  "webapp at session start": 9200,
  "expoapp at session start": 9100,
  "coghatch at session start": 9150,
  "framework at session start": 8900,
});

const SPINE = "ui/orchestrator-spine.md";
const BLOCK_FILE = /-block\.md$/;
/** A sentence is a repeat from this many words on. */
const REPEAT_MIN = 8;
/** Counted in any letter case, whole words only. */
const WORDS = "plan verify safe production compatible robust standard architecture".split(" ");
/** Counted only when written in capitals. */
const CAPITALS = ["NEVER", "ALWAYS", "MUST", "IMPORTANT", "CRITICAL"];
const NOT_COUNTED =
  "not counted: tool parameter schemas, skill bodies, hook and tool output, the Codex plugin's own " +
  "texts, Claude Code's own prompt, the owner's and the project's instruction files, and the turns the " +
  "server sends as user messages (the Autonomous kickoff and check, the Pulse beat, the first message " +
  "with the sync hold, release notes or paid commands, the turn-end reminder).";

/** One text. `start`: in the main session's context when it opens; `when`: when it is loaded;
 * `capped`: `--check` wants a ceiling for it.
 * @typedef {{ id: string, text: string, start: boolean, when: string, capped?: boolean }} Source */
/** @typedef {{ sentence: string, sources: string[] }} Repeat */
/** @typedef {{ word: string, count: number, sources: { id: string, count: number }[] }} Emphasis */

/** @param {string} text @returns {number} */
export const countWords = (text) => text.split(/\s+/).filter(Boolean).length;

/** @param {string} root @param {string} rel */
const read = (root, rel) => readFileSync(path.join(root, rel), "utf8");

/** The `description:` of a frontmatter block, folded lines joined. @param {string} fm */
function descriptionOf(fm) {
  const m = fm.match(/^description:[ \t]*(?:[>|][+-]?(?=\s))?(.*(?:\n[ \t]+.*)*)/m);
  return (m?.[1] ?? "").trim().replace(/\s+/g, " ");
}

/** The agent files of one plugin folder: the description and the prompt.
 * @param {string} root @param {string} plugin @returns {Source[]} */
function agentSources(root, plugin) {
  const dir = path.join(plugin, "agents");
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => f.endsWith(".md"));
  return files.sort().flatMap((f) => {
    const id = path.relative(root, path.join(dir, f));
    const { fm, body } = split(readFileSync(path.join(dir, f), "utf8"));
    const text = `${path.basename(f, ".md")}: ${descriptionOf(fm)}`;
    return [
      { id: `${id} description`, text, start: true, when: "agent list" },
      { id: `${id} prompt`, text: body, start: false, when: "that agent only" },
    ];
  });
}

/** The skill names and descriptions of one plugin folder.
 * @param {string} root @param {string} plugin @returns {Source[]} */
function skillSources(root, plugin) {
  const dir = path.join(plugin, "skills");
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir).filter((n) => existsSync(path.join(dir, n, "SKILL.md")));
  return names.sort().map((n) => {
    const file = path.join(dir, n, "SKILL.md");
    const { fm } = split(readFileSync(file, "utf8"));
    const start = /^agents:.*\b(?:orchestrator|all)\b/m.test(fm);
    return {
      id: `${path.relative(root, file)} description`,
      text: `${n}: ${descriptionOf(fm)}`,
      start,
      when: start ? "skill list" : "skill list of the agents",
    };
  });
}

/** The texts read from files: the spine, the domain's text, agents, skills. An unknown domain
 * throws, with the available names. @param {string} root @param {string} domain @returns {Source[]} */
export function fileSources(root, domain) {
  const { orchestrator } = loadDomain(domain, root);
  const plugins = [frameworkPluginDir(root), domainPluginDirOf(root, domain)];
  return [
    { id: SPINE, text: read(root, SPINE), start: true, when: "always", capped: true },
    { id: orchestrator, text: read(root, orchestrator), start: true, when: "always", capped: true },
    ...plugins.flatMap((p) => agentSources(root, p)),
    ...plugins.flatMap((p) => skillSources(root, p)),
  ];
}

/** `getClaudeReviewerBlock` → `ui/claude-reviewer-block.md`. @param {string} getter */
const blockFile = (getter) =>
  `ui/${getter
    .slice(3)
    .replace(/(?!^)([A-Z])/g, "-$1")
    .toLowerCase()}.md`;

/** @param {string} root @returns {string[]} */
const blockFiles = (root) =>
  readdirSync(path.join(root, "ui"))
    .filter((f) => BLOCK_FILE.test(f))
    .sort()
    .map((f) => `ui/${f}`);

/** What is left of the joined prompt when every known part is taken out: text nobody lists.
 * @param {string} whole @param {string[]} parts @returns {string} */
export const restOf = (whole, parts) =>
  parts.reduce((left, part) => (part ? left.replace(part, () => "") : left), whole).trim();

/** The blocks: each `get*Block` function of `config`, then each block file no function reads.
 * @param {Record<string, unknown>} config the exports of core/config.js
 * @param {string} append the joined prompt @param {string} root @returns {Source[]} */
export function blockSources(config, append, root) {
  const files = blockFiles(root);
  /** @type {Source[]} */
  const blocks = [];
  for (const [name, get] of Object.entries(config)) {
    if (!/^get\w+Block$/.test(name) || typeof get !== "function") continue;
    /** @type {() => string} */
    const block = /** @type {any} */ (get);
    const text = block();
    const file = blockFile(name);
    const start = append.includes(text);
    const id = files.includes(file) ? file : `ui/server/core/config.js ${name}()`;
    blocks.push({ id, text, start, when: start ? "block" : "block, by setting", capped: true });
  }
  for (const id of files.filter((f) => !blocks.some((b) => b.id === f)))
    blocks.push({ id, text: read(root, id), start: false, when: "no get*Block reads it", capped: true }); // prettier-ignore
  return blocks;
}

/** The texts only the code can give: the blocks and the tool descriptions. It imports the session
 * modules with a fixed environment and a project folder that does not exist; nothing is started or
 * written, and no setting of the install, the home folder or the caller changes a text.
 * @param {string} root the folder this script is in @param {string} domain @returns {Promise<Source[]>} */
async function codeSources(root, domain) {
  Object.assign(process.env, {
    GAME_DIR: path.join(tmpdir(), "xenomoon-context-count-no-project"),
    XENOMOON_DOMAIN: domain,
    CODEX_ENABLED: "true",
    HERMES_ENABLED: "true",
    KIMI_ENABLED: "false",
    CODEX_COMPANION: "codex-companion.mjs", // the block prints this path: the checkout's is any length
  });
  const config = await import("../core/config.js");
  const { orchestratorAppend } = await import("../core/session.js");
  const { buildUiServer } = await import("../mcp-tools/ui-server.js");

  const append = orchestratorAppend(true);
  const blocks = blockSources(config, append, root);
  const other = restOf(append, [config.getOrchestratorPrompt(), ...blocks.map((b) => b.text)]);
  if (other)
    blocks.push({ id: "ui/server/core/session.js orchestratorAppend()", text: other, start: true, when: "other text", capped: true }); // prettier-ignore

  const noop = () => undefined;
  const deps = {
    waitFor: noop,
    callers: [],
    send: noop,
    hermesPush: noop,
    disarm: noop,
    log: noop,
  };
  const server = /** @type {{ instance: unknown }} */ (
    buildUiServer(/** @type {any} */ (deps)) // the tools are only listed, never called
  );
  const tools =
    /** @type {{ _registeredTools: Record<string, { description?: string, _meta?: Record<string, unknown> }> }} */ (
      server.instance
    )._registeredTools;
  return [
    ...blocks,
    ...Object.entries(tools).map(([name, t]) => {
      const start = t._meta?.["anthropic/alwaysLoad"] === true;
      const when = start ? "tool, always loaded" : "tool, after a tool search";
      return { id: `mcp__ui__${name} description`, text: t.description ?? "", start, when };
    }),
  ];
}

/** Every counted text of one domain. @param {string} root @param {string} domain */
export async function collect(root, domain) {
  return [...fileSources(root, domain), ...(await codeSources(root, domain))];
}

/** @param {Source[]} sources @returns {{ start: number, all: number }} */
export function totals(sources) {
  const sum = (/** @type {Source[]} */ list) => list.reduce((n, s) => n + countWords(s.text), 0);
  return { start: sum(sources.filter((s) => s.start)), all: sum(sources) };
}

/** The sentences of a text, wrapped lines joined, marks and letter case removed.
 * @param {string} text @returns {string[]} */
function sentences(text) {
  return text
    .replace(/```.*?```/gs, (m) => `\n\n${m}\n\n`)
    .replace(/\n(?!\s*(?:[-*+]\s|\d+\.\s|#|\||\n))[ \t]*/g, " ")
    .split("\n")
    .flatMap((line) => line.split(/(?<=[.!?])\s+/))
    .map((s) =>
      s
        .toLowerCase()
        .replace(/^\s*(?:[-*+]|\d+\.)\s+/, "")
        .replace(/[`*_>#|[\]()"“”]/g, " ")
        .replace(/\s+/g, " ")
        .replace(/^[ .:;,—-]+|[ .:;,—-]+$/g, ""),
    );
}

/** The sentences of 8 or more words that are in two or more sources, most sources first.
 * @param {Source[]} sources @returns {Repeat[]} */
export function repeats(sources) {
  /** @type {Map<string, Set<string>>} */
  const seen = new Map();
  for (const { id, text } of sources)
    for (const s of sentences(text))
      if (countWords(s) >= REPEAT_MIN) seen.set(s, (seen.get(s) ?? new Set()).add(id));
  return [...seen]
    .filter(([, ids]) => ids.size > 1)
    .map(([sentence, ids]) => ({ sentence, sources: [...ids] }))
    .sort((a, b) => b.sources.length - a.sources.length || a.sentence.localeCompare(b.sentence));
}

/** How often each emphasis word is used, and where. @param {Source[]} sources @returns {Emphasis[]} */
export function emphasis(sources) {
  return [...WORDS, ...CAPITALS].map((word) => {
    const re = new RegExp(`\\b${word}\\b`, WORDS.includes(word) ? "gi" : "g");
    const hits = sources
      .map(({ id, text }) => ({ id, count: text.match(re)?.length ?? 0 }))
      .filter((h) => h.count > 0)
      .sort((a, b) => b.count - a.count);
    return { word, count: hits.reduce((n, h) => n + h.count, 0), sources: hits };
  });
}

/** The words `--check` holds for one domain: each capped text, and the total at session start.
 * @param {string} domain @param {Source[]} sources @returns {Record<string, number>} */
export function budgetWords(domain, sources) {
  /** @type {[string, number][]} */
  const capped = sources.filter((s) => s.capped).map((s) => [s.id, countWords(s.text)]);
  /** @type {Record<string, number>} */
  const words = Object.fromEntries(capped);
  words[`${domain} at session start`] = totals(sources).start;
  return words;
}

/** One line per text over its ceiling or without one.
 * @param {Record<string, number>} words @param {Readonly<Record<string, number>>} ceilings */
export function checkBudget(words, ceilings) {
  const how =
    "a ceiling is set or raised only by editing CEILINGS in ui/server/cli/context-count.js in a reviewed commit";
  return Object.entries(words).flatMap(([file, n]) => {
    const max = ceilings[file];
    if (max === undefined) return [`${file}: ${n} words, no ceiling. Add one; ${how}.`];
    return n > max ? [`${file}: ${n} words, ceiling ${max}. Shorten the text; ${how}.`] : [];
  });
}

/** @param {{ domain: string, sources: Source[] }[]} domains @returns {{ code: number, out: string }} */
function check(domains) {
  /** @type {Record<string, number>} */
  const words = {};
  for (const { domain, sources } of domains) Object.assign(words, budgetWords(domain, sources));
  const bad = checkBudget(words, CEILINGS);
  if (bad.length) return { code: 1, out: bad.join("\n") };
  const n = Object.keys(words).length;
  return { code: 0, out: `ok  context budget: ${n} texts and totals at or under their ceiling.` };
}

/** @param {string} domain @param {Source[]} sources @returns {string[]} */
function table(domain, sources) {
  const rows = sources.map((s) => ({ ...s, words: countWords(s.text) }));
  rows.sort((a, b) => Number(b.start) - Number(a.start) || b.words - a.words);
  const { start, all } = totals(sources);
  return [
    `${domain}: ${start} words at session start, ${all} in all`,
    ...rows.map(
      (r) =>
        `  ${String(r.words).padStart(5)}  ${r.start ? "start" : "later"}  ${r.id}  (${r.when})`,
    ),
    "",
  ];
}

/** @param {Repeat[]} list @returns {string[]} */
const repeatLines = (list) => [
  `repeats: ${list.length} sentences of ${REPEAT_MIN} or more words in two or more sources`,
  ...list.flatMap((r) => [`  "${r.sentence}"`, ...r.sources.map((s) => `      ${s}`)]),
  "",
];

/** @param {Emphasis[]} list @returns {string[]} */
const wordLines = (list) => [
  "words: uses in all counted texts, and the three texts with the most",
  ...list.map((e) => {
    const top = e.sources.slice(0, 3).map((s) => `${s.id} ${s.count}`);
    return `  ${e.word.padEnd(12)} ${String(e.count).padStart(4)}  ${top.join(", ")}`;
  }),
  "",
];

/** Run the command. @param {string[]} argv @param {string} root the framework folder
 * @returns {Promise<{ code: number, out: string }>} */
export async function run(argv, root) {
  try {
    const flag = /** @type {const} */ ({ type: "boolean", default: false });
    const { values } = parseArgs({
      args: argv,
      options: { domain: { type: "string" }, json: flag, repeats: flag, words: flag, check: flag },
    });
    const names =
      values.domain !== undefined ? [loadDomain(values.domain, root).name] : availableDomains(root);
    /** @type {{ domain: string, sources: Source[] }[]} */
    const domains = [];
    for (const domain of names) domains.push({ domain, sources: await collect(root, domain) });
    if (values.check) return check(domains);
    // A text two domains share is one source.
    const union = [...new Map(domains.flatMap((d) => d.sources).map((s) => [s.id, s])).values()];
    const again = values.repeats ? repeats(union) : null;
    const words = values.words ? emphasis(union) : null;
    if (values.json) {
      const out = {
        domains: domains.map(({ domain, sources }) => ({
          domain,
          ...totals(sources),
          sources: sources.map(({ id, text, start, when }) => ({ id, words: countWords(text), start, when })), // prettier-ignore
        })),
        ...(again && { repeats: again }),
        ...(words && { words }),
        notCounted: NOT_COUNTED,
      };
      return { code: 0, out: JSON.stringify(out, null, 2) };
    }
    const lines =
      again || words
        ? [...(again ? repeatLines(again) : []), ...(words ? wordLines(words) : [])]
        : domains.flatMap((d) => table(d.domain, d.sources));
    return { code: 0, out: [...lines, NOT_COUNTED].join("\n") };
  } catch (err) {
    return { code: 1, out: `context-count: ${/** @type {Error} */ (err).message}` };
  }
}

if (import.meta.main === true) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  // core/config.js reads a path argument of the process as the project folder: hand it none.
  const { code, out } = await run(process.argv.splice(2), root);
  (code ? console.error : console.log)(out);
  process.exitCode = code;
}
