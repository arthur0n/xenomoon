// Which project a server process is for — the one rule config.js (PROJECT_DIR) and the skill
// registry (features/skills/skill-registry.js, which must not import config.js) both follow.
// Pure: it reads no file and no global; the caller hands in argv, env and the saved path.
import path from "node:path";

/** The project folder, first hit wins:
 *   1. a path argument:  `npm start /path/to/project` (how the hub and `xenomoon up` start one)
 *   2. env GAME_DIR (an empty value is no project)
 *   3. the saved path:   a root `projectDir` in `.xenomoon.json`, which only an old install still
 *                        carries; read as a fallback, never written
 * A relative value resolves against `cwd`. Null when none is given (the caller picks its default).
 * @param {{ argv: string[], env: Record<string, string | undefined>, saved: unknown, cwd: string }} args
 * @returns {string | null} */
export function projectDirFrom({ argv, env, saved, cwd }) {
  const arg = argv.find((a) => !a.startsWith("--"));
  // An empty value is no answer, so the next source is asked.
  const dir = [arg, env.GAME_DIR, typeof saved === "string" ? saved : ""].find((d) => d);
  return dir ? path.resolve(cwd, dir) : null;
}
