// Direct-to-plugin contamination gate — the validate-time seam contamination.js always
// promised (its header referenced this file before it existed): capabilities can be authored
// straight into a domain pack (bypassing promote entirely), so the same scanner must also run
// over the packs' OWN skills/library.
//
// It scans BOTH capability trees, because contamination reaches each by a different route:
//   • domains/<pack>/plugin/{skills,library} — authored direct-to-pack, bypassing promote
//   • plugin/{skills,library}                — the INSTALLED tree, where a pack install, a
//     promotion, or a learn-routing draft lands. Leaving it unscanned is not covered by "review + the
//     agnostic gate": that gate reads git-TRACKED files only, so a freshly written record is
//     invisible to it — which is exactly how a bound project's name reached plugin/library/.
// The per-project proper-noun floor (denylistFor) + verbatim business-rule lines
// (businessTermsFor) are derived from EVERY project of this install and passed in; without them
// the scanner only sees the universal signals and a project name walks straight through. No
// project (CI, a fresh clone) → those terms are empty and the universal signals still run.
// The LOCAL denylist (denylist.js: ~/.xenomoon/denylist.txt, $XENOMOON_DENYLIST,
// $XENOMOON_DENYLIST_TERMS) adds client names no install knows; those match whole-word.
// Bare-node; wired into `npm run validate` and the pr-domain CI gate.
//   node ui/server/cli/gen-contamination.js            # exits 1 on any hit
//   node ui/server/cli/gen-contamination.js --require-terms
//                                  # CI: also exits 1 when there are NO project/denylisted terms
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { scanPath, filesUnder } from "../features/promotions/contamination.js";
import { loadDenylist, findTerms } from "./denylist.js";
import { installTerms } from "./known-projects.js";
import { frameworkPluginDir, domainPluginDirOf } from "../core/project-domain.js";

const here = path.dirname(fileURLToPath(import.meta.url)); // ui/server/cli
const FRAMEWORK_DIR = path.join(here, "..", "..", "..");
const DOMAINS_DIR = path.join(FRAMEWORK_DIR, "domains");
const PLUGIN_DIR = frameworkPluginDir(FRAMEWORK_DIR);

// The terms of EVERY project this install serves (its `projects` map + a legacy root
// `projectDir`), read straight from .xenomoon.json by installTerms — never `config.js`: its
// import triggers a load-time domain/engine probe, and this must stay runnable in CI where no
// project is bound. A missing or unreadable descriptor gives empty lists, never a broken gate.
/** @typedef {{ denylist: string[], businessTerms: string[], localTerms: string[] }} GateTerms */

/** The gate's terms for the install at `installDir`: its projects' terms plus the local
 * denylist. Throws when the denylist cannot be read. @param {string} installDir @returns {GateTerms} */
export function gateTerms(installDir) {
  return { ...installTerms(installDir), localTerms: loadDenylist().terms };
}

/** Every hit in the capability trees `targets` ([dir, isRecordsTree]); a missing dir has none.
 * @param {Array<[string, boolean]>} targets @param {GateTerms} terms
 * @returns {Array<{ file: string, signal: string, match: string, hint: string }>} */
export function contaminationHits(targets, { denylist, businessTerms, localTerms }) {
  /** @type {Array<{ file: string, signal: string, match: string, hint: string }>} */
  const hits = [];
  for (const [p, isRecords] of targets) {
    if (!existsSync(p)) continue;
    // Library records get the records-only mapping check; skills the universal signals.
    hits.push(...scanPath(p, { checkMapping: isRecords, all: true, denylist, businessTerms }));
    if (localTerms.length)
      for (const f of filesUnder(p)) {
        let text;
        try {
          text = readFileSync(f, "utf8");
        } catch {
          continue; // binary / unreadable — no typed name to find
        }
        for (const h of findTerms(text, f, localTerms))
          hits.push({
            file: f,
            signal: "denylisted-name",
            match: h.term,
            hint: `line ${h.line}: a name from the local denylist — never ship it; use a neutral name.`,
          });
      }
  }
  return hits;
}

function main() {
  /** @type {GateTerms} */
  let terms;
  try {
    terms = gateTerms(FRAMEWORK_DIR);
  } catch (e) {
    console.error(`✗ contamination: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
  const { denylist, localTerms } = terms;

  if (process.argv.includes("--require-terms") && denylist.length + localTerms.length === 0) {
    // A gate with no names to look for passes by seeing nothing — in CI that is a failure.
    console.error(
      "✗ contamination: --require-terms: the term list is EMPTY, so names cannot be checked.\n" +
        "  In CI set the XENOMOON_DENYLIST_TERMS secret (docs/process/denylist.md).",
    );
    process.exit(1);
  }

  /** Every capability tree this gate scans: [dir, isRecordsTree]. @type {Array<[string, boolean]>} */
  const targets = [];
  if (existsSync(DOMAINS_DIR))
    for (const d of readdirSync(DOMAINS_DIR, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      for (const sub of ["skills", "library"])
        targets.push([path.join(domainPluginDirOf(FRAMEWORK_DIR, d.name), sub), sub === "library"]);
    }
  for (const sub of ["skills", "library"])
    targets.push([path.join(PLUGIN_DIR, sub), sub === "library"]);

  const hits = contaminationHits(targets, terms);
  if (hits.length) {
    console.error(`✗ contamination: ${hits.length} hit(s) in the capability trees:`);
    for (const h of hits)
      console.error(
        `    ${path.relative(FRAMEWORK_DIR, h.file)} — ${h.signal} ("${h.match}")\n      ${h.hint}`,
      );
    process.exit(1);
  }
  console.log(
    `ok  contamination: pack + CORE skills/library are agnostic${denylist.length ? ` (project terms: ${denylist.join(", ")})` : ""}${localTerms.length ? ` (+${localTerms.length} denylisted name(s))` : ""}.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
