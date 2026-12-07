// Pure rules of the two topbar pills (Autonomous Mode and Pulse) for the React page.
// Mirrors ui/client/features/autonomous/autonomous.js and ui/client/features/pulse/pulse.js
// (those keep their own copies inside DOM modules). Plain data in, plain data out; `now` is injected.

/** @typedef {import("../../../../lib/types.js").Autonomous} Autonomous */
/** @typedef {Omit<import("../../../../lib/types.js").Pulse, "seen">} PulseView */

/** The goal cut to fit the pill. @param {Autonomous} a @returns {string} */
export function trimGoal(a) {
  const g = a.goal.trim();
  return g.length > 32 ? g.slice(0, 31) + "…" : g;
}

/** The status note shown after the checks, empty while plainly running. @param {Autonomous} a */
function statusNote(a) {
  return a.status && a.status !== "running" ? ` · ${a.status}` : "";
}

/** The Autonomous pill (`#autonomous-btn`, base class "auto-pill", toggles "on").
 * @param {Autonomous} a @returns {{ on: boolean, label: string, title: string }} */
export function autonomousBadge(a) {
  if (!a.active) {
    return {
      on: false,
      label: "Autonomous: off",
      title: "Autonomous Mode — set a Main Goal the hive self-drives toward",
    };
  }
  return {
    on: true,
    label: `Autonomous: ${trimGoal(a) || "on"}`,
    title: `Autonomous Mode ON — goal: ${a.goal}\nchecks: ${a.checks}${statusNote(a)}\nClick to view / stop`,
  };
}

/** What the Autonomous window shows for the slice.
 * @param {Autonomous} a
 * @returns {{ stateClass: string, stateText: string, goal: string, goalDisabled: boolean, showStop: boolean, startLabel: string }} */
export function autonomousWindow(a) {
  let stateClass = "auto-state";
  let stateText = "○ Off";
  if (a.active) {
    stateClass = "auto-state on";
    stateText = `● Running · ${a.checks} check${a.checks === 1 ? "" : "s"}${statusNote(a)}`;
  } else if (a.status === "complete") {
    stateText = "✓ Last goal completed.";
  }
  return {
    stateClass,
    stateText,
    goal: a.goal,
    goalDisabled: a.active,
    showStop: a.active,
    startLabel: a.active ? "Restart" : "Start",
  };
}

/** The Start step from the typed goal: an error to show, or the message to send.
 * @param {string} typed
 * @returns {{ error: string } | { message: { type: "autonomous_mode", action: "start", goal: string } }} */
export function autonomousStart(typed) {
  const goal = typed.trim();
  if (!goal) return { error: "Set a goal first." };
  return { message: { type: "autonomous_mode", action: "start", goal } };
}

/** The Stop message. @returns {{ type: "autonomous_mode", action: "stop" }} */
export function autonomousStop() {
  return { type: "autonomous_mode", action: "stop" };
}

/** Human-readable "when", short enough for a pill. A future time clamps to "0s ago".
 * @param {string | null} iso @param {number} now @returns {string} */
export function ago(iso, now) {
  if (!iso) return "never";
  const secs = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (secs < 90) return `${secs}s ago`;
  const mins = Math.round(secs / 60);
  return mins < 90 ? `${mins}m ago` : `${Math.round(mins / 60)}h ago`;
}

/** @param {PulseView} p @returns {"off" | "degraded" | "sleeping" | "found" | "armed"} */
function pulseState(p) {
  // degraded outranks everything except off: a sweep whose checks could not run never reads calm.
  if (!p.active) return "off";
  if (p.lastError) return "degraded";
  if (p.sleeping) return "sleeping";
  return p.found > 0 ? "found" : "armed";
}

/** @param {PulseView} p @param {string} state @param {number} now @returns {string} */
function pulseTitle(p, state, now) {
  if (!p.active)
    return "Pulse is off — nothing is watching for work that hasn't landed. Click to arm.";
  return [
    p.lastError ? `⚠ DEGRADED — a check could not run: ${p.lastError}` : "",
    p.lastError ? "findings below are INCOMPLETE, not a clean bill of health" : "",
    `Pulse ${state} · ${p.beats} beat(s)`,
    `last beat ${ago(p.lastBeatAt, now)}${p.found ? ` — ${p.found} new` : ""}`,
    p.suppressed ? `${p.suppressed} unchanged (suppressed)` : "nothing suppressed",
    p.sleeping
      ? "sleeping after quiet beats — any message wakes it"
      : `next beat ${p.nextBeatAt ? ago(p.nextBeatAt, now).replace(" ago", " from now") : "—"}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** The Pulse LED (`#pulse-btn` base "auto-pill pulse-pill"; `#pulse-dot` base "auto-dot", toggles "beating").
 * @param {PulseView} p @param {number} now
 * @returns {{ state: string, className: string, dotBeating: boolean, label: string, title: string }} */
export function pulseLed(p, now) {
  const state = pulseState(p);
  const classes = ["auto-pill", "pulse-pill"];
  if (p.active && !p.sleeping && state !== "degraded") classes.push("on");
  if (state === "found" || state === "sleeping" || state === "degraded") classes.push(state);
  return {
    state,
    className: classes.join(" "),
    dotBeating: state === "armed" || state === "found",
    label: `Pulse: ${state}`,
    title: pulseTitle(p, state, now),
  };
}

/** The toggle message for a click on the LED. @param {PulseView} p */
export function pulseToggle(p) {
  return { type: "pulse_mode", action: p.active ? "stop" : "start" };
}
