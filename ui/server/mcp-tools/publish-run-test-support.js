// The publish tool as the tests before #345 called it: the tool answers "started" and its result comes
// later as its own message; this helper waits for the run's end and answers that result, so a
// test reads the same text it read when the call held the chat. A refusal at once is answered as is.
import { makePublishTool } from "./publish-tool.js";

/** @typedef {{ content: { type: "text", text: string }[] }} Answer */
/** The header of the result message (publish-tool.runs.js resultTurn). */
const HEAD = /^\[Publish of [^\]]+ ended\]\n\n/;

/** A publish tool whose handler answers the run's result. `pushed` lists every result message.
 * @param {Parameters<typeof makePublishTool>[0]} send @param {Parameters<typeof makePublishTool>[1]} [deps]
 * @param {Parameters<typeof makePublishTool>[2]} [key] */
export function publishTool(send, deps, key) {
  /** @type {string[]} */ const pushed = [];
  /** @type {((text: string) => void)[]} */ const waiting = [];
  const t = makePublishTool(send, deps, key, (m) => {
    const c = /** @type {{ text?: string }[]} */ (m.message.content);
    const text = (c[0]?.text ?? "").replace(HEAD, "");
    pushed.push(text);
    waiting.shift()?.(text);
  });
  return {
    pushed,
    /** @param {{ issue: string | number, retry?: boolean, stop?: boolean }} input @param {unknown} [_extra]
     * @returns {Promise<Answer>} */
    handler: async (input, _extra) => {
      const result = /** @type {Promise<string>} */ (
        new Promise((resolve) => {
          waiting.push(resolve);
        })
      );
      const r = /** @type {Answer} */ (await t.handler({ retry: undefined, stop: undefined, ...input }, {})); // prettier-ignore
      const text = r.content[0]?.text ?? "";
      if (!text.startsWith("STARTED:")) {
        waiting.pop();
        return r;
      }
      return { content: [{ type: "text", text: await result }] };
    },
  };
}
