// The live line of one publish call (#200): the current stage and the time spent in it, sent as
// extAgent lines to the hub's activity feed and the chat's thinking line, renewed every 30 s.
import { randomUUID } from "node:crypto";

/** @typedef {(obj: import("../../lib/types.js").OutMsg) => void} Send */
/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../features/tasks/publish-chain.js").ChainCtx} ChainCtx */
/**
 * `stage` names the stage that starts now; `count` sets a count text for `stage` while it is the
 * current one (ignored for a stage already left, or after `done`); `done` ends the line once.
 * @typedef {{ stage: (name: string) => void, count: (stage: string, text: string) => void,
 *   done: () => void }} Progress */
/**
 * The clock and the timer, injected so tests never sleep.
 * @typedef {{ send: Send, now?: () => number, every?: (fn: () => void, ms: number) => unknown,
 *   stop?: (t: unknown) => void, runId?: string }} ProgressDeps */

/** How often the line is renewed during a long stage. */
export const RENEW_MS = 30_000;

/** "45 s" under a minute, else whole minutes ("6 min"). @param {number} ms */
export function spent(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min`;
}

/** The real interval, not holding the process open. @param {() => void} fn @param {number} ms */
function realEvery(fn, ms) {
  const t = setInterval(fn, ms);
  t.unref();
  return t;
}

/** A progress line for one publish call. @param {ProgressDeps} deps @returns {Progress} */
export function makeProgress({
  send,
  now = Date.now,
  every = realEvery,
  stop = (t) => {
    clearInterval(/** @type {NodeJS.Timeout} */ (t));
  },
  runId = randomUUID(),
}) {
  /** @type {string | null} */ let current = null;
  let since = 0;
  let begun = 0;
  let counted = "";
  let closed = false;
  /** @type {unknown} */ let timer = null;
  /** @param {"start" | "progress" | "done"} phase @param {string} text */
  const line = (phase, text) => {
    // Best effort: a line that cannot be sent never changes the publish result.
    try {
      send({ type: "extAgent", agentId: "publish", label: "Publish", phase, runId, text });
    } catch {
      /* the line is lost, the publish goes on */
    }
  };
  const text = () => `${current}: ${counted ? `${counted}, ` : ""}${spent(now() - since)}`;
  return {
    stage(name) {
      if (closed) return;
      const first = current === null;
      current = name;
      since = now();
      counted = "";
      if (first) {
        begun = since;
        timer = every(() => {
          line("progress", text());
        }, RENEW_MS);
      }
      line(first ? "start" : "progress", text());
    },
    count(stage, said) {
      if (closed || stage !== current) return;
      counted = said;
      line("progress", text());
    },
    done() {
      if (closed) return;
      closed = true;
      if (timer !== null) stop(timer);
      // No stage ran (a refusal): no line was opened, so none is closed.
      if (current !== null) line("done", `done: ${spent(now() - begun)}`);
    },
  };
}

/** The call's progress, when the tool put one in the ctx. @param {ChainCtx} ctx */
export const progressOf = (ctx) => /** @type {Progress | undefined} */ (ctx.progress);

/** The part, naming its stage to the ctx's progress when its run starts. @param {ChainPart} p
 * @returns {ChainPart} */
export function staged(p) {
  return {
    ...p,
    run: (ctx) => {
      progressOf(ctx)?.stage(p.name);
      return p.run(ctx);
    },
  };
}
