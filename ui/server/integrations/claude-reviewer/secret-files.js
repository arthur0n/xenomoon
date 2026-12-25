// The Claude reviewer's one secret-file policy (#272, fix round 1): the file-name globs below are
// the only list. The direct-read check (isSecretFile), the Grep exclusions (secretGrepGlobs) and the
// git tool's exclude pathspecs (secretPathspecs) are all derived from it, so they cannot drift.
// Names match without regard to case everywhere.

/** Secret file names, lower case, as globs on the file name (`*` is any run of characters): env
 * files, keys, keystores and certificates, credential and secrets files. */
export const SECRET_NAME_GLOBS = [
  ".env*",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "*.keystore",
  "*.jks",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  "credentials",
  "credentials.json",
  "auth.json",
  ".netrc",
  ".npmrc",
  ".pypirc",
  ".git-credentials",
  "service-account*.json",
  "secret.json",
  "secrets.json",
  "secret.yaml",
  "secrets.yaml",
  "secret.yml",
  "secrets.yml",
  "secret.toml",
  "secrets.toml",
];

/** One glob as an anchored, case-blind regex; `*` is `[\s\S]*`, so a line break in the name matches
 * as it does in the Grep and git globs. @param {string} glob */
const toRegex = (glob) =>
  new RegExp(`^${glob.replace(/[.+^${}()|[\]\\?]/g, "\\$&").replace(/\*/g, "[\\s\\S]*")}$`, "i");

const SECRET_NAMES = SECRET_NAME_GLOBS.map(toRegex);

/** Whether a path's file name (after its last `/` or `\`) is a secret file. @param {string} file */
export function isSecretFile(file) {
  const name = file.split(/[\\/]/).pop() ?? file;
  return SECRET_NAMES.some((re) => re.test(name));
}

/** The Grep exclusions: one negated rg glob per name, each letter as a `[xX]` class because the
 * Grep tool has no case-blind glob (sdk-tools.d.ts GrepInput.glob: maps to rg --glob; spaces
 * separate patterns). A glob with no `/` matches the file name at any depth. */
export const secretGrepGlobs = () =>
  SECRET_NAME_GLOBS.map((g) => `!${g.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`)}`).join(
    " ",
  );

/** The git exclude pathspecs: `**` with glob magic matches the name in any folder, icase ignores
 * case (verified with git 2.51.2 on log -p, show, diff, diff --cached, ls-files -s, status). */
export const secretPathspecs = () => SECRET_NAME_GLOBS.map((g) => `:(exclude,glob,icase)**/${g}`);
