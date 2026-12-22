// eslint rule xenomoon/chat-entries (#176): on the page (ui/app/src) a chat entry enters a chat list
// only through addEntry or addEntries (ui/app/src/core/chat-entries.js), which put it in its place by
// server time and counter. Refused: an assignment to a `.chat` member or into it (`s.chat = …`,
// `s.chat[0] = …`); a `chat:` property whose value is not an addEntry/addEntries call, a name or a
// member read passed through unchanged (an empty start list `[]` passes: it adds no entry); a call
// that changes a `.chat` list in place (push, unshift, splice, sort, reverse, fill, copyWithin, pop,
// shift) or `Object.assign(x.chat, …)`; a new list built from `.chat` plus more (`[...x.chat, e]`,
// `x.chat.concat(e)`, `Array.from(x.chat).concat(e)`, `x.chat.toSpliced(…)`, `x.chat.with(…)`).
// A pure copy or read passes (`[...x.chat]`, `x.chat.map(…)`, `x.chat.length`, `f(x.chat)`).
// A write through a local alias (`const rows = s.chat; rows.push(e)`) is not followed: human
// judgment, because an alias cannot be followed by syntax.
// eslint.config.js runs it on ui/app/src, except chat-entries.js itself and the tests.

/** @typedef {import("estree").Node} Node */

/** The array methods that change a list in place. */
const MUTATORS = new Set(["push", "unshift", "splice", "sort", "reverse", "fill", "copyWithin", "pop", "shift"]); // prettier-ignore
/** The array methods that build a new list with more or other entries. */
const GROWERS = new Set(["concat", "toSpliced", "with"]);
/** The calls a `chat:` property may take its value from. */
const ADDERS = new Set(["addEntry", "addEntries"]);

/** @param {Node | null | undefined} node @returns {boolean} */
function isChatName(node) {
  if (!node) return false;
  if (node.type === "Identifier") return node.name === "chat";
  return node.type === "Literal" && node.value === "chat";
}

/** `<anything>.chat` (or `chat` itself). @param {Node | null | undefined} node @returns {boolean} */
function isChatList(node) {
  if (!node) return false;
  if (node.type === "Identifier") return node.name === "chat";
  if (node.type !== "MemberExpression") return false;
  return node.computed ? node.property.type === "Literal" && isChatName(node.property) : isChatName(node.property); // prettier-ignore
}

/** The name a call's callee ends in (`f` of `f()` or `a.f()`), or "".
 * @param {Node} callee @returns {string} */
function calleeName(callee) {
  if (callee.type === "Identifier") return callee.name;
  if (callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier") return callee.property.name; // prettier-ignore
  return "";
}

/** `<object>.<name>(…)` with a name from `names`: the object, else null.
 * @param {Node} node @param {Set<string>} names @returns {Node | null} */
function methodTarget(node, names) {
  if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return null;
  return names.has(calleeName(node.callee)) ? /** @type {Node} */ (node.callee.object) : null;
}

/** A `.chat` list or a plain copy of it (`[...x.chat]`, `Array.from(x.chat)`, `x.chat.slice()`).
 * @param {Node} node @returns {boolean} */
function isChatCopy(node) {
  if (isChatList(node)) return true;
  if (node.type === "ArrayExpression") {
    const [only] = node.elements;
    return node.elements.length === 1 && only?.type === "SpreadElement" && isChatList(only.argument); // prettier-ignore
  }
  if (node.type !== "CallExpression") return false;
  const from = node.callee.type === "MemberExpression" && calleeName(node.callee) === "from";
  if (from && node.arguments[0]) return isChatList(node.arguments[0]);
  const sliced = methodTarget(node, new Set(["slice"]));
  return sliced !== null && isChatList(sliced);
}

/** A `chat:` value that passes: an addEntry/addEntries call, a name or member read, or `[]`.
 * @param {Node} value @returns {boolean} */
function isAllowedChatValue(value) {
  if (value.type === "CallExpression") return ADDERS.has(calleeName(value.callee));
  if (value.type === "Identifier" || value.type === "MemberExpression") return true;
  return value.type === "ArrayExpression" && value.elements.length === 0;
}

/** @param {Node} target @returns {boolean} an assignment target that is a `.chat` list or inside one */
function writesChat(target) {
  for (let n = target; n.type === "MemberExpression"; n = /** @type {Node} */ (n.object)) {
    if (isChatList(n)) return true;
  }
  return false;
}

/** @type {import("eslint").Rule.RuleModule} */
export const chatEntries = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A chat entry enters the page's chat only through addEntry or addEntries (ui/app/src/core/chat-entries.js).",
    },
    schema: [],
    messages: {
      addEntry:
        "Add a chat entry with addEntry(list, entry) or addEntries(list, entries) from core/chat-entries.js: they put each entry in its place by server time and counter. Never write, build or grow the chat list yourself.",
    },
  },
  create(context) {
    /** @param {Node} node */
    const report = (node) => {
      context.report({ node, messageId: "addEntry" });
    };
    return {
      AssignmentExpression(node) {
        if (writesChat(node.left)) report(node);
      },
      Property(node) {
        if (node.parent?.type === "ObjectPattern" || !isChatName(node.key)) return;
        if (!isAllowedChatValue(/** @type {Node} */ (node.value))) report(node);
      },
      ArrayExpression(node) {
        const spreadsChat = node.elements.some((e) => e?.type === "SpreadElement" && isChatList(e.argument)); // prettier-ignore
        if (spreadsChat && node.elements.length > 1) report(node);
      },
      CallExpression(node) {
        const mutated = methodTarget(node, MUTATORS);
        const grown = methodTarget(node, GROWERS);
        const assigned =
          node.callee.type === "MemberExpression" &&
          node.callee.object.type === "Identifier" &&
          node.callee.object.name === "Object" &&
          calleeName(node.callee) === "assign" &&
          node.arguments[0] !== undefined &&
          isChatList(/** @type {Node} */ (node.arguments[0]));
        if ((mutated && isChatList(mutated)) || (grown && isChatCopy(grown)) || assigned) report(node); // prettier-ignore
      },
    };
  },
};
