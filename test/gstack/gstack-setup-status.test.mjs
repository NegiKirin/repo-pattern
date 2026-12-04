import "../fixtures/offline-guard.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { resolveGstackCheckout, setupGstack } from "../../src/gstack/gstack.mjs";
import { test } from "node:test";


test("gstack setup status checks", async () => {
  // protects=dry-run reports unmanaged browser status without writes; fails_when=dry-run reports browser readiness or changes the target; no_claim=live setup and browser availability.
  const target = await fs.mkdtemp(path.join(process.cwd(), ".gstack-setup-status-test-"));
  try {
    const before = await fs.readdir(target);
    const setup = await setupGstack({ target, dryRun: true, silent: true, expectedCommit: null, resolveCheckout: (options) => resolveGstackCheckout({ ...options, expectedCommit: null, globalCheckout: path.join(path.dirname(target), "missing-global"), clone: () => { throw new Error("gstack fixture clone escape"); } }) });
    assert.equal(setup.status, "dry-run");
    assert.equal(setup.browserStatus, "unmanaged");
    assert.deepEqual(await fs.readdir(target), before);
  } finally {
    await fs.rm(target, { recursive: true, force: true });
  }
});
