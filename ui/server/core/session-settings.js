// The inline settings every framework session starts with (#161), written once: the SDK `query`
// option `settings` (session.js) and the `claude --settings` JSON doctor prints (doctor-hooks.js).
// An empty `attribution.commit` hides the Co-Authored-By trailer (Agent SDK 0.3.332 sdk.d.ts:7678);
// inline settings are the flag layer, above user/project/local (sdk.d.ts:3306-3308).

/** @type {Readonly<{ attribution: Readonly<{ commit: string }> }>} */
export const SESSION_SETTINGS = Object.freeze({ attribution: Object.freeze({ commit: "" }) });

/** The same settings as the JSON string `claude --settings <file-or-json>` takes. */
export const SESSION_SETTINGS_JSON = JSON.stringify(SESSION_SETTINGS);

/**
 * Built-in tools the framework never uses, removed from every project session (#257): each one's
 * definition is re-read on every request. The SDK `query` option `disallowedTools` drops a tool
 * from the model's context (Agent SDK 0.3.357 sdk.d.ts:1924-1929).
 * @type {readonly string[]}
 */
export const SESSION_DISALLOWED_TOOLS = Object.freeze([
  "Workflow",
  "ScheduleWakeup",
  "ReportFindings",
  "AskUserQuestion",
]);
