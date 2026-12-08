// #140: new.js refuses a bad --github-* flag set before any write to the project or the install.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const INSTALL_CFG = path.join(here, "..", "..", "..", ".xenomoon.json");

/** @returns {string | null} */
const installCfg = () => (existsSync(INSTALL_CFG) ? readFileSync(INSTALL_CFG, "utf8") : null);

test("a bad github flag set exits 1 naming the flag, and writes neither project nor install", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-new-github-")));
  const target = path.join(dir, "acme-api");
  const before = installCfg();
  // The registry is written by doctor, after new.js is past its refusals: a regression guard.
  const registry = path.join(dir, "installs.json");
  writeFileSync(registry, '{"version":1,"installs":{}}\n');
  const registryBefore = readFileSync(registry, "utf8");
  try {
    for (const [flags, re] of /** @type {[string[], RegExp][]} */ ([
      [["--github-user=acme-bot"], /^new: --github-user and --github-commit-email go together/m],
      [
        [
          "--github-user",
          "acme-bot",
          "--github-commit-email",
          "dev@example.invalid",
          "--github-issues-repo=acme",
        ],
        /^new: --github-issues-repo is invalid: .* e\.g\. --github-issues-repo=acme-co\/acme-issues$/m,
      ],
      [["--no-agent-push"], /^new: --no-agent-push needs --github-user/m],
      [
        ["--github-user=", "--github-commit-email=dev@example.invalid"],
        /^new: --github-user is invalid: .* e\.g\. --github-user=acme-bot$/m,
      ],
    ])) {
      const r = spawnSync(
        "node",
        [path.join(here, "new.js"), target, "--domain=no-such-domain", ...flags],
        {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 20_000,
          env: { ...process.env, XENOMOON_REGISTRY: registry },
        },
      );
      assert.equal(r.status, 1, r.stderr);
      assert.match(r.stderr, re);
      // The domain is refused only LATER (loadDomain, before any write): its message appearing
      // means the early exit is gone. A real domain here would install into this checkout.
      assert.doesNotMatch(r.stderr, /no-such-domain/);
      assert.equal(existsSync(target), false);
      assert.equal(installCfg(), before);
      assert.equal(readFileSync(registry, "utf8"), registryBefore);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
