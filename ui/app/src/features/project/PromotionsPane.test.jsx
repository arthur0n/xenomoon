// PromotionsPane (#147): a lesson row shows its last failure with "Promote now" as the retry, and a
// promoted lesson stays listed with its pull request link.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { appStore } from "../../core/store.js";
import PromotionsPane from "./PromotionsPane.jsx";

afterEach(() => {
  act(() => {
    appStore.dispatch({ type: "promotions", items: [] });
  });
  cleanup();
});

const PR = "https://github.com/owner/framework/pull/7";

void test("a failed lesson shows its error and Promote now; a promoted one shows its pull request link", () => {
  /** @type {import("../../../../lib/types.js").Promotion[]} */
  const items = [
    {
      id: "p1",
      kind: "library",
      name: "findings/a",
      status: "approved",
      at: "t",
      error: "push failed",
    },
    { id: "p2", kind: "library", name: "findings/b", status: "promoted", at: "t", pr: PR },
  ];
  act(() => {
    appStore.dispatch({ type: "promotions", items });
  });
  const { container } = mount(<PromotionsPane send={() => {}} />);
  const [failed, done] = container.querySelectorAll(".promo-row");
  assert.equal(failed?.querySelector(".promo-error")?.textContent, "push failed");
  assert.equal(failed?.querySelector(".promo-actions button")?.textContent, "Promote now");
  assert.equal(done?.querySelector("a.promo-pr")?.getAttribute("href"), PR);
  assert.equal(done?.querySelector(".promo-error"), null);
});
