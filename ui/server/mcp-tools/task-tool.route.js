// The tasks tool's routes "bug" (#319) and "small" (#324): on an issue's first move the main
// session may send `route` with the owner's request copied word for word in `request`. The route is
// taken only when that request passes routeCheck against the owner's typed words of this chat
// (ui/server/core/owner-requests.js). Otherwise the issue takes today's path and the answer says why.
import { ROUTE_WORDS, routeCheck, routeFor } from "../core/owner-requests.js";
import { findOpenFlow, issueKeyOf } from "../features/tasks/flow-task.js";
import { howFarRepo } from "../features/tasks/tasks-store.howfar.js";
import { issueLabel, parseIssueRef } from "../../lib/issue-ref.js";

/** @typedef {import("../core/owner-requests.js").OwnerRequest} OwnerRequest */
/** @typedef {import("../core/owner-requests.js").RouteName} RouteName */
/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {{ op: string, issue?: string | number, repo?: string, to?: string, _by?: string, route?: string, request?: string }} RouteInput */

/** The steps a routed start may name: none, Screening or Triage. */
const STARTS = new Set([undefined, "screening", "triage"]);
/** Where each route's start refusal says it starts. */
const STARTS_AT = Object.freeze({ bug: "a bug starts at Triage", small: "a small change starts at Screening or Triage" }); // prettier-ignore

/** Why `route` is not taken, or undefined when it is. @param {RouteInput} input
 * @param {RouteName} route @param {OwnerRequest[]} requests @returns {string | undefined} */
function notTaken(input, route, requests) {
  if (input._by !== "main") return `only the main session sets the ${route} route`;
  if (!STARTS.has(input.to)) return `${STARTS_AT[route]}, not at "${input.to}"`;
  const issue = targetKey(input);
  const r = routeCheck({ route, request: input.request, issue, requests, home: homeNames(issue) });
  return r.ok ? undefined : r.why;
}

/** The route the op asks: its `route`, except that the owner's typed text that also says small
 * takes the small route (#324: both words given, small; routeFor); undefined for a route that is
 * none. @param {RouteInput} input @param {OwnerRequest[]} requests @returns {RouteName | undefined} */
function askedRoute(input, requests) {
  if (!Object.hasOwn(ROUTE_WORDS, String(input.route))) return undefined;
  const issue = targetKey(input);
  const asked = /** @type {RouteName} */ (input.route);
  return routeFor({ asked, request: input.request, issue, requests, home: homeNames(issue) });
}

/** The issue the op means, with its `repo` (#283) written into the key (`x#84`); as given when it
 * has no number. @param {RouteInput} input @returns {string | number} */
function targetKey(input) {
  const ref = parseIssueRef(input.issue);
  const repo = typeof input.repo === "string" ? input.repo.trim() : "";
  if (!ref || !repo) return ref?.key ?? input.issue ?? "";
  return parseIssueRef(`${repo}#${ref.number}`)?.key ?? ref.key;
}

/** The names the repo of issue `key` goes by, lower-cased: its repo key name (`x`), and its GitHub
 * repo (`acme/x`, and its name `x`) as the How far card resolves it (howFarRepo: a repo key's home,
 * else the project's issues repo; no GitHub call). None known when that cannot be read.
 * @param {string | number} key @returns {string[]} */
function homeNames(key) {
  const ref = parseIssueRef(key);
  const full = ref ? repoOf(ref)?.toLowerCase() : undefined;
  return [ref?.repo, full, full?.split("/")[1]].filter((x) => typeof x === "string");
}

/** howFarRepo of `ref`, or null when it cannot be read.
 * @param {import("../../lib/issue-ref.js").IssueRef} ref @returns {string | null} */
function repoOf(ref) {
  try {
    return howFarRepo(ref.repo ? ref.key : Number(ref.number));
  } catch {
    return null;
  }
}

/**
 * The op the store gets for `input`: `route` and `request` taken off; on op "flow" with a route
 * that passes its checks (askedRoute, notTaken), `_route` and `_request` in their place
 * (flow-task.js routed). `note`: why the route was not taken, said before the move's status line.
 * @template {RouteInput} T @param {T} input @param {OwnerRequest[]} requests
 * @returns {{ op: Omit<T, "route" | "request"> & { _route?: RouteName, _request?: string }, note?: string }} */
export function routedOp(input, requests) {
  const { route, request, ...op } = input;
  if (input.op !== "flow" || route === undefined) return { op };
  const label = issueLabel(String(input.issue ?? ""));
  const asked = askedRoute(input, requests);
  const why = asked ? notTaken(input, asked, requests) : `route "${route}" is not a route`;
  if (why) return { op, note: `Route ${asked ?? route} not taken: ${why}. ${label} takes today's path.` }; // prettier-ignore
  return { op: { ...op, _route: asked, _request: String(request).trim() } };
}

/** The note for a route sent on an issue that already had a flow: the route is set only on its
 * first move, so the move went on as today's. Undefined when the route was kept or not asked.
 * @param {{ _route?: string, issue?: string | number }} op @param {Task[]} list @returns {string | undefined} */
export function firstMoveNote(op, list) {
  if (!op._route) return undefined;
  const key = issueKeyOf(op.issue);
  const flow = key ? findOpenFlow(list, key)?.flow : undefined;
  if (!flow || flow.route === op._route) return undefined;
  return `Route ${op._route} not taken: ${issueLabel(key ?? "")} was already in the flow, and the route is set only on its first move.`;
}
