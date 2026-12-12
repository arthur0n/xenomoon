// Which project `npm run doctor` checks (#169). Pure: the caller hands in argv, env, cwd and the
// install's projects (profiles.js projectsOf). Decided BEFORE config.js loads, because config.js
// resolves its project at import time and would otherwise fall back to a folder that may not
// exist. No project named is a refusal, never a default: the same rule as `xenomoon doctor`.
import path from "node:path";

/** @typedef {{ dir: string, how: string } | { refuse: string[] }} DoctorTarget */

/** The folder to check, or the lines that say how to name one.
 * Order: `--project=<name>` (the install's projects map) → a plain folder argument → GAME_DIR.
 * @param {{ argv: string[], env: Record<string, string | undefined>, cwd: string,
 *   projects: import("./profiles.js").ProjectEntry[] }} input
 * @returns {DoctorTarget} */
export function doctorTarget({ argv, env, cwd, projects }) {
  /** @param {string} reason @returns {DoctorTarget} */
  const refuse = (reason) => ({
    refuse: [
      `doctor: ${reason} — nothing was checked.`,
      `  projects: ${projects.length ? projects.map((p) => p.name).join(", ") : "(none)"}`,
      `  Choose one: npm run doctor -- --project=<name>, or npm run doctor -- <project folder>.`,
    ],
  });
  const flag = argv.find((a) => a.startsWith("--project="));
  if (flag !== undefined) {
    const name = flag.slice("--project=".length);
    const project = projects.find((p) => p.name === name);
    return project
      ? { dir: project.dir, how: `--project=${name}` }
      : refuse(`no project named "${name}" in this install`);
  }
  const folder = argv.find((a) => !a.startsWith("--"));
  if (folder) return { dir: path.resolve(cwd, folder), how: "folder argument" };
  if (env.GAME_DIR) return { dir: path.resolve(cwd, env.GAME_DIR), how: "GAME_DIR" };
  return refuse("no project named");
}
