// forge promote — move a project-local capability into the framework plugin so EVERY install
// gets it. Authoring defaults to project-local (project/.claude/skills|agents, or project/tools);
// promotion is the deliberate, human-chosen step that globalizes it (the executor behind
// the orchestrator's "promote to the framework?" gate). After the move the capability is
// gone from this project and the next session loads it from the plugin as xenomoon:<name>.
// (Agnostic tools are then copied back into the project as a working copy by materialize.)
//
// Two modes:
//   • Explicit:        npm run promote -- <skills|agents|tools> <name> [/path/to/project]
//                        e.g. npm run promote -- tools profile-handler.js
//   • Manifest-driven: npm run promote -- --pending [/path/to/project]
//                        promotes every APPROVED entry in .xenomoon/promotions.json (filed
//                        via mcp__ui__promote, approved in the UI) and marks it `promoted`;
//                        an approved lesson (kind `library`) opens a pull request instead.
import path from "node:path";
import { PROJECT_DIR } from "../../core/config.js";
import { approvedPending, readPromotions, summarize } from "./promotions-store.js";
import { PROMOTE_KINDS as KINDS, promoteOne } from "./promote-run.js";
import { runApproved } from "./promote-run.lesson.js";

const argv = process.argv.slice(2);
const pending = argv.includes("--pending");
const positional = argv.filter((a) => !a.startsWith("--"));

if (pending) {
  const project = positional[0] ? path.resolve(positional[0]) : PROJECT_DIR;
  const queue = approvedPending();
  if (!queue.length) {
    console.log(`promote --pending: nothing approved-pending. ${summarize(readPromotions())}`);
    process.exit(0);
  }
  let done = 0;
  for (const p of queue) {
    const r = runApproved(p, project, { force: argv.includes("--force") });
    console.log(`  ${r.ok ? "✓" : "–"} ${r.msg}`);
    if (r.ok) done++;
  }
  console.log(
    `promote --pending: ${done}/${queue.length} promoted. Restart the session to load them` +
      (done ? "; `npm run badges` refreshes the README counts." : "."),
  );
  process.exit(0);
}

// Explicit mode.
const [kind, name, projectArg] = positional;
const project = projectArg ? path.resolve(projectArg) : PROJECT_DIR;
if (!kind || !KINDS.has(kind) || !name) {
  console.error("usage: npm run promote -- <skills|agents|tools> <name> [/path/to/project]");
  console.error(
    "   or: npm run promote -- --pending [/path/to/project]   (promote approved requests)",
  );
  process.exit(1);
}
const result = promoteOne(kind, name, project);
if (!result.ok) {
  console.error(`promote: ${result.msg}`);
  if (result.msg.includes("not found")) {
    console.error(`  Author the ${kind.replace(/s$/, "")} project-local first, then promote it.`);
  }
  process.exit(1);
}
const label = name.replace(/\.md$/, "");
console.log(`promote: ${result.msg}`);
console.log(
  `Now available to every install as xenomoon:${label} — restart the session to load it.`,
);
if (kind !== "tools") console.log("Tip: run `npm run badges` to refresh the README counts.");
