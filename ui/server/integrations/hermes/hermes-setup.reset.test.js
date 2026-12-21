// `hermes:setup --reset` unlinks only this install: its hermes block goes, the hub's shared
// profile files stay. Temp HOME and temp install, fake values; no `hermes` process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseJSON } from "../../../lib/json.js";
import { resetInstallHermes } from "./hermes-setup.reset.js";

test("reset removes this install's hermes block and leaves the shared profile's files", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "xm-reset-"));
  const oldHome = process.env.HOME;
  try {
    const home = path.join(tmp, "home");
    const profile = path.join(home, ".hermes", "profiles", "webapp");
    mkdirSync(profile, { recursive: true });
    const env = "API_SERVER_ENABLED=true\nAPI_SERVER_KEY=fake-key\nAPI_SERVER_PORT=8643\n";
    const yaml =
      "platform_toolsets:\n  api_server: [web, memory, skills]\nmcp_servers:\n  xenomoon: {}\n";
    const soul = "fake soul\n";
    writeFileSync(path.join(profile, ".env"), env);
    writeFileSync(path.join(profile, "config.yaml"), yaml);
    writeFileSync(path.join(profile, "SOUL.md"), soul);
    process.env.HOME = home;

    const install = path.join(tmp, "alpha-app-xm");
    mkdirSync(install);
    const cfg = { projects: { "/ws/alpha-app": { domain: "webapp" } }, hermes: { enabled: true } };
    writeFileSync(path.join(install, ".xenomoon.json"), JSON.stringify(cfg));

    const res = resetInstallHermes(install, () => {});

    assert.deepEqual(res, { ok: true });
    const after = /** @type {{ hermes?: unknown, projects?: unknown }} */ (
      parseJSON(readFileSync(path.join(install, ".xenomoon.json"), "utf8"))
    );
    assert.equal(after.hermes, undefined);
    assert.deepEqual(after.projects, cfg.projects);
    assert.equal(readFileSync(path.join(profile, ".env"), "utf8"), env);
    assert.equal(readFileSync(path.join(profile, "config.yaml"), "utf8"), yaml);
    assert.equal(readFileSync(path.join(profile, "SOUL.md"), "utf8"), soul);
  } finally {
    process.env.HOME = oldHome;
    rmSync(tmp, { recursive: true, force: true });
  }
});
