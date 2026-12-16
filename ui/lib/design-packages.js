/** The package rule of #179: a Design's External line names package changes as
 * `package: add|remove|version dev|normal <name>@<exact version>`, and an install command at Build
 * runs without the owner only when it makes exactly those changes. Pure: no file system, no git;
 * the caller passes the External text and the install folder's package.json object. Both gates
 * (`ui-control.js`, `consequential-gate.mjs`) and `checkDesign` use this one module. */
import { packageManagerVerb } from "./consequential.js";
import { lexSegments, stripRunWords } from "./shell-read.js";

/** @typedef {import("./shell-read.js").Seg} Seg */
/** @typedef {"add" | "remove" | "version"} PackageOp */
/** @typedef {"dev" | "normal"} PackageKind */
/** One package change: from the Design, or made by a command (`version` null: none written).
 * @typedef {{ op: PackageOp, kind: PackageKind, name: string, version: string | null }} PackageChange */
/** The dependency lists of a package.json (any other field is ignored).
 * @typedef {{ dependencies?: Record<string, string>, devDependencies?: Record<string, string>, optionalDependencies?: Record<string, string>, peerDependencies?: Record<string, string> }} PackageJson */
/** One install command as read: `changes` empty = it names no package (`npm install`).
 * @typedef {{ readable: true, manager: string, verb: "add" | "remove", changes: PackageChange[], exact: boolean, dev: boolean, otherFlags: string[] } | { readable: false, why: string }} InstallRead */
/** @typedef {{ ok: true } | { ok: false, why: string }} PackageMatch */

/** The one form a Design writes a package change in (shown in every refusal). */
export const PACKAGE_FORM = "package: add|remove|version dev|normal <name>@<exact version>";

const OPS = new Set(["add", "remove", "version"]);
const KINDS = new Set(["dev", "normal"]);
/** @type {Record<PackageOp, string>} */
const OP_WORDS = { add: "an add", remove: "a removal", version: "a version change" };
/** An npm package name, scoped or not (lowercase, as the registry requires). */
const NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
/** An exact version: a full SemVer 2.0.0 version (no range, tag, `x`, wildcard, leading zero or
 * empty prerelease part). The official expression of https://semver.org/#is-there-a-suggested-regular-expression-regex-to-check-a-semver-string
 * (read 2026-12-16), with its groups made non-capturing. */
const EXACT_RE =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+(?:[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const LISTS = /** @type {const} */ ([
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
]);

/** The flags each manager spells for "save as devDependency" and "save the exact version".
 * Sources (read 2026-12-16):
 * - npm: `npm install --help` (npm 11) shows `-E|--save-exact`, `--save-dev`; `-D, --save-dev` in
 *   npm's own docs/content/commands/npm-install.md:128 (also https://docs.npmjs.com/cli/commands/npm-install).
 * - pnpm: `pnpm add --help`: `-D, --save-dev`, `-E, --save-exact`.
 * - yarn: https://yarnpkg.com/cli/add (`-D,--dev`, `-E,--exact`) and
 *   https://classic.yarnpkg.com/en/docs/cli/add (`--dev/-D`, `--exact/-E`); `-P` is peer there.
 * - bun: `bun add --help`: `-d, --dev`, `-E, --exact`.
 * @type {Record<string, { dev: string[], exact: string[] }>} */
const MANAGER_FLAGS = {
  npm: { dev: ["-D", "--save-dev"], exact: ["-E", "--save-exact"] },
  pnpm: { dev: ["-D", "--save-dev"], exact: ["-E", "--save-exact"] },
  yarn: { dev: ["-D", "--dev"], exact: ["-E", "--exact"] },
  bun: { dev: ["-d", "--dev"], exact: ["-E", "--exact"] },
};
/** The verbs of consequential.js `DEP_VERBS` that add or remove a named package; its other verbs
 * (update, upgrade, up, dedupe) are never a change a Design names. */
const ADD_VERBS = new Set(["add", "install", "i"]);
const REMOVE_VERBS = new Set(["remove", "uninstall", "rm"]);

/** `name@version` split at the version's `@` (a scoped name starts with one).
 * @param {string} spec @returns {{ name: string, version: string | null }} */
function splitSpec(spec) {
  const at = spec.indexOf("@", 1);
  return at === -1
    ? { name: spec, version: null }
    : { name: spec.slice(0, at), version: spec.slice(at + 1) };
}

/** What is wrong with one `package:` word, or null when it is well formed.
 * @param {(string | undefined)[]} parts op, kind, spec @returns {string | null} */
function packageWordProblem([op, kind, spec]) {
  if (!op || !OPS.has(op)) return `the change must be add, remove or version, not "${op ?? ""}"`;
  if (!kind || !KINDS.has(kind)) return `the kind must be dev or normal, not "${kind ?? ""}"`;
  const { name, version } = splitSpec(spec ?? "");
  if (!NAME_RE.test(name)) return `"${spec ?? ""}" is not a package name`;
  if (!version) return `${name} has no version`;
  if (!EXACT_RE.test(version)) return `${name}@${version} is not an exact version (like 1.2.3)`;
  return null;
}

/**
 * The package changes a Design's External line names, and its malformed `package:` words.
 * The line may hold several `package:` words among free text; a package named in free text is not
 * a change (the gates match this form only).
 * @param {string} external @returns {{ changes: PackageChange[], malformed: string[] }}
 */
export function parseDesignPackages(external) {
  const words = String(external ?? "")
    .split(/\s+/)
    .filter(Boolean);
  /** @type {PackageChange[]} */ const changes = [];
  /** @type {string[]} */ const malformed = [];
  words.forEach((w, i) => {
    if (w !== "package:") return;
    const parts = words.slice(i + 1, i + 4).map((p, k) => (k === 2 ? p.replace(/[,;]+$/, "") : p));
    const problem = packageWordProblem(parts);
    const text = ["package:", ...parts].join(" ");
    if (problem) malformed.push(`"${text}": ${problem}. Write it as ${PACKAGE_FORM}.`);
    else {
      const { name, version } = splitSpec(parts[2] ?? "");
      const [op, kind] = /** @type {[PackageOp, PackageKind]} */ (parts);
      changes.push({ op, kind, name, version });
    }
  });
  return { changes, malformed };
}

/** The list(s) of package.json that hold `name`. @param {PackageJson | null | undefined} pkg
 * @param {string} name */
function listsWith(pkg, name) {
  return LISTS.filter((l) => Object.hasOwn(pkg?.[l] ?? {}, name));
}

/** One segment's words with the run words dropped, or why it cannot be read. A closed list: no
 * wrapper, `rtk` or `rtk proxy`. Any other word before the manager (`env -C`, `npx`, `sudo`,
 * `time`, `nice`, `command`, `exec`, `xargs`, a variable) may change where or how it runs, so it is
 * not read (the shared `stripRunWords`, which strips those, is not used for the allow).
 * @param {string | Seg} seg @returns {{ words: string[] } | { why: string }} */
function segWords(seg) {
  const segs = typeof seg === "string" ? lexSegments(seg) : [seg];
  if (segs.length !== 1) return { why: "it is more than one command" };
  const all = segs[0] ?? [];
  const run = all[0] === "rtk" ? (all[1] === "proxy" ? 2 : 1) : 0;
  const words = all.slice(run);
  const first = words[0] ?? "";
  if (MANAGER_FLAGS[first]) return { words };
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) return { why: "it sets variables before the install" }; // prettier-ignore
  if (MANAGER_FLAGS[stripRunWords(words)[0] ?? ""])
    return { why: `it runs the install through \`${first}\`` };
  return { why: "it is not an npm, pnpm, yarn or bun command" };
}

/** Flags before the verb; any word that is not a flag there (the `dir` of `-C dir`, a workspace
 * name) makes the command not readable.
 * @param {string[]} words @param {string} verb @returns {string[] | null} the flags, or null */
function headFlags(words, verb) {
  const at = words.indexOf(verb, 1);
  const head = words.slice(1, at);
  if (at === -1 || head.some((w) => !w.startsWith("-"))) return null;
  return head;
}

/**
 * Read one install command segment of npm, pnpm, yarn or bun into the changes it makes. An add of a
 * package already in `pkg` is a `version` change. A command it cannot read with certainty is
 * `readable: false`, never a guess.
 * @param {string | Seg} seg @param {PackageJson | null} [pkg] the install folder's package.json
 * @returns {InstallRead}
 */
export function parseInstall(seg, pkg = null) {
  const read = segWords(seg);
  if ("why" in read) return { readable: false, why: `The command cannot be read: ${read.why}.` };
  const { words } = read;
  const manager = words[0] ?? "";
  const verb = packageManagerVerb(words) ?? "";
  const add = ADD_VERBS.has(verb);
  if (!add && !REMOVE_VERBS.has(verb))
    return {
      readable: false,
      why: `\`${words.join(" ")}\` does not add or remove a named package.`,
    };
  const head = headFlags(words, verb);
  if (!head) return { readable: false, why: `The command cannot be read: \`${words.join(" ")}\`.` };
  const rest = words.slice(words.indexOf(verb, 1) + 1);
  const flags = [...head, ...rest.filter((w) => w.startsWith("-"))];
  const table = MANAGER_FLAGS[manager] ?? { dev: [], exact: [] };
  const dev = flags.some((f) => table.dev.includes(f));
  const kind = dev ? "dev" : "normal";
  const changes = rest
    .filter((w) => !w.startsWith("-"))
    .map((spec) => {
      const { name, version } = splitSpec(spec);
      /** @type {PackageOp} */
      const op = !add ? "remove" : listsWith(pkg, name).length ? "version" : "add";
      return { op, kind: /** @type {PackageKind} */ (kind), name, version };
    });
  if (changes.some((c) => !NAME_RE.test(c.name)))
    return { readable: false, why: `The command names something that is not a package name.` };
  const otherFlags = flags.filter((f) => !table.dev.includes(f) && !table.exact.includes(f));
  const exact = flags.some((f) => table.exact.includes(f));
  return { readable: true, manager, verb: add ? "add" : "remove", changes, exact, dev, otherFlags };
}

/** Why one added package differs from the Design, or null when the Design names it.
 * @param {PackageChange} c @param {PackageChange[]} designed @returns {string | null} */
function addMismatch(c, designed) {
  if (!c.version || !EXACT_RE.test(c.version))
    return `${c.name}${c.version ? `@${c.version}` : ""} has no exact version (like ${c.name}@1.2.3).`;
  const same = designed.filter((d) => d.name === c.name);
  if (same.some((d) => d.op === c.op && d.kind === c.kind && d.version === c.version)) return null;
  const d = same[0];
  if (!d) return `${c.name} is not named on the Design's External line.`;
  if (d.op !== c.op)
    return `The Design names ${OP_WORDS[d.op]} of ${c.name}, the command makes ${OP_WORDS[c.op]}.`;
  if (d.version !== c.version)
    return `The Design names ${c.name}@${d.version}, the command installs ${c.name}@${c.version}.`;
  return `The Design names ${c.name} as a ${d.kind} dependency, the command saves it as ${c.kind}.`;
}

/** Why one removed package differs from the Design and package.json, or null when it may go.
 * @param {PackageChange} c @param {PackageChange[]} designed @param {PackageJson | null} pkg
 * @param {boolean} dev the command carries the dev flag @returns {string | null} */
function removeMismatch(c, designed, pkg, dev) {
  const d = designed.find((x) => x.name === c.name && x.op === "remove");
  if (!d) return `A removal of ${c.name} is not named on the Design's External line.`;
  if (c.version && c.version !== d.version)
    return `The Design names ${c.name}@${d.version}, the command removes ${c.name}@${c.version}.`;
  if (dev && d.kind !== "dev")
    return `The Design names ${c.name} as a normal dependency, the command removes a dev one.`;
  const lists = listsWith(pkg, c.name);
  const want = d.kind === "dev" ? "devDependencies" : "dependencies";
  if (lists.length > 1)
    return `${c.name} is in ${lists.join(" and ")} of package.json, not in one list.`;
  if (lists[0] !== want)
    return `${c.name} is not in ${want} of package.json, as the Design's kind says.`;
  const have = pkg?.[want]?.[c.name];
  if (have !== d.version)
    return `The Design names ${c.name}@${d.version}, package.json has ${c.name}@${have}.`;
  return null;
}

/**
 * Does the install command make exactly the package changes the Design names?
 * `why` is one plain sentence for the owner's card: it names the package and what differs.
 * @param {InstallRead} read from `parseInstall` @param {PackageChange[]} designed from
 * `parseDesignPackages` @param {PackageJson | null} pkg the install folder's package.json
 * @returns {PackageMatch}
 */
export function matchInstall(read, designed, pkg) {
  if (!read.readable) return { ok: false, why: read.why };
  if (!read.changes.length)
    return { ok: false, why: "The command names no package, so the Design cannot allow it." };
  const tail = read.verb === "add" ? "the dev flag and the exact flag" : "the dev flag";
  const flag = read.otherFlags[0];
  if (flag)
    return { ok: false, why: `The flag ${flag} is not allowed: a package change the Design names takes only ${tail}.` }; // prettier-ignore
  if (read.verb === "add" && !read.exact)
    return { ok: false, why: "The exact flag (-E) is missing, so package.json would get a range." };
  for (const c of read.changes) {
    const why =
      read.verb === "add" ? addMismatch(c, designed) : removeMismatch(c, designed, pkg, read.dev);
    if (why) return { ok: false, why };
  }
  return { ok: true };
}

/**
 * The whole rule for one install segment: read the command and the External line, then match.
 * @param {string | Seg} seg @param {string} external the Design's External line
 * @param {PackageJson | null} pkg the install folder's package.json @returns {PackageMatch}
 */
export function designAllowsInstall(seg, external, pkg) {
  return matchInstall(parseInstall(seg, pkg), parseDesignPackages(external).changes, pkg);
}
