// The "How far" stop points (#151): the one home of the ordered stop ids per way of working,
// their fixed labels, their meaning in this project, and the one check of whether a stop allows
// a git move. Pure: Node builtins + ui/lib pure modules only (a hook process imports it), so
// never `ui/server/core/config.js`.

/** @typedef {import("./ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("./ways-of-working.js").Way} Way */
/** @typedef {"no-commit" | "commit" | "push" | "pr" | "merged" | "pr-main" | "merged-main"} StopId */
/** "pr-main" opens the develop → main pull request; only pr-into-develop has its point. */
/** @typedef {"commit" | "push" | "pr" | "merge" | "merge-main" | "pr-main"} StopMove */
/** @typedef {{ id: StopId, label: string, meaning: string }} StopPoint */

/** Every stop id, in order: the list for a project whose way of working is not recorded. */
export const STOP_IDS = Object.freeze(
  /** @type {StopId[]} */ ([
    "no-commit",
    "commit",
    "push",
    "pr",
    "merged",
    "pr-main",
    "merged-main",
  ]),
);

/** The moves stopAllows checks. */
export const STOP_MOVES = Object.freeze(
  /** @type {StopMove[]} */ (["commit", "push", "pr", "merge", "merge-main", "pr-main"]),
);

/** Id → its fixed label in git-action words. A contract line reads these: never per project. */
export const STOP_LABELS = Object.freeze(
  /** @type {Record<StopId, string>} */ ({
    "no-commit": "no commit",
    commit: "commit",
    push: "push",
    pr: "pull request opened",
    merged: "merged",
    "pr-main": "pull request to main opened",
    "merged-main": "merged to main",
  }),
);

/** @type {Record<Way, readonly StopId[]>} */
const ROUTES = {
  "push-to-main": ["no-commit", "commit", "push"],
  "pr-into-main": ["no-commit", "commit", "push", "pr", "merged"],
  "pr-into-develop": STOP_IDS,
};

/** The point each move reaches; a move whose point is not on the route is never allowed. */
/** @type {Record<StopMove, StopId>} */
const MOVE_REACHES = {
  commit: "commit",
  push: "push",
  pr: "pr",
  merge: "merged",
  "merge-main": "merged-main",
  "pr-main": "pr-main",
};

const NOT_RECORDED = "This project has not recorded its way of working yet.";

/**
 * The ordered stop ids of the project's route; the full list when the way is not recorded.
 * @param {WaysOfWorking | null} ways @returns {readonly StopId[]} */
export function stopRoute(ways) {
  return ways ? ROUTES[ways.way] : STOP_IDS;
}

/**
 * The meaning of each id on the project's route, naming its branches.
 * @param {WaysOfWorking} w @returns {Partial<Record<StopId, string>>} */
function meanings(w) {
  const main = `\`${w.main}\``;
  const base = { "no-commit": "Nothing is committed; the change stays in the working tree." };
  if (w.way === "push-to-main") {
    return {
      ...base,
      commit: `Committed on ${main}, not pushed.`,
      push: `Pushed to ${main}.`,
    };
  }
  const branchBase = {
    ...base,
    commit: "Committed on the work branch, not pushed.",
    push: "The work branch is pushed; no pull request is opened.",
  };
  if (w.way === "pr-into-main") {
    return {
      ...branchBase,
      pr: `Pull request into ${main} opened, not merged.`,
      merged: `Merged into ${main}.`,
    };
  }
  const dev = `\`${w.develop}\``;
  return {
    ...branchBase,
    pr: `Pull request into ${dev} opened, not merged.`,
    merged: `Merged into ${dev}; nothing reaches ${main}.`,
    "pr-main": `Pull request from ${dev} into ${main} opened, not merged.`,
    "merged-main": `${dev} merged into ${main}.`,
  };
}

/**
 * The project's stop points, in route order, each with its fixed label and its meaning here.
 * @param {WaysOfWorking | null} ways @returns {StopPoint[]} */
export function stopPoints(ways) {
  const m = ways ? meanings(ways) : {};
  return stopRoute(ways).map((id) => ({
    id,
    label: STOP_LABELS[id],
    meaning: m[id] ?? NOT_RECORDED,
  }));
}

/**
 * An owner's How far answer → its stored stop value: the id whose fixed label it is, "live" for
 * the legacy "go live" label, else null (no answer, or text that is no label).
 * @param {unknown} label @returns {StopId | "live" | null} */
export function stopOfLabel(label) {
  const text = typeof label === "string" ? label.trim() : "";
  if (text === "go live") return "live";
  return STOP_IDS.find((id) => STOP_LABELS[id] === text) ?? null;
}

/**
 * A stored stop value → a stop id on the project's route, or null. Legacy values: "pr" and
 * "merged" keep their id; "live" is the route's last point. Unknown, "none", "unclear", or an
 * id not on the route → null.
 * @param {unknown} stop @param {WaysOfWorking | null} ways @returns {StopId | null} */
export function routeStop(stop, ways) {
  const route = stopRoute(ways);
  if (stop === "live") return route[route.length - 1] ?? null;
  return route.find((id) => id === stop) ?? null;
}

/**
 * Does the stop allow this move? True when the stop is at or past the point the move reaches
 * on the project's route. False for an unknown stop or move, and for a move whose point is not
 * on the route (e.g. "pr" under push-to-main).
 * @param {unknown} stop @param {StopMove} move @param {WaysOfWorking | null} ways
 * @returns {boolean} */
export function stopAllows(stop, move, ways) {
  const route = stopRoute(ways);
  const at = routeStop(stop, ways);
  const need = route.indexOf(MOVE_REACHES[move]);
  return at !== null && need >= 0 && route.indexOf(at) >= need;
}
