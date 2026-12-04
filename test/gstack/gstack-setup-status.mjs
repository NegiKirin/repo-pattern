import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { gstackStatePath, resolveGstackCheckout, setupGstack } from "../../src/gstack/gstack.mjs";

export async function runGstackSetupStatusChecks(target, resolveCheckout) {
  // protects=fresh setup ignores absent, 0, and 1 skip-variable values and reports unmanaged browser status; fails_when=any value enables provisioning or persists a provisioning decision; no_claim=fixture does not prove live upstream browser behavior.
  const originalSkip = process.env.GSTACK_SKIP_PLAYWRIGHT;
  const freshTargets = [];
  const globalCheckout = await fs.mkdtemp(path.join(path.dirname(target), "gstack-status-global-"));
  await fs.cp(path.join(target, ".claude", "skills", "gstack"), globalCheckout, { recursive: true });
  try {
    for (const value of [undefined, "0", "1"]) {
      const freshTarget = await fs.mkdtemp(path.join(path.dirname(target), `fresh-skip-${value ?? "absent"}-`));
      freshTargets.push(freshTarget);
      await fs.mkdir(path.join(freshTarget, ".claude", "skills"), { recursive: true });
      await fs.writeFile(path.join(freshTarget, ".claude", "settings.json"), "{}");
      const fixtureResolver = resolveCheckout || ((options) => resolveGstackCheckout({ ...options, expectedCommit: null, globalCheckout, clone: () => { throw new Error("gstack fixture clone escape"); } }));
      if (value === undefined) delete process.env.GSTACK_SKIP_PLAYWRIGHT;
      else process.env.GSTACK_SKIP_PLAYWRIGHT = value;
      const setup = await setupGstack({ target: freshTarget, silent: true, resolveCheckout: fixtureResolver, expectedCommit: null });
      assert.equal(setup.status, "installed", `${JSON.stringify(setup)} (${value ?? "absent"})`);
      assert.equal(setup.browserStatus, "unmanaged");
      const persisted = JSON.parse(await fs.readFile(path.join(gstackStatePath(freshTarget), "state.json"), "utf8"));
      assert.equal(persisted.browserStatus, "unmanaged");
      assert.equal(Object.hasOwn(persisted, "browserSkipped"), false);
    }
  } finally {
    if (originalSkip === undefined) delete process.env.GSTACK_SKIP_PLAYWRIGHT;
    else process.env.GSTACK_SKIP_PLAYWRIGHT = originalSkip;
    for (const freshTarget of freshTargets) await fs.rm(freshTarget, { recursive: true, force: true });
    await fs.rm(globalCheckout, { recursive: true, force: true });
  }
}
