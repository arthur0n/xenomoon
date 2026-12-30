// The pipeline's label vocabulary — ONE declaration, as data.
//
// Before this, no code anywhere created these labels: every stage matched them as string literals
// (~40 files) and assumed someone had made them by hand. Two real projects drifted apart exactly as
// you would expect — one grew `codex:*-pass` labels and has no review labels at all, the other kept
// `analyzed` from a stage that no longer exists, and `qa:pass` is a different colour in each.
//
// The gates match label names EXACTLY, so a name is a contract; colour and description are not.
// That asymmetry drives the whole design here: a missing label is created, a name that already
// exists is left ALONE (its colour/description belong to the project), and anything retired is
// reported for a human to migrate — never deleted, because live issues still carry it.
import { gh } from "./issuekit-lib.js";

/** @typedef {{ name: string, color: string, description: string }} LabelSpec */

/**
 * The stage labels every project gets. Order is the pipeline's order — the list doubles as the
 * state machine's documentation, and `init` prints it that way.
 * @type {LabelSpec[]}
 */
export const PIPELINE_LABELS = [
  { name: "triaged", color: "0E8A16", description: "Root cause proved, severity scored" },
  {
    name: "needs-info",
    color: "FBCA04",
    description: "Blocked on the reporter — not reproducible from what was given",
  },
  {
    name: "solution-ready",
    color: "1D76DB",
    description: "Fix designed and specified; ready to implement",
  },
  {
    name: "implemented",
    color: "0075CA",
    description: "Fix built and left uncommitted, pending QA",
  },
  { name: "qa:pass", color: "0E8A16", description: "QA gate passed at the verified SHA" },
  {
    name: "qa:blocked",
    color: "D93F0B",
    description: "QA gate blocked — back to the implement stage",
  },
  {
    name: "review:pass",
    color: "0E8A16",
    description: "Adversarial review passed at the verified SHA",
  },
  {
    name: "review:changes",
    color: "D93F0B",
    description: "Review found a concrete hole — back to the implement stage",
  },
  { name: "committed", color: "5319E7", description: "Fix committed, pending push" },
  { name: "fixed-pending-deploy", color: "C2E0C6", description: "Fixed; closes on deploy" },
  { name: "sev:critical", color: "B60205", description: "Blocks everyone: crash, data loss, auth" },
  { name: "sev:high", color: "D93F0B", description: "Core flow broken with no workaround" },
  { name: "sev:medium", color: "FBCA04", description: "Broken with a workaround, or a subset" },
  { name: "sev:low", color: "C5DEF5", description: "Cosmetic, minor, or a rare edge case" },
  // Acceptance runs OUT of band: these three never gate a commit, and the stage writes no qa:/
  // review: label. Three values, not two — a FAIL is a product defect, a BLOCKED is a setup
  // problem, and collapsing them files bugs that do not exist or buries ones that do.
  {
    name: "uat:pass",
    color: "0E8A16",
    description: "Acceptance run passed against the running app",
  },
  { name: "uat:fail", color: "D93F0B", description: "Acceptance run: the product behaved wrongly" },
  {
    name: "uat:blocked",
    color: "FBCA04",
    description: "Acceptance could not run — precondition or environment",
  },
];

/** issuekit's own attempt-log labels — its bookkeeping, not the pipeline's. @type {LabelSpec[]} */
export const ISSUEKIT_LABELS = [
  {
    name: "issuekit:in-progress",
    color: "FBCA04",
    description: "Agent actively working this issue",
  },
  { name: "issuekit:attempted", color: "C5DEF5", description: "Has one or more logged attempts" },
  {
    name: "issuekit:blocked",
    color: "D93F0B",
    description: "Agent blocked — needs input / next hypothesis",
  },
  { name: "issuekit:resolved", color: "0E8A16", description: "Verified fix logged via issuekit" },
];

/** The labels the issue intake applies (plugin/skills/issue-intake/SKILL.md). Filing creates a
 * missing one itself (`ensureLabels`, #332). @type {LabelSpec[]} */
export const INTAKE_LABELS = [
  { name: "bug", color: "D73A4A", description: "A defect: something does not work" },
  { name: "feedback", color: "C5DEF5", description: "A note or request, not a defect" },
  { name: "design", color: "BFD4F2", description: "Intent with a PRD on the design path" },
];

/** The ONE full list of the framework's labels: `init`, `labels-init`, `check-labels.js` and
 * filing (`ensureLabels`) all read it. @type {LabelSpec[]} */
export const FRAMEWORK_LABELS = [...PIPELINE_LABELS, ...ISSUEKIT_LABELS, ...INTAKE_LABELS];

/**
 * Labels a repo may still carry from a stage that no longer exists. They are REPORTED, never
 * deleted: closed issues are the pipeline's history, and deleting a label rewrites that history
 * on every issue that carried it.
 * @type {{ name: string, why: string }[]}
 */
export const RETIRED_LABELS = [
  { name: "analyzed", why: "the fused analyst stage was split into triage + solution" },
  {
    name: "codex:solution-pass",
    why: "an external review is EVIDENCE for the lane verdict, never a verdict of its own",
  },
  { name: "codex:implementation-pass", why: "same — the lane verdict is `review:pass`" },
];

/** @typedef {{ created: string[], present: string[], drift: { name: string, have: string, want: string }[], retired: { name: string, why: string }[], collisions: { name: string, existing: string }[], failed: { name: string, err: string }[] }} LabelReport */

/**
 * Bring a repo's labels up to the canonical set, non-destructively.
 *
 * Creates what is missing. Leaves what exists ALONE — a project's own wording for a label it
 * already uses is not drift to be corrected, and `gh label create --force` would silently rewrite
 * it. Colour/description differences are REPORTED so a human can decide.
 *
 * @param {string} repo @param {LabelSpec[]} specs @returns {LabelReport}
 */
export function syncLabels(repo, specs) {
  const existing = readLabels(repo);
  const plan = diffLabels(existing, specs);
  /** @type {LabelReport} */
  const report = {
    created: [],
    present: plan.present,
    drift: plan.drift,
    retired: plan.retired,
    collisions: plan.collisions,
    /** @type {{ name: string, err: string }[]} */
    failed: [],
  };

  for (const spec of plan.missing) {
    const err = createLabel(repo, spec);
    if (err === null) report.created.push(spec.name);
    else report.failed.push({ name: spec.name, err });
  }
  return report;
}

/** Create one label; null when made, else why not. No --force: it exists or it does not, and we
 * only ever create. @param {string} repo @param {LabelSpec} spec @param {typeof gh} [ghFn]
 * @returns {string | null} */
function createLabel(repo, spec, ghFn = gh) {
  const r = ghFn(
    ["label", "create", spec.name, "-R", repo, "--color", spec.color, "--description", spec.description], // prettier-ignore
    { allowFail: true },
  );
  return r.status === 0 ? null : r.err || "gh label create failed";
}

/**
 * Before an issue is filed or labelled in `repo` (#332): create the labels of `names` that are in
 * the framework's list (FRAMEWORK_LABELS) and missing there. One read of the repo's labels, and
 * only when a name is on the list; one create per missing label; an existing label (any case) is
 * not touched. In that same read, a name neither on the list nor on the repo is refused by name
 * before anything is created; with no listed name, GitHub refuses an unknown one by name.
 * Throws only for an unknown name. When the labels cannot be read (500 or more included) or a
 * create fails ("already exists" when two filings run at once), `warn` gets the reason and the
 * filing goes on: GitHub decides on the label, as before #332.
 * @param {string} repo @param {string[]} names @param {typeof gh} [ghFn]
 * @param {(line: string) => void} [warn] @returns {string[]} created
 */
export function ensureLabels(repo, names, ghFn = gh, warn = console.error) {
  const specs = FRAMEWORK_LABELS.filter((s) => names.includes(s.name));
  if (!specs.length) return [];
  const read = listLabels(repo, ghFn);
  if (!read.labels) {
    warn(`${read.err.replace(/\.$/, "")}. No label was created; GitHub decides on the labels.`);
    return [];
  }
  // An unknown name is refused before anything is created: a filing GitHub would refuse leaves
  // no new label behind.
  const have = new Set([...read.labels.keys()].map((k) => k.toLowerCase()));
  const known = new Set(specs.map((s) => s.name));
  const unknown = names.filter((n) => !known.has(n) && !have.has(n.toLowerCase()));
  if (unknown.length)
    throw new Error(`the label ${unknown.map((n) => `'${n}'`).join(", ")} is not on ${repo} and not on the framework's list`); // prettier-ignore
  /** @type {string[]} */
  const created = [];
  for (const spec of diffLabels(read.labels, specs).missing) {
    const err = createLabel(repo, spec, ghFn);
    if (err === null) created.push(spec.name);
    else warn(`could not create the label ${spec.name} on ${repo} (${err}); GitHub decides on it.`); // prettier-ignore
  }
  return created;
}

/**
 * The DECISION, separated from the network so it can be tested: given what the repo has and what
 * the framework declares, what is missing, what already exists, where do they differ, and what
 * retired labels are still hanging around.
 *
 * @param {Map<string, LabelSpec>} existing @param {LabelSpec[]} specs
 * @returns {{ missing: LabelSpec[], present: string[], drift: { name: string, have: string, want: string }[], retired: { name: string, why: string }[], collisions: { name: string, existing: string }[] }}
 */
export function diffLabels(existing, specs) {
  /** @type {LabelSpec[]} */
  const missing = [];
  /** @type {{ name: string, existing: string }[]} */
  const collisions = [];
  // GitHub treats label names case-insensitively for CREATION but the gates match them exactly,
  // so `QA:Pass` is the worst possible state: the canonical label can never be created, and every
  // gate looking for `qa:pass` silently sees nothing.
  const byLower = new Map([...existing.keys()].map((k) => [k.toLowerCase(), k]));
  /** @type {string[]} */
  const present = [];
  /** @type {{ name: string, have: string, want: string }[]} */
  const drift = [];

  for (const spec of specs) {
    const have = existing.get(spec.name);
    if (!have) {
      const clash = byLower.get(spec.name.toLowerCase());
      if (clash) collisions.push({ name: spec.name, existing: clash });
      else missing.push(spec);
      continue;
    }
    present.push(spec.name);
    if ((have.color || "").toUpperCase() !== spec.color.toUpperCase())
      drift.push({ name: spec.name, have: `#${have.color}`, want: `#${spec.color}` });
    if (have.description && have.description !== spec.description)
      drift.push({ name: spec.name, have: have.description, want: spec.description });
  }
  const retired = RETIRED_LABELS.filter((r) => existing.has(r.name));
  return { missing, present, drift, retired, collisions };
}

/** How many labels we enumerate in one call. GitHub allows more; we refuse to GUESS past it,
 * because a canonical label sitting on page two reads as "missing" and a retired one goes
 * unreported — the exact two failures this module exists to prevent. */
const LABEL_PAGE = 500;

/** @typedef {{ labels: Map<string, LabelSpec> | null, err: string, cause?: unknown }} LabelRead */

/** Every label on the repo, by name — the ONE reader (`syncLabels` and `issuekit commit`, #142).
 * Never throws: `labels` is null and `err` says why when the inventory could not be read (gh failed,
 * unreadable JSON, not a list, or LABEL_PAGE rows or more). An inventory we could not read is not an
 * empty repo; each caller decides what that means for it.
 * @param {string} repo @param {typeof gh} [ghFn] the gh to call (tests pass a fake) @returns {LabelRead} */
export function listLabels(repo, ghFn = gh) {
  const out = ghFn(
    [
      "label",
      "list",
      "-R",
      repo,
      "--limit",
      String(LABEL_PAGE),
      "--json",
      "name,color,description",
    ],
    { allowFail: true },
  );
  if (out.status !== 0)
    return {
      labels: null,
      err: `cannot read ${repo}'s labels (${out.err || "gh failed"}) — check \`gh auth status\``,
    };
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(out.out || "[]");
  } catch (e) {
    return { labels: null, err: `gh returned unreadable label JSON for ${repo}`, cause: e };
  }
  if (!Array.isArray(parsed))
    return { labels: null, err: `gh returned a non-list of labels for ${repo}` };
  if (parsed.length >= LABEL_PAGE)
    return {
      labels: null,
      err:
        `${repo} has at least ${LABEL_PAGE} labels — this tool would not see the rest, so it refuses to ` +
        "decide what is missing. Prune the label set, or raise LABEL_PAGE with pagination.",
    };
  /** @type {Map<string, LabelSpec>} */
  const map = new Map();
  for (const row of /** @type {LabelSpec[]} */ (parsed)) if (row?.name) map.set(row.name, row);
  return { labels: map, err: "" };
}

/** `listLabels`, THROWING when the inventory could not be read: `syncLabels` must not treat an
 * unread inventory as an empty repo — it would "create" every label, report failures as drift, and
 * still exit 0. @param {string} repo @returns {Map<string, LabelSpec>} */
function readLabels(repo) {
  const r = listLabels(repo);
  if (!r.labels) throw new Error(r.err, { cause: r.cause });
  return r.labels;
}

/** Print a label report the way `init` and `labels-init` both want it, and say whether the repo
 * is USABLE by the gates afterwards. A caller that ignores the return value has ignored the whole
 * point of the check. @param {LabelReport} r @returns {boolean} ok */
export function printLabelReport(r) {
  for (const n of r.created) console.log(`  created  ${n}`);
  for (const n of r.present) console.log(`  present  ${n}`);
  for (const d of r.drift)
    console.log(`  differs  ${d.name}: has "${d.have}", canonical is "${d.want}"`);
  if (r.drift.length) {
    // Count LABELS, not findings. A label whose colour AND description both differ contributes two
    // lines above, so counting entries inflates the total — and a human sizing up "how far has this
    // repo drifted" is asking about labels.
    const labels = new Set(r.drift.map((d) => d.name)).size;
    console.log(
      `\n  ${labels} label(s) differ from the canonical set. NOT changed — the name is what the\n` +
        "  gates match; colour and wording are the project's own. Align them by hand if you want to.",
    );
  }
  if (r.retired.length) {
    console.log("\n  RETIRED labels still on this repo — migrate before a gate reads them:");
    for (const t of r.retired) console.log(`    ${t.name} — ${t.why}`);
    console.log("  Live issues still carry them, so nothing was deleted.");
  }
  if (r.collisions.length) {
    console.log("\n  BLOCKING — a label differs from the canonical one only by CASE:");
    for (const c of r.collisions)
      console.log(
        `    ${c.existing} vs canonical ${c.name} — every gate matching "${c.name}" sees nothing`,
      );
    console.log("  Rename it on GitHub (the issues keep the label), then re-run.");
  }
  if (r.failed.length) {
    console.log("\n  BLOCKING — labels the gates need could not be created:");
    for (const f of r.failed) console.log(`    ${f.name}: ${f.err}`);
  }
  return r.collisions.length === 0 && r.failed.length === 0;
}
