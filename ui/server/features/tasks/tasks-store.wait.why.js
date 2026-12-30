// Why a wait card is asked now (#230): the sentence the server builds for each wait it opens
// itself (a package change, an adopt, a rejected P0, a Publish review, a lost card). A wait an
// agent opens carries the agent's own why (op "flow" `why`, kept as `flow.waitWhy`); a red slice
// and a used budget keep theirs there too (tasks-store.slice.js, flow-machine.js overBudget).
// tasks-store.wait.js cardShown picks one; ui/lib/card-context.js refuses a card with none.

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
