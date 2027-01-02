// Why a wait card is asked now (#230): the sentence the server builds for each wait it opens
// itself (a package change, an adopt, a rejected P0, a Publish review, a lost card). A wait an
// agent opens carries the agent's own why (op "flow" `why`, kept as `flow.waitWhy`); a red slice
// and a used budget keep theirs there too (tasks-store.slice.js, flow-machine.js overBudget).
// tasks-store.wait.js cardShown picks one; ui/lib/card-context.js refuses a card with none.
// Also what the owner gains and loses by each move a wait card offers (#350, moveTradeOff).
import { issueArg } from "../../../lib/issue-ref.js";

/** @typedef {import("../../../lib/question-preset.js").TradeOff} TradeOff */

/** @type {Readonly<Record<"package" | "records" | "adopt" | "p0" | "review" | "main", string>>} */
export const WAIT_WHY = Object.freeze({
  package:
    "An agent needs a package change the approved Design does not name; only the owner may allow it.",
  records:
    "An agent is about to change records, as the approved Design plans; each change of records waits for the owner's yes.",
  adopt:
    "Open pull requests already cite this issue; adopting them instead of building it again is the owner's call.",
  p0: "An agent rejected a P0 finding of the pull-request review; a P0 is let go only on the owner's word.",
  review:
    "The pull-request review still has findings and its fix rounds are used; merging with them, or one more round, is the owner's call.",
  main: "The review of the develop → main pull request found serious problems; merging it into main is the owner's call.",
});

/** The why of a wait whose card was lost and had no kept why (repairWaits, waitHold). */
export const LOST_CARD_WHY = "The earlier card of this wait was lost; this card replaces it.";

/** What a move to a step that is no plain return gives and costs, where the step decides it: from
 * Contract to Proof, and from Proof to Proof failed. @type {Readonly<Record<string, TradeOff>>} */
const STEP_TRADE_OFF = Object.freeze({
  proof: {
    upside: "Nothing has to be built: the issue goes straight to the check that it works.",
    downside: "If something does have to be built, it is found out only at that check.",
  },
  "proof-failed": {
    upside: "It is on record that this does not work, and the work on it can start again.",
    downside: "The issue needs another fix and a new proof before it can close.",
  },
});

/** The upside and the downside of a move out of Waiting for the owner (tasks-store.wait.js
 * moveOption): `back` the return to the step it stopped at, `drops` a move that cancels something.
 * General on purpose: they name no branch, path or id, and cannot know the case.
 * @param {string} to @param {{ back: boolean, drops: boolean }} move @returns {TradeOff} */
export function moveTradeOff(to, { back, drops }) {
  if (back)
    return {
      upside: "The issue goes on with everything that is already done and approved.",
      downside: "If the reason it stopped is not solved, it can stop at the same place again.",
    };
  if (drops)
    return {
      upside: "The plan can be changed before more work is built on it.",
      downside: "It takes longer: a Design must be written, reviewed and approved by you first.",
    };
  return (
    STEP_TRADE_OFF[to] ?? {
      upside: "The issue moves to the step you think fits, without finishing the one it is at.",
      downside: "What the skipped steps would have found or approved is missing later.",
    }
  );
}

/** The refusal of a move whose card did not open; nothing is kept (#230). The why is the one part the
 * caller can send, so that advice comes only when it is missing (#350).
 * @param {{ refusal?: string, noWhy?: boolean }} carded @param {string | number | undefined} issue */
export const cardRefused = ({ refusal, noWhy }, issue) =>
  `op "flow" refused: ${refusal}${noWhy ? ` Send the why with the move: {op:"flow", issue:${issueArg(issue)}, to:"waiting-owner", why:"<why the owner is asked now>"}.` : ""}`; // prettier-ignore
