// RunningStrip (#107): a running chip's description is shortened by shortenPath with the project
// folders from the project info; the strip is rendered alone, not the page.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { projectInfo } from "../../core/project-info.js";
import { initialState } from "../../core/state.js";
import { appStore } from "../../core/store.js";
import RunningStrip from "./RunningStrip.jsx";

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
