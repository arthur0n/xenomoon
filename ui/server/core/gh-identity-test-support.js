// Test support (#140): an in-process test plays the project server (or the CLI after
// `enterProjectIdentity`), which installs the block's user at start and sets the marker
// `assertIdentityCurrent` compares the block with. One place for it, not one copy per test file.
import { readFileSync } from "node:fs";

const MARK = "XENOMOON_GH_IDENTITY";

/** The marker of a server started for `user` (undefined: started with no block, no marker).
 * Returns the function that puts back what was there before. @param {string | undefined} user */
export function asProjectServer(user) {
  const before = process.env[MARK];
  if (user === undefined) delete process.env[MARK];
  else process.env[MARK] = user;
  return () => {
    if (before === undefined) delete process.env[MARK];
    else process.env[MARK] = before;
  };
}

/** A server (re)started on the settings file now at `file`: the marker names its block's user, or
 * is absent when the file is missing, unparseable or has no block. Call it right after a fixture
 * writes the file. @param {string} file */
export function startedOn(file) {
  /** @type {unknown} */
  let user;
  try {
    /** @type {unknown} */
    const raw = JSON.parse(readFileSync(file, "utf8"));
    user = /** @type {{ github?: { user?: unknown } } | null} */ (raw)?.github?.user;
  } catch {
    user = undefined;
  }
  return asProjectServer(typeof user === "string" ? user : undefined);
}
