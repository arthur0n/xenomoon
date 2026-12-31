// RunningStrip (#107): a running chip's description is shortened by shortenPath with the project
// folders from the project info; the strip is rendered alone, not the page.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { projectInfo } from "../../core/project-info.js";
import { initialState } from "../../core/state.js";
import { appStore } from "../../core/store.js";
import RunningStrip from "./RunningStrip.jsx";
import { foldRunningSnapshot } from "../../core/reducer.running.js";

beforeEach(() => {
  projectInfo.api.setState({ dir: "/p", folders: { project: "/p" }, project: null }, true);
});
afterEach(() => {
  cleanup();
  appStore.update(() => initialState());
  projectInfo.api.setState({ dir: "", folders: {}, project: null }, true);
});

void test("a running chip shows the path inside the project folder short", () => {
  const running = [
    { id: "r1", label: "Explore", desc: "read /p/src/app/main.js", started: 0, background: false },
  ];
  appStore.update((s) => ({ ...s, running }));
  const { container } = mount(<RunningStrip send={() => {}} />);
  const target = container.querySelector(".running-agent .running-target")?.textContent;
  assert.equal(target, "read src/app/main.js");
});

void test("a publish's line shows its part, a refresh changes it, and its stop sends stop_task (#345)", () => {
  const line = (/** @type {string} */ desc) => ({ taskId: "publish:7", toolUseId: "publish:7", label: "publish", desc, started: 0, background: true }); // prettier-ignore
  appStore.update((s) => foldRunningSnapshot(s, [line("#7: part 1 of 5")]));
  /** @type {object[]} */
  const sent = [];
  const { container } = mount(<RunningStrip send={(m) => sent.push(m)} />);
  const target = () => container.querySelector(".running-agent .running-target")?.textContent;
  assert.equal(target(), "#7: part 1 of 5");
  act(() => {
    appStore.update((s) => foldRunningSnapshot(s, [line("#7: part 2 of 5")]));
  });
  assert.equal(target(), "#7: part 2 of 5");
  const stop = /** @type {HTMLButtonElement} */ (container.querySelector(".chip-stop"));
  assert.equal(stop.title, "Stop this publish");
  act(() => {
    stop.click();
  });
  assert.deepEqual(sent, [{ type: "stop_task", taskId: "publish:7" }]);
});
