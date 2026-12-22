// lint-chat-entries (#176): a chat list written, changed in place or grown by hand is refused with the
// message that names addEntry; an entry added through addEntry/addEntries, an empty start list, a
// pure copy and a read of the chat pass.
import { describe, it } from "node:test";
import { RuleTester } from "eslint";
import { chatEntries } from "./lint-chat-entries.js";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester();
const error = { messageId: "addEntry" };
/** @param {string} code @param {number} [n] */
const refused = (code, n = 1) => ({ code, errors: Array.from({ length: n }, () => error) });

tester.run("chat-entries", chatEntries, {
  valid: [
    { code: `const next = { ...s, chat: addEntry(s.chat, entry) };` },
    { code: `setState({ chat: addEntries(s.chat, msg.entries ?? []) });` },
    { code: `const start = { chat: [] };` },
    { code: `const a = { chat }; const b = { chat: s.chat }; const { chat: rows = [] } = s;` },
    { code: `const copy = [...s.chat];` },
    { code: `const rows = s.chat.map((e) => e); const kept = s.chat.filter(Boolean);` },
    { code: `const n = s.chat.length; draw(s.chat);` },
    { code: `const list = [...rows, x]; other.push(x); Object.assign(target, s.chat);` },
  ],
  invalid: [
    refused(`s.chat = rows;`),
    refused(`s.chat[0] = entry;`),
    refused(`const next = { ...s, chat: [...s.chat, { kind: "banner", text }] };`, 2),
    refused(`const next = { "chat": [entry] };`),
    refused(`setState({ chat: ok ? rows : [] });`),
    refused(`setState({ chat: s.chat.concat(entry) }); `, 2),
    refused(`s.chat.push(entry);`),
    refused(`s.chat.unshift(entry);`),
    refused(`s.chat.splice(0, 1);`),
    refused(`s.chat.sort(byTime);`),
    refused(`s.chat.reverse();`),
    refused(`s.chat.fill(entry);`),
    refused(`s.chat.copyWithin(0, 1);`),
    refused(`s.chat.pop();`),
    refused(`s.chat.shift();`),
    refused(`Object.assign(s.chat, more);`),
    refused(`const chat2 = [{ kind: "user", text }, ...s.chat];`),
    refused(`const next = s.chat.concat([entry]);`),
    refused(`const next = Array.from(s.chat).concat(entry);`),
    refused(`const next = s.chat.toSpliced(0, 0, entry);`),
    refused(`const next = s.chat.with(0, entry);`),
  ],
});
