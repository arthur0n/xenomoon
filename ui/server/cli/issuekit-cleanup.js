// issuekit — branch cleanup: the squash-safe containment verdict and `cleanup`.
// Split out of issuekit-plumb.js (#103); it imports from there, never the other way round.

import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { run, plumbMark, resolveCodeRepo } from "./issuekit-lib.js";
import { waysHere, prTarget, noWay } from "./issuekit-plumb.js";
import { enterCodeFolder } from "./issuekit-push.js";
import { mainCheckoutSection } from "./issuekit-cleanup.main.js";
import { sweepProjectBrokers } from "../integrations/codex/broker-sweep.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {import("./issuekit-push.js").Doctrine} Ways */

/** The branches `cleanup` never removes: the base, `main`, `develop`, the checked-out one.
 * @param {NonNullable<Ways>} ways @param {string} base @param {string} current @returns {Set<string>} */
export function pruneKeep(ways, base, current) {
  return new Set([base, ways.prod, ways.dev, current].filter(Boolean));
}

// branch contained <name>: CONTENT-evidence containment verdict. `git cherry` and
// `--merged` both lie under squash-merge; per-file two-dot diffs are the authority.
/** @param {string} name @param {string} base */
export function containedVerdict(name, base) {
  run("git", ["fetch", "origin", base, name], { allowFail: true });
  /** @param {string} r */
  const exists = (r) =>
    run("git", ["rev-parse", "--verify", "--quiet", r], { allowFail: true }).status === 0;
  /** @param {string} b */
  const ref = (b) => (exists(`origin/${b}`) ? `origin/${b}` : b);
  const B = ref(base),
    N = ref(name);
  if (!exists(B)) throw new Error(`base branch not found: ${base} (neither local nor origin)`);
  if (!exists(N))
    throw new Error(`branch not found: ${name} (neither local nor origin — already deleted?)`);
  return contentVerdict(B, N);
}

/** The content proof itself, on two exact refs: every file the work touched since it left the
 * base is byte-equal in the base. `cleanup` calls it with the commit sha it will act on.
 * `deepen`: may a shallow clone get its missing history (touchedRange)?
 * @param {string} B @param {string} N @param {boolean} [deepen] */
export function contentVerdict(B, N, deepen = true) {
  const files = changedFiles(B, N, deepen);
  if (!files.length) return { contained: true, files: [], differing: [] };
  const differing = files.filter((f) => fileDiffers(B, N, f));
  return { contained: differing.length === 0, files, differing };
}

const isShallow = () =>
  run("git", ["rev-parse", "--is-shallow-repository"], { allowFail: true }).out === "true";

/** The range `N`'s touched files are read over: since the merge base with `B`. With none (git exits
 * 1), a shallow clone first gets its missing history (#320; not without `deepen`). Still none (unrelated or rewritten
 * history): what `N` touched cannot be known, so every file that differs counts, and only a commit
 * byte-equal to the base is contained.
 * @param {string} B @param {string} N @param {boolean} deepen @returns {string} */
function touchedRange(B, N, deepen) {
  /** @param {string[]} args */
  const g = (...args) => run("git", args, { allowFail: true });
  const noBase = () => g("merge-base", B, N).status === 1;
  if (!noBase()) return `${B}...${N}`;
  if (deepen && isShallow()) {
    g("fetch", "--unshallow", "origin");
    if (!noBase()) return `${B}...${N}`;
  }
  return `${B}..${N}`;
}

/** The files touched on `N` since it left `B` (touchedRange), read NUL-delimited and untrimmed (`-z`), so
 * core.quotePath quoting or a space at a name's edge never yields a name that is not the file's.
 * `--no-renames` lists a rename's source too; `--ignore-submodules=none` overrides config that hides
 * a gitlink change; `--no-ext-diff --no-textconv` keep diff.external and textconv helpers out.
 * @param {string} B @param {string} N @param {boolean} deepen @returns {string[]} */
function changedFiles(B, N, deepen) {
  const range = touchedRange(B, N, deepen);
  const r = spawnSync(
    "git",
    [
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-renames",
      "--ignore-submodules=none",
      "--name-only",
      "-z",
      range,
    ],
    {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(`git diff ${range}: ${(r.stderr || "failed").trim()}`);
  return r.stdout.split("\0").filter(Boolean);
}

/** Does one file differ between the two refs? The name is a literal pathspec (no glob or magic).
 * A name that is not valid UTF-8 cannot be passed back to git exactly: it counts as differing.
 * `--no-ext-diff --no-textconv`: a helper (trusted exit code, or a textconv that maps every
 * version to the same text) must not make a differing file read as equal.
 * @param {string} B @param {string} N @param {string} f */
function fileDiffers(B, N, f) {
  if (f.includes("�")) return true;
  const args = ["--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv"];
  args.push("--no-renames", "--ignore-submodules=none");
  args.push("--quiet", `${B}..${N}`, "--", f);
  const r = run("git", args, { allowFail: true });
  if (r.status > 1) throw new Error(`git diff ${B}..${N} -- ${f}: ${r.err || "failed"}`);
  return r.status === 1;
}

/** @param {string} name @param {Flags} flags */
export function cmdBranchContained(name, flags) {
  enterCodeFolder();
  resolveCodeRepo(flags); // refuses at a workspace parent with two or more children, as before
  if (!name) throw new Error("branch contained needs a branch name");
  const base = prTarget(flags, waysHere());
  const v = containedVerdict(name, base);
  const cherry = run("git", ["cherry", `origin/${base}`, name], { allowFail: true }).out;
  console.log(`# containment of ${name} vs ${base} (content evidence, squash-safe)`);
  if (cherry) console.log(`cherry (UNRELIABLE under squash — evidence only):\n${cherry}`);
  if (v.contained)
    console.log(
      `CONTAINED ✓ — ${v.files.length ? `all ${v.files.length} touched file(s) byte-equal in ${base}` : "no unique changes at all"}. Safe to delete.`,
    );
  else {
    console.log(`NOT CONTAINED ✗ — ${v.differing.length} file(s) differ from ${base}:`);
    for (const f of v.differing) console.log(`  ${f}`);
    process.exit(1);
  }
}

// ── cleanup: one list of every leftover, local and remote; --apply removes the proven local ones ──

/** @typedef {{ path: string, head: string, branch: string, locked: boolean, prunable: boolean }} Tree */
/** One listed leftover. `mark` is `merged`, `not merged`, `kept: <reason>` or `removed`.
 * @typedef {{ kind: "worktree" | "local" | "remote", name: string, sha: string, mark: string,
 *   detail: string, removable: boolean, after?: string }} Item */
/** `baseSha` is the base tip: a branch or worktree still on it has no work of its own yet.
 * `unread`: why the proof of a commit could not be read, "" when it was.
 * @typedef {{ base: string, keep: Set<string>, mainBranch: string, mainPath: string,
 *   herePath: string, proven: (sha: string) => boolean, unread?: (sha: string) => string, baseSha?: string }} Ctx */

/** @param {string} p */
const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

/** `git worktree list --porcelain` → one entry per worktree; the first is the main checkout.
 * @param {string} text @returns {Tree[]} */
export function parseWorktrees(text) {
  return text
    .split(/\n\s*\n/)
    .map((block) => {
      /** @type {Record<string, string>} */ const f = {};
      for (const line of block.split("\n")) {
        const at = line.indexOf(" ");
        f[at < 0 ? line : line.slice(0, at)] = at < 0 ? "" : line.slice(at + 1);
      }
      return {
        path: f.worktree ?? "",
        head: f.HEAD ?? "",
        branch: (f.branch ?? "").replace(/^refs\/heads\//, ""),
        locked: "locked" in f,
        prunable: "prunable" in f,
      };
    })
    .filter((t) => t.path);
}

/** clean | dirty | untracked | unreadable — untracked files count, ignored ones do not.
 * @param {string} path */
function treeState(path) {
  const r = run("git", ["-C", path, "status", "--porcelain", "--untracked-files=all"], {
    allowFail: true,
  });
  if (r.status !== 0) return "unreadable";
  const lines = r.out.split("\n").filter(Boolean);
  if (lines.some((l) => !l.startsWith("??"))) return "dirty";
  return lines.length ? "untracked" : "clean";
}

/** `symref` is the target of a symbolic ref, "" for a plain one.
 * @param {string} prefix refs/heads or refs/remotes/origin
 * @returns {{ name: string, sha: string, symref: string }[]} */
function refsUnder(prefix) {
  return run("git", ["for-each-ref", prefix, "--format=%(refname) %(objectname) %(symref)"], {
    allowFail: true,
  })
    .out.split("\n")
    .filter(Boolean)
    .map((l) => {
      const [ref = "", sha = "", symref = ""] = l.split(" ");
      return { name: ref.slice(prefix.length + 1), sha, symref };
    })
    .filter((b) => b.name && b.name !== "HEAD");
}

/** @param {Item} item @param {string} why @returns {Item} */
const kept = (item, why) => ({ ...item, mark: `kept: ${why}`, removable: false });

/** Why a branch name is never removed, or "" when nothing protects it by name.
 * @param {string} name @param {Ctx} ctx */
function nameKept(name, ctx) {
  if (name === ctx.base) return "the base";
  if (name === ctx.mainBranch) return "checked out in the main checkout";
  return ctx.keep.has(name) ? "main/develop of the way of working" : "";
}

/** A tip equal to the base tip: a work branch just created, not yet committed to. Another agent's
 * cleanup run must not remove it. @param {string} sha @param {Ctx} ctx */
const atBaseTip = (sha, ctx) => Boolean(ctx.baseSha) && sha === ctx.baseSha;

/** An item whose commit is not proven in the base. @param {Item} item @param {Ctx} ctx @returns {Item} */
function notProven(item, ctx) {
  const why = ctx.unread?.(item.sha);
  return why ? kept(item, `could not be compared: ${why}`) : { ...item, mark: "not merged" };
}

/** @param {Tree} t @param {Ctx} ctx @returns {Item} */
export function classifyTree(t, ctx) {
  /** @type {Item} */
  const item = {
    kind: "worktree",
    name: t.path,
    sha: t.head,
    mark: "",
    detail: `[${t.branch || `detached ${t.head.slice(0, 9)}`}]`,
    removable: false,
  };
  if (real(t.path) === ctx.mainPath) return kept(item, "the main checkout");
  if (real(t.path) === ctx.herePath) return kept(item, "the worktree this command runs in");
  if (t.locked) return kept(item, "locked");
  if (t.prunable) return kept(item, "folder is gone (git worktree prune clears the record)");
  const state = treeState(t.path);
  if (state === "dirty") return kept(item, "uncommitted changes");
  if (state === "untracked") return kept(item, "untracked files");
  if (state !== "clean") return kept(item, "git status could not be read");
  const byName = t.branch ? nameKept(t.branch, ctx) : "";
  if (byName) return kept(item, `on ${t.branch} (${byName})`);
  if (atBaseTip(t.head, ctx)) return kept(item, `no work of its own yet (tip = ${ctx.base})`);
  if (!ctx.proven(t.head))
    return t.branch ? notProven(item, ctx) : kept(item, "detached, commit not proven in the base");
  return { ...item, mark: "merged", detail: `${item.detail} clean`, removable: true };
}

/** A symbolic ref is never a candidate: deleting it could reach its target.
 * @param {{ name: string, sha: string, symref?: string }} b @param {Ctx} ctx
 * @param {Map<string, Item>} treeOf @returns {Item} */
export function classifyLocal(b, ctx, treeOf) {
  /** @type {Item} */
  const item = { kind: "local", name: b.name, sha: b.sha, mark: "", detail: "", removable: false };
  if (b.symref) return kept(item, `symbolic ref to ${b.symref}`);
  const byName = nameKept(b.name, ctx);
  if (byName) return kept(item, byName);
  if (atBaseTip(b.sha, ctx)) return kept(item, `no work of its own yet (tip = ${ctx.base})`);
  if (!ctx.proven(b.sha)) return notProven(item, ctx);
  const tree = treeOf.get(b.name);
  if (tree && !tree.removable) return kept(item, `checked out in kept worktree ${tree.name}`);
  if (!tree) return { ...item, mark: "merged", removable: true };
  return {
    ...item,
    mark: "merged",
    removable: true,
    after: tree.name,
    detail: `after its worktree ${tree.name}`,
  };
}

/** Remote branches are listed only; GitHub removes them at merge (`delete_branch_on_merge`).
 * @param {{ name: string, sha: string }} b @param {Ctx} ctx @returns {Item} */
function classifyRemote(b, ctx) {
  /** @type {Item} */
  const item = {
    kind: "remote",
    name: `origin/${b.name}`,
    sha: b.sha,
    mark: "",
    detail: "",
    removable: false,
  };
  if (b.name === ctx.base || ctx.keep.has(b.name)) return kept(item, "protected branch");
  return ctx.proven(b.sha) ? { ...item, mark: "merged" } : notProven(item, ctx);
}

/** The ref the proof reads the base from, fully qualified (a tag of the same name never
 * shadows it): origin's copy when there is one, else the local one; its sha is pinned once.
 * @param {string} base @returns {{ ref: string, sha: string }} */
function baseRefOf(base) {
  for (const ref of [`refs/remotes/origin/${base}`, `refs/heads/${base}`]) {
    const r = run("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], {
      allowFail: true,
    });
    if (r.status === 0 && r.out) return { ref, sha: r.out };
  }
  throw new Error(`cleanup: base branch not found: ${base} (neither local nor origin)`);
}

/** Proof per exact commit, cached: the same sha is proven once. A commit git cannot compare is not
 * proven, and `unread` says why: it stops no other one.
 * @param {string} baseRef @param {boolean} deepen @returns {Required<Pick<Ctx, "proven" | "unread">>} */
function makeProver(baseRef, deepen) {
  /** @type {Map<string, boolean>} */ const seen = new Map();
  /** @type {Map<string, string>} */ const failed = new Map();
  const prove = (/** @type {string} */ sha) => {
    try {
      return contentVerdict(baseRef, sha, deepen).contained;
    } catch (e) {
      failed.set(sha, (e instanceof Error ? e.message : String(e)).split("\n")[0] ?? "");
      return false;
    }
  };
  return {
    proven: (sha) => {
      if (!seen.has(sha)) seen.set(sha, prove(sha));
      return seen.get(sha) === true;
    },
    unread: (sha) => failed.get(sha) ?? "",
  };
}

/** The branch cleanup proves against: always the recorded `main` (owner decision 4: work is
 * removed only when proven inside `main`, never `develop`). With no `waysOfWorking` block,
 * `--base` names the main branch; a `--base` other than the recorded main is refused.
 * @param {Flags} flags @param {Ways} ways @returns {string} */
export function proofBase(flags, ways) {
  const given = flags.base ? String(flags.base) : "";
  if (!ways) {
    if (given) return given;
    throw new Error(`cleanup: ${noWay()}, or pass --base <main branch>.`);
  }
  if (given && given !== ways.prod)
    throw new Error(
      `cleanup: --base ${given} is not this project's main (${ways.prod}); cleanup proves work only against main.`,
    );
  return ways.prod;
}

/** Collect and classify every leftover. @param {Flags} flags */
export function collectLeftovers(flags) {
  const ways = waysHere();
  const base = proofBase(flags, ways);
  const hasOrigin = run("git", ["remote", "get-url", "origin"], { allowFail: true }).status === 0;
  const fetch = hasOrigin ? run("git", ["fetch", "--prune", "origin"], { allowFail: true }) : null;
  const trees = parseWorktrees(run("git", ["worktree", "list", "--porcelain"]).out);
  const mainBranch = trees[0]?.branch ?? "";
  const { ref: baseRef, sha: baseSha } = baseRefOf(base);
  /** @type {Ctx} */
  const ctx = {
    base,
    keep: new Set([
      ...pruneKeep(
        ways ?? { model: "pr-into-main", prod: "main", dev: "main", worktrees: true },
        base,
        mainBranch,
      ),
      "main",
      "develop",
    ]),
    mainBranch,
    mainPath: real(trees[0]?.path ?? ""),
    herePath: real(run("git", ["rev-parse", "--show-toplevel"]).out),
    ...makeProver(baseSha, Boolean(flags.apply)),
    baseSha,
  };
  const treeItems = trees.map((t) => classifyTree(t, ctx));
  /** @type {Map<string, Item>} */ const treeOf = new Map();
  trees.forEach((t, i) => t.branch && treeOf.set(t.branch, /** @type {Item} */ (treeItems[i])));
  const locals = refsUnder("refs/heads").map((b) => classifyLocal(b, ctx, treeOf));
  const remotes = hasOrigin
    ? refsUnder("refs/remotes/origin").map((b) => classifyRemote(b, ctx))
    : [];
  const fetchNote = !hasOrigin
    ? "no origin remote"
    : fetch?.status
      ? `fetch failed: ${fetch.err.split("\n")[0]}`
      : "";
  return { base, baseRef, treeItems, locals, remotes, fetchNote };
}

/** Remove one proven worktree, re-checking first that it is still clean on the proven commit.
 * `cwd`: the checkout git runs in (default this process's); the publish tool's cleanup step uses it too.
 * @param {Item} item @param {string} [cwd] @returns {Item} */
export function applyTree(item, cwd) {
  if (treeState(item.name) !== "clean") return kept(item, "changed since the proof");
  const head = run("git", ["-C", item.name, "rev-parse", "HEAD"], { allowFail: true }).out;
  if (head !== item.sha) return kept(item, "its commit moved since the proof");
  const r = run("git", ["worktree", "remove", item.name], { allowFail: true, cwd });
  if (r.status !== 0) return kept(item, `git refused: ${r.err.split("\n")[0]}`);
  return { ...item, mark: "removed" };
}

/** Delete `refs/heads/<name>` only if it still points to `sha`: git checks the old value under
 * the ref lock, so a branch moved after the proof is never deleted (`git branch -D` would).
 * `--no-deref`: a symbolic ref is removed itself, never its target.
 * @param {string} name @param {string} sha @param {string} [cwd] */
export function deleteBranchAt(name, sha, cwd) {
  return run("git", ["update-ref", "--no-deref", "-d", `refs/heads/${name}`, sha], {
    allowFail: true,
    cwd,
  });
}

/** Delete one proven local branch only while it still points to the proven commit and no
 * worktree has checked it out since (update-ref, unlike `branch -D`, does not check that).
 * @param {Item} item @param {Set<string>} goneTrees @param {string} [cwd] as applyTree's @returns {Item} */
export function applyLocal(item, goneTrees, cwd) {
  if (item.after && !goneTrees.has(item.after))
    return kept(item, `its worktree ${item.after} was kept`);
  const trees = parseWorktrees(run("git", ["worktree", "list", "--porcelain"], { cwd }).out);
  const holder = trees.find((t) => t.branch === item.name);
  if (holder) return kept(item, `checked out in worktree ${holder.path}`);
  const r = deleteBranchAt(item.name, item.sha, cwd);
  if (r.status === 0) return { ...item, mark: "removed", detail: `was ${item.sha.slice(0, 9)}` };
  const now = run("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${item.name}`], {
    allowFail: true,
    cwd,
  }).out;
  if (now !== item.sha) return kept(item, "it moved since the proof");
  return kept(item, `git refused: ${r.err.split("\n")[0]}`);
}

/** @param {ReturnType<typeof collectLeftovers>} found */
function applyAll(found) {
  found.treeItems = found.treeItems.map((i) => (i.removable ? applyTree(i) : i));
  const gone = new Set(found.treeItems.filter((i) => i.mark === "removed").map((i) => i.name));
  found.locals = found.locals.map((i) => (i.removable ? applyLocal(i, gone) : i));
  return [...found.treeItems, ...found.locals].filter((i) => i.mark === "removed").length;
}

/** Stop the Codex brokers started in each worktree this cleanup removed (#170): one line per
 * sweep that found a broker. Never rejects; the sweep keeps a broker a live Claude still uses.
 * @param {Item[]} items @param {(dir: string) => Promise<{ outcome: string, reason: string }>} [sweep]
 * @returns {Promise<string[]>} */
export async function sweepRemovedTrees(items, sweep = sweepProjectBrokers) {
  /** @type {string[]} */
  const lines = [];
  for (const i of items) {
    if (i.kind !== "worktree" || i.mark !== "removed") continue;
    try {
      const r = await sweep(i.name);
      if (r.outcome !== "none")
        lines.push(`codex: broker sweep ${r.outcome} in ${i.name}: ${r.reason}`);
    } catch (e) {
      lines.push(
        `codex: broker sweep failed in ${i.name}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  return lines;
}

/** @param {string} title @param {Item[]} items @param {boolean} apply */
function printSection(title, items, apply) {
  console.log(title);
  if (!items.length) console.log("  (none)");
  for (const i of items) {
    const hint = i.removable && !apply ? "  (--apply removes it)" : "";
    console.log(`  ${i.mark.padEnd(12)}  ${i.name}${i.detail ? `  ${i.detail}` : ""}${hint}`);
  }
}

/** The repo setting that makes GitHub remove a remote branch at merge. Read only; the command
 * that turns it on is printed, never run. A failure says "could not read", never a guess.
 * @param {Flags} flags */
export function deleteOnMergeLine(flags) {
  /** @type {string} */ let repo;
  try {
    repo = resolveCodeRepo(flags);
  } catch (e) {
    return `delete_branch_on_merge: could not read (${e instanceof Error ? e.message : String(e)})`;
  }
  const r = run("gh", ["api", `repos/${repo}`, "--jq", ".delete_branch_on_merge"], {
    allowFail: true,
    timeout: 30000,
  });
  if (r.status !== 0)
    return `delete_branch_on_merge: could not read for ${repo} (${r.err.split("\n")[0]})`;
  if (r.out === "true")
    return `delete_branch_on_merge: on for ${repo} — GitHub removes a remote branch at merge.`;
  if (r.out === "false")
    return `delete_branch_on_merge: off for ${repo} — remote branches are not removed at merge. To turn it on (owner approves; not run here): gh api -X PATCH repos/${repo} -F delete_branch_on_merge=true`;
  return `delete_branch_on_merge: could not read for ${repo} (unexpected answer "${r.out}")`;
}

// cleanup [--apply]: lists every worktree, local branch and origin branch, each merged (proven
// by content against the exact commit, always vs main: `proofBase`), not merged, or kept with its reason. --apply removes,
// with no prompt, only proven local branches and clean worktrees; never a remote branch. The
// main checkout section (issuekit-cleanup.main.js) fast-forwards main only when proven lossless.
// Each removed worktree's Codex brokers are swept (sweepRemovedTrees).
/** @param {Flags} flags */
export async function cmdCleanup(flags) {
  enterCodeFolder();
  const found = collectLeftovers(flags);
  const removed = flags.apply ? applyAll(found) : 0;
  const swept = await sweepRemovedTrees(found.treeItems);
  console.log(
    `# cleanup vs ${found.base} (read from ${found.baseRef}; content proof per exact commit, squash-safe)`,
  );
  if (found.fetchNote)
    console.log(`note: ${found.fetchNote} — origin branches are as last fetched`);
  if (!flags.apply && isShallow())
    console.log(
      "note: this clone is shallow and was not deepened (--apply may do it) — a merged branch can read as not merged",
    );
  printSection("worktrees:", found.treeItems, Boolean(flags.apply));
  for (const line of swept) console.log(`  ${line}`);
  printSection("local branches:", found.locals, Boolean(flags.apply));
  printSection(
    "remote branches on origin (listed only, never removed here):",
    found.remotes,
    Boolean(flags.apply),
  );
  const main = mainCheckoutSection(found.base, Boolean(flags.apply));
  for (const line of main.lines) console.log(line);
  console.log(deleteOnMergeLine(flags));
  if (flags.apply) console.log(`removed ${removed} local item(s).`);
  if (removed || main.acted) plumbMark("cleanup");
}
