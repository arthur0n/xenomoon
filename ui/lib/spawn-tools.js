// The names of the SDK's sub-agent spawn tool: "Agent", and "Task", its former name. The one list
// read by the main-loop role gate (ui-control.js), the approver's flow and pause rules
// (session-permissions.js) and the stream tracker. A message to a running agent (SendMessage) is
// not a spawn.

/** @type {ReadonlySet<string>} */
export const SPAWN_TOOLS = new Set(["Agent", "Task"]);
