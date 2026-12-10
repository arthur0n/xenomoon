// JSON helper. `JSON.parse` returns `any`; this funnels the result through `unknown` so every call
// site must cast it explicitly, which keeps the no-unsafe-* lint rules satisfied instead of letting
// `any` leak across the codebase. `JSON` is a global in both the browser and Node, so this module is
// environment-agnostic. The pages' requests live in ui/app/src/core/request.js.

/** @param {unknown} s @returns {unknown} */
export const parseJSON = (s) => JSON.parse(/** @type {string} */ (s));
