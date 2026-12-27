// The owner's rule on a design tool screen (#222): when his switch for that screen is on in the
// calling session, the reply his rule gives goes through the SAME applier as his click (oneScreen in
// design-tool.js: the same decide, the same per-issue lock and stale-record check, the same tool
// reply), no screen is shown, and one line goes to his list (owner-rules.js) and to his chat as a
// status notice. Nothing of it reaches the agent: its tool reply is the reply of the owner's click.
import { addOwnerRuleLine, ownerSwitches } from "../core/owner-rules.js";
import { issueLabel } from "../../lib/issue-ref.js";

/** @typedef {import("../../lib/types.js").Reply} Reply */
/** @typedef {import("../../lib/types.js").ApplyOutcome} ApplyOutcome */
/** @typedef {import("../../lib/types.js").DesignScreen} DesignScreen */
/** @typedef {import("../core/owner-rules.js").RulesHolder} RulesHolder */
/** The calling session, read at call time (ui-server.js: the live session of the session's key);
 * undefined when there is none (a test, a session already gone).
 * @typedef {() => RulesHolder | undefined} OwnerOf */
/** A screen's show step, as oneScreen takes it.
 * @typedef {(apply: (reply: Reply) => ApplyOutcome) => Promise<Reply | undefined>} Show */
/** The reply the owner's rule gives on a screen, and the line that tells him so.
 * @typedef {{ reply: Reply, line: string }} RuleAnswer */

/** No session: no switch is on. @type {OwnerOf} */
export const noOwner = () => undefined;

/**
 * The show step of one screen under the owner's switch `which`. Switch on (read now, so a switch
 * changed mid-session counts on the next call): `rule()`'s reply is applied as his click; when it
 * is taken, no screen is shown and `rule().line` goes to his list and his chat. Switch off, no
 * session, or the reply not taken (the record changed): `show`, the screen as today.
 * Slice 3 (the Design approval) calls it the same way, with `which` "design".
 * @param {OwnerOf} owner @param {"findings" | "design"} which @param {() => RuleAnswer} rule
 * @param {Show} show @returns {Show} */
export function showOrRule(owner, which, rule, show) {
  return async (apply) => {
    const ls = owner();
    if (ls && ownerSwitches(ls)[which]) {
      const { reply, line } = rule();
      if (apply(reply).applied) {
        addOwnerRuleLine(ls, line);
        ls.send({ type: "status", text: line, ownerRule: true });
        return reply;
      }
    }
    return show(apply);
  };
}

/**
 * The findings rule: each kept finding the agent agrees with is "change", each it disagrees with
 * is "leave"; drops stay dropped. With nothing kept, the "0 kept, N dropped" screen is OK'd.
 * The reply has the exact shape of the page's click on that screen.
 * @param {DesignScreen & { screen: "findings" }} input the findings screen as it would be shown
 * @returns {RuleAnswer} */
export function findingsRule(input) {
  const dropped = input.dropped?.length ?? 0;
  if (input.findings.length === 0 && dropped > 0)
    return {
      reply: { values: { noneKeptOk: true } },
      line: `${issueLabel(input.issue)} findings: 0 kept, ${dropped} dropped: OK'd by your rule`,
    };
  /** @type {Record<string, "change" | "leave">} */
  const findings = {};
  for (const f of input.findings) findings[f.id] = f.view === "agree" ? "change" : "leave";
  const changed = input.findings.filter((f) => findings[f.id] === "change").length;
  const left = input.findings.length - changed;
  return {
    reply: { values: { findings } },
    line: `${issueLabel(input.issue)} findings: ${changed} changed, ${left} left, ${dropped} dropped: answered by your rule`,
  };
}

/**
 * The Design rule: every asked slice "approve", the exact shape of the page's click on the Design
 * screen. A slice approved before (#292) is not asked; with none asked on a re-showing, the changed
 * lines are approved.
 * @param {DesignScreen & { screen: "design" }} input the Design screen as it would be shown
 * @returns {RuleAnswer} */
export function designRule(input) {
  /** @type {Record<string, "approve">} */
  const slices = {};
  const asked = input.slices.filter((s) => !s.approved);
  for (const s of asked) slices[String(s.n)] = "approve";
  const onlyLines = asked.length === 0 && !!input.changed;
  const before = input.slices.length - asked.length;
  const what = onlyLines ? "the changed lines" : `${asked.length} slices`;
  return {
    reply: { values: onlyLines ? { slices, lines: "approve" } : { slices } },
    line: `${issueLabel(input.issue)} Design: ${what} approved${before ? ` (${before} approved before)` : ""}: answered by your rule`,
  };
}
