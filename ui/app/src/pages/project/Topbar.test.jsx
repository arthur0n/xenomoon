// The top bar's status stream (/api/status/stream): it still shows "stuck since" while the project
// is stuck, and each message's live session keys reach the store for the board (#271).
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { appStore } from "../../core/store.js";
import { initialState } from "../../core/state.js";
import { stuckLabel } from "../../core/format.js";
import { StuckNote } from "./Topbar.jsx";

/** The one fake stream the note opens. */
class FakeSource {
  /** @type {FakeSource[]} */
  static made = [];
  /** @type {((e: { data: string }) => void) | null} */
  onmessage = null;
  closed = false;
  /** @param {string} url */
  constructor(url) {
    this.url = url;
    FakeSource.made.push(this);
  }
  close() {
    this.closed = true;
  }
  /** @param {object} data */
  emit(data) {
    act(() => this.onmessage?.({ data: JSON.stringify(data) }));
  }
}
/** @type {Record<string, unknown>} */ (globalThis).EventSource = FakeSource;

afterEach(() => {
  cleanup();
  FakeSource.made = [];
  appStore.update(() => initialState());
});

test("one stream: a stuck status shows 'stuck since', and its live keys reach the store", () => {
  const { container } = mount(<StuckNote />);
  assert.equal(FakeSource.made.length, 1);
  const es = /** @type {FakeSource} */ (FakeSource.made[0]);
  assert.equal(es.url, "/api/status/stream");
  assert.equal(container.textContent, "");
  const since = "2026-12-26T06:00:00.000Z";
  es.emit({ state: "stuck", since, sessionList: [{ key: "k1" }, { key: "k2" }] });
  assert.equal(container.textContent, stuckLabel(since));
  assert.deepEqual(appStore.getState().liveKeys, ["k1", "k2"]);
  es.emit({ state: "idle", sessionList: [{ key: "k1" }] });
  assert.equal(container.textContent, "");
  assert.deepEqual(appStore.getState().liveKeys, ["k1"]);
});
