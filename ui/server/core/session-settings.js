// The inline settings every framework session starts with (#161), written once: the SDK `query`
// option `settings` (session.js) and the `claude --settings` JSON doctor prints (doctor-hooks.js).
// An empty `attribution.commit` hides the Co-Authored-By trailer (Agent SDK 0.3.332 sdk.d.ts:7678);
// inline settings are the flag layer, above user/project/local (sdk.d.ts:3306-3308).

/** @type {Readonly<{ attribution: Readonly<{ commit: string }> }>} */
export const SESSION_SETTINGS = Object.freeze({ attribution: Object.freeze({ commit: "" }) });

/** The same settings as the JSON string `claude --settings <file-or-json>` takes. */
export const SESSION_SETTINGS_JSON = JSON.stringify(SESSION_SETTINGS);
