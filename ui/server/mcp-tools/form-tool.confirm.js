// The form's `confirm` field (#350): the owner confirms what the note above it says. It is the only
// choice that needs no upside and no downside, because the tool writes its picks and no agent can
// word them. The page gets a normal required select, so it draws and answers it like any other.

/** @typedef {import("../../lib/types.js").FormField} FormField */
/** A field as an agent sends it: a page's field, or a `confirm`.
 * @typedef {Omit<FormField, "type"> & { type: FormField["type"] | "confirm" }} SentField */

/** The fixed picks of a confirmation, in order. */
export const CONFIRM_PICKS = [
  { label: "Right", description: "Confirms everything in the note above." },
  { label: "Something is wrong", description: "Confirms nothing; the agent asks what is wrong." },
  { label: "Not needed", description: "Confirms nothing; the agent leaves this out." },
];

/** Why the confirm field of `fields` is refused, or undefined (none, or one that is in order).
 * @param {readonly SentField[]} fields @returns {string | undefined} */
export function confirmRefusal(fields) {
  const at = fields.findIndex((f) => f.type === "confirm");
  if (at < 0) return undefined;
  const id = `"${fields[at]?.id}"`;
  if (fields.some((f, i) => f.type === "confirm" && i > at))
    return "form refused: it has more than one confirm field; a form takes one, for everything in the note above it. Nothing was shown."; // prettier-ignore
  if (!fields.slice(0, at).some((f) => f.type === "note"))
    return `form refused: no note stands before the confirm field ${id}; put what the owner confirms in a note above it. Nothing was shown.`; // prettier-ignore
  if (fields[at]?.options)
    return `form refused: the confirm field ${id} has options; the tool writes its picks (${CONFIRM_PICKS.map((p) => p.label).join(", ")}). For a choice of your own use a select. Nothing was shown.`; // prettier-ignore
  return undefined;
}

/** The fields as the page gets them: a confirm becomes a required select with the fixed picks and
 * nothing picked. @param {readonly SentField[]} fields @returns {FormField[]} */
export const pageFields = (fields) =>
  fields.map((f) =>
    f.type === "confirm"
      ? { id: f.id, label: f.label, type: "select", required: true, options: CONFIRM_PICKS }
      : { ...f, type: f.type },
  );
