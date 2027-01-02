// The "How far" stop points (#151): the one home of the ordered stop ids per way of working,
// their fixed labels, their meaning in this project, and the one check of whether a stop allows
// a git move. Pure: Node builtins + ui/lib pure modules only (a hook process imports it), so
// never `ui/server/core/config.js`.

/** @typedef {import("./ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("./ways-of-working.js").Way} Way */
/** @typedef {"no-commit" | "commit" | "push" | "pr" | "merged" | "pr-main" | "merged-main" | "live"} StopId */
/** "live" ("go live", #201): only on a route whose project deploys through CI (goLive "ci"). */
/** "pr-main" opens the develop → main pull request; only pr-into-develop has its point. */
/** @typedef {"commit" | "push" | "pr" | "merge" | "merge-main" | "pr-main"} StopMove */
/** @typedef {import("./question-preset.js").TradeOff} TradeOff */
/** @typedef {{ id: StopId } & import("./question-preset.js").WrittenOption} StopPoint */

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
    live: "go live",
  }),
);

/** What the owner gains and loses by each stop (#350), on every card that offers it (How far, the
 * default stop, adopt): general, the same for every way of working, also when none is recorded.
 * At most about 100 characters: the adopt card puts a sentence before it. */
export const STOP_TRADE_OFFS = Object.freeze(
  /** @type {Record<StopId, TradeOff>} */ ({
    "no-commit": {
      upside: "You can look at the change before any of it is kept.",
      downside: "The change is not saved yet: later work in the same folder can overwrite it.",
    },
    commit: {
      upside: "The change is saved and can still be undone before anybody else sees it.",
      downside: "It is only on this computer: nobody else has it, and it can be lost with it.",
    },
    push: {
      upside: "The change is saved online without waiting for you.",
      downside: "It leaves this computer without your last look.",
    },
    pr: {
      upside: "You can read the whole change before it is merged.",
      downside: "The change waits until you say that it may be merged.",
    },
    merged: {
      upside: "The change joins the shared code without waiting for you.",
      downside: "You do not see it before the merge; taking it back needs a new change.",
    },
    "pr-main": {
      upside: "The work is ready for its last merge, and you decide when.",
      downside: "It waits there for you, and other work can pile up behind it.",
    },
    "merged-main": {
      upside: "The change goes all the way without waiting for you.",
      downside: "A mistake reaches the main code without your last look.",
    },
    live: {
      upside: "The change is in use as soon as it is done.",
      downside: "A mistake is in use at once too, before you had a last look.",
    },
  }),
);

/** @type {Record<Way, readonly StopId[]>} */
const ROUTES = {
  "push-to-main": ["no-commit", "commit", "push"],
  "pr-into-main": ["no-commit", "commit", "push", "pr", "merged"],
  "pr-into-develop": STOP_IDS,
};

/** Each way's route plus `live`, for a project whose CI deploys what lands on main (#201). */
/** @type {Record<Way, readonly StopId[]>} */
const LIVE_ROUTES = {
  "push-to-main": Object.freeze([...ROUTES["push-to-main"], "live"]),
  "pr-into-main": Object.freeze([...ROUTES["pr-into-main"], "live"]),
  "pr-into-develop": Object.freeze([...ROUTES["pr-into-develop"], "live"]),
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

/** The point where each way lands the work on main; a later point (`live`) is past it. */
/** @type {Record<Way, StopId>} */
const LANDING = {
  "push-to-main": "push",
  "pr-into-main": "merged",
  "pr-into-develop": "merged-main",
};

const NOT_RECORDED = "This project has not recorded its way of working yet.";

/**
 * The ordered stop ids of the project's route, ending on `live` when CI deploys what lands on
 * main (goLive "ci"); the full list (no `live`) when the way is not recorded.
 * @param {WaysOfWorking | null} ways @returns {readonly StopId[]} */
export function stopRoute(ways) {
  if (!ways) return STOP_IDS;
  return ways.goLive === "ci" ? LIVE_ROUTES[ways.way] : ROUTES[ways.way];
}

/** The deploy note of the landing point on a route that has `live`. */
const NEXT_DEPLOY = " It goes out with the next scheduled deploy.";

/**
 * The meanings of the way's route, then, when it has `live`: `live` itself, and the landing
 * point saying the change waits for the next scheduled deploy.
 * @param {WaysOfWorking} w @returns {Partial<Record<StopId, string>>} */
function meaningsOf(w) {
  const m = meanings(w);
  if (!stopRoute(w).includes("live")) return m;
  const land = landingPoint(w);
  return {
    ...m,
    [land]: `${m[land] ?? ""}${NEXT_DEPLOY}`,
    live: `Landed on \`${w.main}\`; publish starts the deploy now and waits for it.`,
  };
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
 * The project's stop points, in route order, each with its fixed label, its meaning here and what it
 * gives and costs.
 * @param {WaysOfWorking | null} ways @returns {StopPoint[]} */
export function stopPoints(ways) {
  const m = ways ? meaningsOf(ways) : {};
  return stopRoute(ways).map((id) => ({
    id,
    label: STOP_LABELS[id],
    meaning: m[id] ?? NOT_RECORDED,
    ...STOP_TRADE_OFFS[id],
  }));
}

/**
 * An owner's How far answer → its stored stop value: the id whose fixed label it is ("live" for
 * "go live"), else null (no answer, or text that is no label).
 * @param {unknown} label @returns {StopId | "live" | null} */
export function stopOfLabel(label) {
  const text = typeof label === "string" ? label.trim() : "";
  if (text === "go live") return "live";
  return STOP_IDS.find((id) => STOP_LABELS[id] === text) ?? null;
}

/**
 * A stored stop value → a stop id on the project's route, or null. "live" is `live` when the
 * route has it, else (legacy) the route's last point; "pr" and "merged" keep their id. Unknown,
 * "none", "unclear", or an id not on the route → null.
 * @param {unknown} stop @param {WaysOfWorking | null} ways @returns {StopId | null} */
export function routeStop(stop, ways) {
  const route = stopRoute(ways);
  if (stop === "live" && !route.includes("live")) return route[route.length - 1] ?? null;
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

/**
 * The point of the project's route where the work lands on main: `push` on push-to-main,
 * `merged` on pr-into-main, `merged-main` on pr-into-develop; `merged-main` for the full list
 * when the way is not recorded (as stopRoute).
 * @param {WaysOfWorking | null} ways @returns {StopId} */
export function landingPoint(ways) {
  return ways ? LANDING[ways.way] : "merged-main";
}

/**
 * Does the stop land the work on main? True when it is at or past the route's landing point
 * (`live` too, on a route that has it or as the legacy value). False when the way is not recorded, and for an unknown stop, "none",
 * "unclear", or an id not on the route.
 * @param {unknown} stop @param {WaysOfWorking | null} ways @returns {boolean} */
export function stopLandsOnMain(stop, ways) {
  if (!ways) return false;
  const land = landingPoint(ways);
  const route = stopRoute(ways);
  const at = routeStop(stop, ways);
  return at !== null && route.indexOf(at) >= route.indexOf(land);
}
