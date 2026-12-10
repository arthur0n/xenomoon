// TokensPane: a failed /api/usage load shows the error with "Try again", which loads again.
import { cleanup, domWindow, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import TokensPane from "./TokensPane.jsx";
import { usage } from "./usage-data.js";

afterEach(cleanup);

void test("a failed load shows the error and Try again, which loads again", async (t) => {
  /** @type {import("./usage-data.js").UsageResult[]} */
  const answers = [{ ok: false }];
  const load = t.mock.method(usage, "load", () =>
    answers.length ? Promise.resolve(answers.shift()) : new Promise(() => {}),
  );
  const { container } = mount(<TokensPane />);
  await act(async () => {
    await Promise.resolve();
  });
  assert.equal(container.querySelector(".load-error-text")?.textContent, "failed to load");
  const event = /** @type {Event} */ (
    /** @type {unknown} */ (new domWindow.MouseEvent("click", { bubbles: true }))
  );
  act(() => {
    container.querySelector(".load-error button")?.dispatchEvent(event);
  });
  assert.equal(load.mock.callCount(), 2, "Try again loads /api/usage again");
  assert.equal(container.textContent, "loading…");
});
