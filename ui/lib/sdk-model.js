// The model name the framework hands to the Claude Agent SDK. The owner picks a short name
// (`orchestratorModel`: opus or fable); a short name in this table is sent as its full id.

/** Short name -> full model id sent to the SDK.
 * Why: Claude Code 2.1.355-2.1.357 resolves the alias `opus` to 5.5 unreliably (measured 2026-12-23/24). */
const FULL_IDS = /** @type {Readonly<Record<string, string>>} */ ({ opus: "claude-opus-5-6" });

/** The model name to send to the SDK: a short name in the table becomes its full id; any other
 * name (sonnet, haiku, fable, a full id) passes through unchanged. Every call site has a string.
 * @param {string} model @returns {string} */
export function sdkModel(model) {
  return (Object.hasOwn(FULL_IDS, model) ? FULL_IDS[model] : undefined) ?? model;
}
