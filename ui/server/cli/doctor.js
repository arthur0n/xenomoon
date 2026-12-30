// Health check for one project of this install. It picks the project BEFORE config.js loads
// (doctor-target.js), puts its absolute folder first in argv, then imports the checks.
// Usage: npm run doctor -- --project=<name>   (a name of the install's projects map)
//        npm run doctor -- /path/to/project   (or GAME_DIR=/path/to/project npm run doctor)
// With none of them it checks nothing, lists the projects and exits 1.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { projectsOf } from "./profiles.js";
import { doctorTarget } from "./doctor-target.js";
import { readOnlyFlag } from "./doctor-row.js";

const install = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const argv = process.argv.slice(2);
// A misspelt read-only option stops here, before anything is resolved or written (#343).
const flag = readOnlyFlag(argv);
if ("refuse" in flag) {
  console.error(flag.refuse);
  process.exit(2);
}
const target = doctorTarget({
  argv,
  env: process.env,
  cwd: process.cwd(),
  projects: projectsOf(install),
});
if ("refuse" in target) {
  console.error(target.refuse.join("\n"));
  process.exit(1);
}
// config.js takes the first plain argument as the project (project-dir.js), ahead of GAME_DIR.
process.argv = [
  ...process.argv.slice(0, 2),
  target.dir,
  ...argv.filter((a) => a.startsWith("--") && !a.startsWith("--project=")),
];
console.log(`doctor: checking ${target.dir}`);
await import("./doctor-checks.js");
