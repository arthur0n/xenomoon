// Which Hermes profile and port an install uses: the hub's one profile, unless a flag or a
// saved value says otherwise.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveInstallIdentity } from "./hermes-identity.js";

test("no flag and no saved value: the hub's one profile and port, whatever the domain", () => {
  for (const domain of ["webapp", "expoapp", "framework", "coghatch", "default"]) {
    const id = resolveInstallIdentity(
      /** @type {any} */ ({ saved: {}, domain, projectDir: `/ws/alpha-${domain}` }),
    );
    assert.deepEqual(id, { profile: "webapp", port: "8643" }, domain);
  }
});

test("what an install already saved wins — nothing is moved underneath it", () => {
  const id = resolveInstallIdentity({
    saved: { profile: "chosen", apiUrl: "http://localhost:9001" },
  });
  assert.deepEqual(id, { profile: "chosen", port: "9001" });
});

test("explicit flags beat everything", () => {
  const id = resolveInstallIdentity({
    flagProfile: "chosen",
    flagPort: "9999",
    saved: { profile: "webapp", apiUrl: "http://localhost:8643" },
  });
  assert.deepEqual(id, { profile: "chosen", port: "9999" });
});
