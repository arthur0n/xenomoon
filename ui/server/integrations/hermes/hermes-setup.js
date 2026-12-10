// Guided one-shot Hermes setup — sets every value NON-INTERACTIVELY so you never get
// stuck in the `hermes setup` wizard. End to end:
//
//   1. install Hermes if it's missing (official installer, only after you say yes),
//   2. turn the local API server on in ~/.hermes/.env (API_SERVER_ENABLED + a key it
//      generates — the non-billable API_SERVER_KEY, see HERMES.md),
//   3. set the provider with `hermes config set` (a scalar — that command works for those),
//   4. restrict the toolset by editing config.yaml DIRECTLY (default: web, memory,
//      skills — NO terminal/file/code_execution/browser). `memory` + `skills` are Hermes' OWN
//      brain (its episodic memory + self-evolving skills, written to ~/.hermes/) — they let
//      Hermes get better at researching FOR us over time without ever touching the project or our
//      framework files (that needs terminal/file/code, which stay OFF). The API server runs as
//      platform `api_server` and its tools execute ON THIS MACHINE, so we constrain
//      `platform_toolsets.api_server` (the only key the bridge's path reads — not `cli`, not the
//      top-level `toolsets:`). `config set` can't write lists, so this is a direct YAML edit,
//   5. make sure the `web` toolset has a REAL search backend (a credentialed provider or
//      the free ddgs package) — without one the gateway still lists the tool, runs "succeed",
//      and the model answers from memory with uncited/fabricated prose,
//   6. read the file back and print the real values (no silent state),
//   7. strip any stale `mcp_servers.xenomoon` callback from older Xenomoon versions (the bridge no
//      longer uses an MCP callback — findings are READ from the runs API; see hermes-tool.js),
//   8. install the Xenomoon "partner" persona into ~/.hermes/SOUL.md (only if it's absent or
//      the stock template — a SOUL you've customized is never overwritten),
//   9. wire Xenomoon's .xenomoon.json and print the remaining manual steps.
//
// This script NEVER launches an interactive Hermes command (`hermes setup`, `hermes
// model`, `hermes tools`) — those are the wizards that trap you and won't let you
// uncheck tools. Nous Portal auth (a browser OAuth) is the one thing you run yourself;
// the script just tells you the non-wizard command for it (`hermes portal`).
//
// Usage: npm run hermes:setup                          guided (only prompt: install y/N)
//        npm run hermes:setup -- --yes                 assume yes (auto-install)
//        npm run hermes:setup -- --provider=anthropic --model=anthropic/claude-opus-4.6
//        npm run hermes:setup -- --toolsets=web,memory   override the allowlist
//        npm run hermes:setup -- --firecrawl-key=fc-…   seed the web search backend key
//        npm run hermes:setup -- --no-portal           don't print the Nous Portal note
//        npm run hermes:setup -- --port=8642 --key=secret
//        npm run hermes:setup -- --reset               UNDO the setup (test the flow from scratch)
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { parseJSON } from "../../../lib/json.js";
import { readInstallConfigStrict, updateInstallConfig } from "../../../lib/install-config.js";
import {
  saveHermesConfig,
  getHermesConfig,
  CONFIG_FILE,
  HERMES_DEFAULT_MODEL,
  PROJECT_DIR,
  DOMAIN,
  FRAMEWORK_DIR,
} from "../../core/config.js";
import { hermesHome, hermesEnv, hermesEnvPrefix, ensureProfile } from "./hermes-profile.js";
import { resolveInstallIdentity } from "../../cli/hermes-identity.js";
import { ensureWebBackend } from "./hermes-web-backend.js";

const argv = process.argv.slice(2);
/** @param {string} n @returns {boolean} */
const flag = (n) => argv.includes(`--${n}`);
/** @param {string} n @returns {string | undefined} */
const val = (n) =>
  argv
    .find((a) => a.startsWith(`--${n}=`))
    ?.split("=")
    .slice(1)
    .join("=");

const ASSUME_YES = flag("yes");
const RESET = flag("reset");
// An install file that exists but cannot be read ends the command before anything is written.
const STRICT = readInstallConfigStrict(FRAMEWORK_DIR);
if ("error" in STRICT) {
  console.error(`hermes:setup: ${STRICT.error}`);
  process.exit(1);
}
const SAVED_HERMES = getHermesConfig(); // per-INSTALL identity — rationale in hermes-profile.js
const { profile: PROFILE, port: PORT } = resolveInstallIdentity({
  flagProfile: val("profile"),
  flagPort: val("port"),
  saved: SAVED_HERMES,
  domain: DOMAIN.name ?? "default",
  projectDir: PROJECT_DIR,
  frameworkDir: FRAMEWORK_DIR,
});
const ENV_PREFIX = hermesEnvPrefix(PROFILE);
const HERMES_DIR = hermesHome(PROFILE) ?? path.join(homedir(), ".hermes");
const ENV_FILE = path.join(HERMES_DIR, ".env");
const SOUL_FILE = path.join(HERMES_DIR, "SOUL.md");
// The repo's source of truth for the "partner" persona, installed into <profile>/SOUL.md.
const SOUL_TEMPLATE = path.join(path.dirname(fileURLToPath(import.meta.url)), "hermes-soul.md");
const URL = `http://localhost:${PORT}`;
const INSTALL_CMD = "curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash";

// Defaults: Nous via Portal, and a worker toolset (research + self-improvement) that
// deliberately leaves out machine access. --model is optional: if omitted we set the provider
// only and let you pick the exact model with `hermes model` (the model id strings are provider-
// and version-specific, so we don't guess one for you). Override anything with a flag.
const PROVIDER = val("provider") ?? "nous";
const MODEL = val("model");
// SAFE DEFAULT: research + Hermes' OWN brain, no machine access. `web`/`search` research;
// `memory` + `skills` are Hermes' own episodic memory + self-evolving skills (written to
// ~/.hermes/ — NOT to the project or our framework), so Hermes gets better at researching for us
// across runs. The API path runs tools ON THIS MACHINE (gateway capabilities:
// tool_execution=server), so the things that could change the project/code —
// terminal/file/code_execution/browser — stay OFF by default. Widen with --toolsets
// (e.g. --toolsets=web,memory,skills,terminal,file) ONLY if you knowingly want that.
const TOOLSETS = val("toolsets") ?? "web,memory,skills";
const USE_PORTAL = (PROVIDER === "nous" || PROVIDER === "portal") && !flag("no-portal");

/** Ask a yes/no-ish question; with --yes, auto-answer "y".
 * @param {import("node:readline/promises").Interface} rl @param {string} q @returns {Promise<string>} */
async function ask(rl, q) {
  if (ASSUME_YES) return "y";
  return (await rl.question(q)).trim().toLowerCase();
}

/** @param {string} a @returns {boolean} */
const yes = (a) => a === "y" || a === "yes";

/** Is the global `hermes` command on PATH? @returns {boolean} */
function hermesInstalled() {
  return spawnSync("hermes", ["--version"], { stdio: "ignore" }).status === 0;
}

/** `hermes config set KEY VALUE` under the active profile, logging the outcome.
 * @param {string} key @param {string} value */
function configSet(key, value) {
  const ok =
    spawnSync("hermes", ["config", "set", key, value], {
      stdio: "ignore",
      env: hermesEnv(PROFILE),
    }).status === 0;
  console.log(`  ${ok ? "✓" : "✗"} ${key} = ${value}`);
  return ok;
}

/** Absolute path to the active profile's config.yaml (`hermes config path`), or null.
 * @returns {string | null} */
function configPath() {
  const r = spawnSync("hermes", ["config", "path"], {
    encoding: "utf8",
    env: hermesEnv(PROFILE),
  });
  const p = (r.stdout ?? "").trim();
  return p && existsSync(p) ? p : null;
}

/** Index of `  child:` under top-level `parent:`, or -1 (and the parent's index via `out`).
 * @param {string[]} lines @param {string} parent @param {string} child @param {{p:number}} out @returns {number} */
function findNested(lines, parent, child, out) {
  out.p = lines.findIndex((l) => l === `${parent}:`);
  if (out.p === -1) return -1;
  for (let c = out.p + 1; c < lines.length && !/^[a-zA-Z]/.test(lines[c] ?? ""); c++) {
    if ((lines[c] ?? "").startsWith(`  ${child}:`)) return c;
  }
  return -1;
}

/** Insert or replace `parent:` → `  child: [a, b]` (a real YAML flow list), in place.
 * @param {string[]} lines @param {string} parent @param {string} child @param {string[]} arr @returns {boolean} */
function upsertNestedFlowList(lines, parent, child, arr) {
  const out = { p: -1 };
  const c = findNested(lines, parent, child, out);
  if (out.p === -1) return false;
  const entry = `  ${child}: [${arr.join(", ")}]`;
  if (c === -1) {
    lines.splice(out.p + 1, 0, entry); // absent → insert right under the parent
    return true;
  }
  let end = c + 1; // present → replace it + any following block items
  while (end < lines.length && /^ {2}- /.test(lines[end] ?? "")) end++;
  lines.splice(c, end - c, entry);
  return true;
}

/** Remove `parent:` → `  child:` (and any following block items), in place.
 * @param {string[]} lines @param {string} parent @param {string} child @returns {boolean} */
function removeNested(lines, parent, child) {
  const out = { p: -1 };
  const c = findNested(lines, parent, child, out);
  if (c === -1) return false;
  let end = c + 1;
  while (end < lines.length && /^ {2}- /.test(lines[end] ?? "")) end++;
  lines.splice(c, end - c);
  return true;
}

/** Scalar value of `  child:` under top-level `parent:`, or "(unset)".
 * @param {string[]} lines @param {string} parent @param {string} child @returns {string} */
function scalarUnder(lines, parent, child) {
  const p = lines.findIndex((l) => l === `${parent}:`);
  if (p === -1) return "(unset)";
  const prefix = `  ${child}:`;
  for (let i = p + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^[a-zA-Z]/.test(line)) break; // left the parent block
    if (line.startsWith(prefix)) {
      const v = line.slice(prefix.length).trim();
      return v.length ? v : "(empty)";
    }
  }
  return "(unset)";
}

/** First value of KEY=... in a .env text, or null. @param {string} text @param {string} key @returns {string | null} */
function envValue(text, key) {
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (t.startsWith(`${key}=`)) return t.slice(key.length + 1).trim();
  }
  return null;
}

/** Set KEY=value in a .env text, replacing the first match or appending; everything
 * else is preserved. @param {string} text @param {string} key @param {string} value @returns {string} */
function upsertEnv(text, key, value) {
  const entry = `${key}=${value}`;
  const lines = text.length ? text.replace(/\n$/, "").split("\n") : [];
  let found = false;
  const out = lines.map((line) => {
    if (line.trim().startsWith(`${key}=`)) {
      found = true;
      return entry;
    }
    return line;
  });
  if (!found) out.push(entry);
  return out.join("\n") + "\n";
}

/** Ensure Hermes is installed, offering to run the official installer.
 * @param {import("node:readline/promises").Interface} rl @returns {Promise<boolean>} */
async function ensureInstalled(rl) {
  if (hermesInstalled()) {
    console.log("✓ hermes is installed.");
    return true;
  }
  console.log("hermes is not on your PATH. The official installer will run:");
  console.log(`    ${INSTALL_CMD}\n`);
  if (!yes(await ask(rl, "Run it now? [y/N] "))) {
    console.log("Skipped. Install Hermes yourself, then re-run `npm run hermes:setup`.");
    return false;
  }
  if (spawnSync("bash", ["-c", INSTALL_CMD], { stdio: "inherit", timeout: 600_000 }).status !== 0) {
    console.error("Installer failed — see the output above.");
    return false;
  }
  if (!hermesInstalled()) {
    console.log("\nInstalled, but `hermes` isn't on PATH in THIS shell yet.");
    console.log("Open a new terminal (or reload your shell), then re-run `npm run hermes:setup`.");
    return false;
  }
  return true;
}

/** Set to true when ensureEnv mints a brand-new key — a running gateway must then be
 * restarted to pick it up (it reads the key once at startup). Drives the warning in printNext. */
let KEY_GENERATED = false;

/** Turn the local API server on in ~/.hermes/.env and return the API_SERVER_KEY
 * (--key, else the existing one, else a fresh random one). @returns {string} */
function ensureEnv() {
  mkdirSync(HERMES_DIR, { recursive: true });
  let text = "";
  try {
    text = readFileSync(ENV_FILE, "utf8");
  } catch {
    /* no .env yet — start fresh */
  }
  let key = val("key") ?? envValue(text, "API_SERVER_KEY");
  if (key) {
    console.log(`Reusing the existing API_SERVER_KEY in ${ENV_FILE}.`);
  } else {
    key = randomBytes(24).toString("hex");
    KEY_GENERATED = true;
    console.log("Generated a new API_SERVER_KEY (local gateway password, not billable).");
  }
  text = upsertEnv(text, "API_SERVER_ENABLED", "true");
  text = upsertEnv(text, "API_SERVER_KEY", key);
  text = upsertEnv(text, "API_SERVER_PORT", PORT);
  writeFileSync(ENV_FILE, text, { mode: 0o600 });
  console.log(`✓ API server enabled → ${ENV_FILE}`);
  return key;
}

/** Upstream's own model picker EXCLUDES `hermes-*` models as "not reliable for agentic
 * tool-calling" — hand-setting one bypasses that guard, and the result is raw unexecuted
 * tool calls printed as answers (issue #3). Warn whenever one is about to be (or stays)
 * configured. @param {string} model */
function warnIfHermesModel(model) {
  if (!/(^|\/)hermes-/i.test(model)) return;
  console.log(
    `  ⚠ "${model}" is a Hermes model — the Nous picker deliberately does NOT offer these` +
      ` ("not reliable for agentic tool-calling"). Expect broken web research; pick a` +
      ` listed model instead.`,
  );
}

/** The Nous picker's recommended models, read from the cache `hermes model` maintains on
 * disk (profile cache first, then the root home). Empty when never fetched — the chooser
 * then falls back to the seed default. No network, no credentials.
 * @returns {Array<{ id: string, price: string }>} */
function pickerRecommendedModels() {
  for (const dir of [HERMES_DIR, path.join(homedir(), ".hermes")]) {
    try {
      const raw =
        /** @type {Record<string, { data?: Record<string, Array<{ modelName?: unknown, tokenPrice?: unknown }>> } | undefined>} */ (
          parseJSON(readFileSync(path.join(dir, "cache", "nous_recommended_cache.json"), "utf8"))
        );
      /** @type {Map<string, string>} */
      const seen = new Map();
      for (const blob of Object.values(raw)) {
        for (const section of Object.values(blob?.data ?? {})) {
          if (!Array.isArray(section)) continue;
          for (const m of section) {
            const id = typeof m.modelName === "string" ? m.modelName : null;
            if (id && !seen.has(id))
              seen.set(id, typeof m.tokenPrice === "string" ? m.tokenPrice : "");
          }
        }
      }
      if (seen.size) return [...seen].map(([id, price]) => ({ id, price }));
    } catch {
      /* cache absent/unreadable in this home — try the next */
    }
  }
  return [];
}

/** Offer the picker's recommended Nous models and return the user's choice (or the kept /
 * seeded value). Non-interactive paths stay non-interactive: --yes (and a missing cache)
 * keep the current model, seeding HERMES_DEFAULT_MODEL only when nothing is set — a model
 * the user picked is never overwritten silently.
 * @param {import("node:readline/promises").Interface} rl
 * @param {string} current @returns {Promise<string | null>} null = leave as-is */
async function chooseNousModel(rl, current) {
  const models = pickerRecommendedModels();
  const hasCurrent = current !== "(unset)" && current !== "";
  if (models.length) {
    console.log(`  Nous picker models (same list as \`hermes model\`):`);
    models.forEach((m, i) => {
      console.log(`    ${i + 1}. ${m.id}${m.price ? `  [${m.price}]` : ""}`);
    });
  }
  const keep = hasCurrent ? current : HERMES_DEFAULT_MODEL;
  if (ASSUME_YES || !models.length) return hasCurrent ? null : HERMES_DEFAULT_MODEL;
  const a = (await rl.question(`  Model [1-${models.length}, Enter = ${keep}]: `)).trim();
  const picked = models[Number.parseInt(a, 10) - 1];
  if (picked) return picked.id;
  return hasCurrent ? null : HERMES_DEFAULT_MODEL;
}

/** Set provider (scalar, via config set) + the restricted toolset (a real YAML list, via a
 * direct config.yaml edit — `config set` can only store scalars, so it would write the list
 * as a broken string). We set BOTH the top-level `toolsets:` (the default the runs/API path
 * falls back to — there is no `api` platform key) AND `platform_toolsets.cli`. Prints the
 * resulting values by reading the file back, so nothing is silent.
 * @param {import("node:readline/promises").Interface} rl */
async function configureModelAndTools(rl) {
  console.log(`\nProvider + tools (no Hermes wizard — choices happen HERE):`);
  configSet("model.provider", PROVIDER);
  if (MODEL) {
    warnIfHermesModel(MODEL);
    configSet("model.default", MODEL);
  } else if (PROVIDER === "nous") {
    // A fresh (per-domain) profile ships with NO model.default, and the runs API 400s
    // without a model. Offer the picker's own list (every user gets the choice, not a
    // baked-in pick); Enter keeps the current model, and the seed default lands only
    // when nothing is set.
    const cfg0 = configPath();
    const cur = cfg0
      ? scalarUnder(readFileSync(cfg0, "utf8").split("\n"), "model", "default")
      : "(unset)";
    const chosen = await chooseNousModel(rl, cur);
    if (chosen) {
      configSet("model.default", chosen);
      console.log("    (change anytime — re-run setup or `hermes model`)");
    } else {
      warnIfHermesModel(cur);
    }
  }

  const arr = TOOLSETS.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const cfg = configPath();
  if (!cfg) {
    console.log("  ✗ couldn't locate config.yaml — restrict tools via `hermes config edit`.");
    return;
  }
  const lines = readFileSync(cfg, "utf8").split("\n");
  copyFileSync(cfg, `${cfg}.xenomoon.bak`);
  // The Xenomoon bridge talks to the API server, whose platform is `api_server` — NOT `cli`
  // and NOT the top-level `toolsets:`. This is the ONLY key that constrains our path.
  const ok = upsertNestedFlowList(lines, "platform_toolsets", "api_server", arr);
  writeFileSync(cfg, lines.join("\n"));
  console.log(
    `  ${ok ? "✓" : "✗"} API-path tools (platform_toolsets.api_server) → ${arr.join(", ")}`,
  );
  console.log(
    `    memory + skills = Hermes' own brain (self-improvement, written to ${HERMES_DIR}/ — not your code).`,
  );
  console.log(
    "    terminal/file/code_execution/browser stay OFF unless you list them (they run on THIS machine).",
  );

  const after = readFileSync(cfg, "utf8").split("\n");
  console.log(`  model.provider: ${scalarUnder(after, "model", "provider")}`);
  console.log(`  model.default:  ${scalarUnder(after, "model", "default")}`);
  if (scalarUnder(after, "model", "default").includes("stepfun")) {
    console.log("  ⚠ model.default is a leftover free model — `hermes model` to pick a Nous one.");
  }
  console.log(
    "  Confirm live once the gateway runs: `npm run hermes:check` lists the enabled tools.",
  );
}

/** Strip any leftover Hive-side MCP callback registration from older Xenomoon versions. The bridge
 * no longer uses a callback — Hermes' runs API has none; findings are READ from GET /v1/runs/{id}
 * (see hermes-tool.js) — so `mcp_servers.xenomoon` is dead config. `hermes mcp remove` edits the
 * YAML correctly; this is idempotent (a no-op when there's nothing to remove). */
function removeLegacyCallback() {
  const r = spawnSync("hermes", ["mcp", "remove", "xenomoon"], {
    stdio: "ignore",
    env: hermesEnv(PROFILE),
  });
  if (r.status === 0) {
    console.log(
      "\n✓ Removed a stale Hermes→Xenomoon MCP callback (the bridge no longer uses one).",
    );
  }
}

/** True when SOUL.md carries no real persona content — the stock template (a heading + the
 * help comment), an empty file, or the stock identity paragraph `hermes profile create`
 * scaffolds into a fresh profile — so it's safe to replace. @param {string} text @returns {boolean} */
function soulIsDefault(text) {
  const stripped = text
    .replace(/<!--[\s\S]*?-->/g, "") // strip HTML comments (the stock help block)
    .replace(/^#.*$/gm, "") // strip markdown headings
    .trim();
  if (stripped.length === 0) return true;
  // A fresh profile's scaffold: Hermes' own default identity paragraph, nothing custom.
  return stripped.startsWith(
    "You are Hermes Agent, an intelligent AI assistant created by Nous Research.",
  );
}

/** Install the Xenomoon "partner" persona into ~/.hermes/SOUL.md from the repo template, but
 * ONLY when SOUL is absent, empty, or the stock template — a SOUL you've customized is left
 * untouched (delete it to opt back in). Idempotent: re-running reports "unchanged". SOUL is a
 * shared, mode-neutral base; the per-call personas (Researcher/Critic) layer their role on top. */
function ensureSoul() {
  let template;
  try {
    template = readFileSync(SOUL_TEMPLATE, "utf8");
  } catch {
    console.log(
      "• Skipped SOUL.md (repo template ui/server/integrations/hermes/hermes-soul.md not found).",
    );
    return;
  }
  /** @type {string | null} */
  let existing = null;
  try {
    existing = readFileSync(SOUL_FILE, "utf8");
  } catch {
    /* absent — we'll install it */
  }
  if (existing !== null && existing.trim() === template.trim()) {
    console.log("✓ SOUL.md is already the Xenomoon partner persona (unchanged).");
    return;
  }
  if (existing !== null && !soulIsDefault(existing)) {
    console.log(
      `• Kept your custom ${SOUL_FILE} — delete it to install the Xenomoon partner persona.`,
    );
    return;
  }
  mkdirSync(HERMES_DIR, { recursive: true });
  writeFileSync(SOUL_FILE, template);
  console.log(`✓ Installed the Xenomoon partner persona → ${SOUL_FILE}`);
}

/** Print the non-wizard auth steps for the chosen provider. We deliberately NEVER spawn an
 * interactive Hermes command — `hermes setup`/`model`/`tools` are exactly what trap you. */
function printAuthGuidance() {
  if (USE_PORTAL) {
    console.log(
      "\nNous models need a one-time Portal sign-in (browser OAuth) — do it WITHOUT the wizard:",
    );
    console.log(`  ${ENV_PREFIX}hermes portal status     # are you already authed?`);
    console.log(
      `  ${ENV_PREFIX}hermes portal open       # opens the Portal page to sign in / subscribe`,
    );
    console.log(`  ${ENV_PREFIX}hermes model             # (optional) pick the exact Nous model`);
    if (ENV_PREFIX) {
      console.log(`  (the HERMES_HOME prefix targets THIS domain's profile — "${PROFILE}")`);
    }
    return;
  }
  console.log(`\nProvider "${PROVIDER}" needs its API key in ${ENV_FILE}:`);
  console.log(`  ${ENV_PREFIX}hermes auth add          # add the provider key (non-wizard), then:`);
  console.log(`  ${ENV_PREFIX}hermes config get model  # verify provider + model`);
}

/** Point Xenomoon at the local gateway (enabled, URL, the API_SERVER_KEY, the profile).
 * @param {string} key */
function wireXenomoon(key) {
  const res = saveHermesConfig({
    enabled: true,
    apiUrl: URL,
    apiKey: key,
    model: MODEL,
    profile: PROFILE,
  });
  if ("error" in res) {
    console.error(`Failed to save Xenomoon config: ${res.error}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `\n✓ Xenomoon wired → ${CONFIG_FILE} (enabled · ${URL} · key saved · profile "${PROFILE}")`,
  );
}

/** Drop every `KEY=...` line from a .env text. @param {string} text @param {string} key @returns {string} */
function removeEnvKey(text, key) {
  return text
    .split("\n")
    .filter((l) => !l.trim().startsWith(`${key}=`))
    .join("\n");
}

/** Remove the `hermes` block from .xenomoon.json (via updateInstallConfig, from the file as
 * read for this write), leaving every other field intact. A failed update ends the command. */
function unwireXenomoon() {
  const CLEAN = "no hermes block";
  const res = updateInstallConfig(FRAMEWORK_DIR, ({ hermes, ...rest }) =>
    hermes === undefined ? { refuse: CLEAN } : { next: rest },
  );
  if (!("error" in res)) console.log(`✓ Removed hermes block from ${CONFIG_FILE}`);
  else if (res.error !== CLEAN) {
    console.error(`Failed to unwire Xenomoon config: ${res.error}`);
    process.exit(1);
  } else if (existsSync(CONFIG_FILE)) {
    console.log("• .xenomoon.json has no hermes block (already clean).");
  } else console.log("• No .xenomoon.json — nothing to unwire.");
}

/** Undo everything `npm run hermes:setup` wrote, so the flow can be tested from scratch:
 * Xenomoon's hermes block, the API_SERVER_* lines in ~/.hermes/.env, the toolset edits in
 * config.yaml (back to Hermes' [hermes-cli] default), the mcp_servers.xenomoon callback
 * registration, and the partner SOUL.md (only if it's still unmodified). Leaves Hermes installed
 * and your model / provider / Portal auth untouched. */
function resetSetup() {
  console.log("Xenomoon · removing the Hermes setup\n");
  unwireXenomoon();

  try {
    // Disable the API server, but KEEP API_SERVER_KEY: it's the gateway's password, loaded
    // once at gateway startup. Churning it would make a running gateway reject the new key
    // until you restart it. Keeping it stable means reset→setup cycles need no restart.
    const text = readFileSync(ENV_FILE, "utf8");
    const next = removeEnvKey(text, "API_SERVER_ENABLED");
    if (next === text) {
      console.log("• ~/.hermes/.env already has no API_SERVER_ENABLED.");
    } else {
      writeFileSync(ENV_FILE, next, { mode: 0o600 });
      console.log(
        `✓ Disabled API server in ${ENV_FILE} (kept API_SERVER_KEY — gateway stays valid).`,
      );
    }
  } catch {
    console.log("• No ~/.hermes/.env — nothing to clean.");
  }

  const cfg = configPath();
  if (cfg) {
    const lines = readFileSync(cfg, "utf8").split("\n");
    const r = removeNested(lines, "platform_toolsets", "api_server");
    writeFileSync(cfg, lines.join("\n"));
    console.log(
      `${r ? "✓" : "•"} Removed platform_toolsets.api_server (API path back to Hermes default).`,
    );
  }

  // Remove the MCP callback registration (its whole mcp_servers.xenomoon block). `hermes mcp
  // remove` edits the YAML correctly; its toolset alias was already dropped with api_server above.
  {
    const r = spawnSync("hermes", ["mcp", "remove", "xenomoon"], {
      stdio: "ignore",
      env: hermesEnv(PROFILE),
    });
    console.log(
      r.status === 0
        ? "✓ Removed the mcp_servers.xenomoon callback registration."
        : "• No mcp_servers.xenomoon to remove (already clean).",
    );
  }

  // Remove the partner SOUL.md, but only if it's still ours (unmodified) — a SOUL you edited
  // stays. Gone → Hermes uses its built-in default, and a later setup re-installs it.
  try {
    const soul = readFileSync(SOUL_FILE, "utf8");
    const template = readFileSync(SOUL_TEMPLATE, "utf8");
    if (soul.trim() === template.trim()) {
      rmSync(SOUL_FILE);
      console.log("✓ Removed the Xenomoon partner SOUL.md (back to Hermes' built-in default).");
    } else {
      console.log(`• Left ${SOUL_FILE} in place (you customized it).`);
    }
  } catch {
    /* no SOUL.md or no repo template — nothing to undo */
  }

  console.log("\nDone. Re-run `npm run hermes:setup` to test the flow from scratch.");
  console.log("(Hermes itself, plus your model / provider / Portal auth, are untouched.)");
}

function printNext() {
  console.log("\nAlmost done — bring Hermes up:");
  console.log(
    "  1. Start the project from the hub (`npm run hub`); its server also starts `hermes gateway` when Hermes",
  );
  console.log(
    `     is enabled (skipped if one is already up). Or run \`${ENV_PREFIX}hermes gateway\` yourself.`,
  );
  if (KEY_GENERATED) {
    console.log("     (A new API_SERVER_KEY was generated — restart any already-running gateway.)");
  }
  console.log("  2. Verify the link:  npm run hermes:check   (⚙ Settings → Test connection too)");
  console.log("\nThen give the Hive a research task and approve the Hermes call: it runs in the");
  console.log("background, streams progress, and delivers its findings back into your feed.");
}

async function main() {
  if (RESET) {
    resetSetup();
    return;
  }
  console.log(`Xenomoon · guided Hermes setup (no wizard) — profile "${PROFILE}"\n`);
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    if (!(await ensureInstalled(rl))) return;
    const prof = ensureProfile(PROFILE);
    if (!prof.ok) {
      console.error(`✗ ${prof.error}`);
      process.exitCode = 1;
      return;
    }
    if (hermesHome(PROFILE)) console.log(`✓ Hermes profile "${PROFILE}" → ${HERMES_DIR}`);
    const key = ensureEnv();
    await configureModelAndTools(rl);
    await ensureWebBackend({
      toolsets: TOOLSETS,
      profile: PROFILE,
      envFile: ENV_FILE,
      flagKey: val("firecrawl-key"),
      assumeYes: ASSUME_YES,
      rl,
      configSet,
      upsertEnv,
    });
    removeLegacyCallback();
    ensureSoul();
    printAuthGuidance();
    wireXenomoon(key);
    printNext();
  } finally {
    rl.close();
  }
}

await main();
