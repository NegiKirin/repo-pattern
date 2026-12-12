import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { doctorProject } from "../../src/doctor.mjs";
import { printDoctor } from "../../src/ui/reports.mjs";
import { gstackCheckoutPath, gstackStatePath, resolveGstackCheckout, validateProjectGstack } from "../../src/gstack/gstack.mjs";
import { provisionProject } from "../../src/setup/provision.mjs";
import { commitGstackFixture, installGstackSafetyFixture, installGstackUpstreamSetupFixture } from "../fixtures/fixtures.mjs";

export async function runGstackDoctorChecks(target, sourceRoot, resolveCheckout = null) {
  const originalHome = process.env.HOME;
  const isolatedHome = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-gstack-doctor-home-"));
  process.env.HOME = isolatedHome;
  try {
    if (sourceRoot) {
      const checkout = gstackCheckoutPath(target);
      if (!await fs.access(checkout).then(() => true, () => false)) {
        await fs.mkdir(checkout, { recursive: true });
        await installGstackUpstreamSetupFixture(checkout);
        await installGstackSafetyFixture(checkout);
        await fs.writeFile(path.join(checkout, "SKILL.md"), "Fixture gstack\n");
        await fs.mkdir(path.join(checkout, "review"), { recursive: true });
        await fs.writeFile(path.join(checkout, "review", "SKILL.md"), "Fixture review\n");
        spawnSync("git", ["init", "--quiet"], { cwd: checkout });
        commitGstackFixture(checkout);
      }
      const fixtureResolver = resolveCheckout || ((options) => resolveGstackCheckout({ ...options, expectedCommit: null, globalCheckout: path.join(isolatedHome, "missing-global"), clone: () => { throw new Error("gstack fixture clone escape"); } }));
      await provisionProject({ sourceRoot, target, setupPipeline: "gstack", migrate: true, applyRules: false, resolveGstackCheckout: fixtureResolver });
    }


  const output = [];
  const previousLog = console.log;
  console.log = (...args) => output.push(args.join(" "));
  try {
    // protects=doctor reports the exact non-failing unmanaged-browser notice; fails_when=doctor claims browser readiness or fails on absent browser; no_claim=doctor fixtures do not verify browser readiness.
    await doctorProject(target, { verbose: true, output: { doctor: printDoctor } });
    assert.match(output.join("\n"), /Browser provisioning is not managed by repo-pattern\. Browser workflows require a separately provisioned and configured browser; browser readiness was not checked\./);
    assert.doesNotMatch(output.join("\n"), /gstack Chromium (?:ready|missing|failed)/);
    const stateFile = path.join(gstackStatePath(target), "state.json");
    const state = JSON.parse(await fs.readFile(stateFile, "utf8"));
    // protects=doctor accepts legacy browserSkipped true, false, and absent states; fails_when=any legacy form fails doctor or claims browser readiness; no_claim=doctor fixtures do not verify browser readiness.
    for (const legacy of [true, false, undefined]) {
      const legacyState = { ...state };
      if (legacy === undefined) delete legacyState.browserSkipped;
      else legacyState.browserSkipped = legacy;
      await fs.writeFile(stateFile, JSON.stringify(legacyState));
      output.length = 0;
      await doctorProject(target, { output: { doctor: printDoctor } });
      assert.match(output.join("\n"), /Browser provisioning is not managed by repo-pattern\. Browser workflows require a separately provisioned and configured browser; browser readiness was not checked\./);
      assert.doesNotMatch(output.join("\n"), /gstack Chromium (?:ready|missing|failed)/);
    }
    await fs.writeFile(stateFile, JSON.stringify(state));
    const checkout = gstackCheckoutPath(target);
    const binary = path.join(checkout, "browse", "dist", "browse");
    const binaryContent = await fs.readFile(binary);
    // Value: protects=doctor rejects missing runtime with repair guidance; fails_when=missing binary passes doctor or loses diagnostic; why_new=validator checks omit public doctor rejection; seam=none
    await fs.rm(binary);
    output.length = 0;
    await assert.rejects(() => doctorProject(target, { output: { doctor: printDoctor } }), /Doctor failed/);
    assert.match(output.join("\n"), /Missing runtime: browse\/dist\/browse/);
    assert.match(output.join("\n"), /gstack browse\/design\/PDF runtimes ready; rerun repo-pattern setup to repair failures/);
    await fs.writeFile(binary, binaryContent, { mode: 0o755 });
    // protects=doctor remains healthy when browser launch would fail; fails_when=doctor launches a browser or rejects otherwise valid runtimes; no_claim=browser readiness.
    await fs.writeFile(path.join(checkout, "node_modules", "playwright", "index.mjs"), "export const chromium={launch:async()=>{throw new Error('fixture browser failure')}}");
    output.length = 0;
    await doctorProject(target, { output: { doctor: printDoctor } });
    assert.match(output.join("\n"), /browser readiness was not checked/);
    assert.equal((await validateProjectGstack(target)).runtimeValid, true);

    const settingsFile = path.join(target, ".claude", "settings.json");
    const originalSettings = await fs.readFile(settingsFile, "utf8");
    const settings = JSON.parse(originalSettings);
    const withSessionHook = (command) => ({ ...settings, hooks: { ...settings.hooks, SessionStart: [
      ...(settings.hooks?.SessionStart || []), { hooks: [{ type: "command", command }] }
    ] } });
    try {
      await fs.writeFile(settingsFile, JSON.stringify(withSessionHook('node "$HOME/.hindsight/coding-agents/dist/claude-sessionstart-hook.js"')));
      await doctorProject(target, { silent: true });

      await fs.writeFile(settingsFile, JSON.stringify(withSessionHook('bash "$HOME/.claude/skills/gstack/bin/check"')));
      output.length = 0;
      await assert.rejects(() => doctorProject(target, { output: { doctor: printDoctor } }), /Doctor failed with 1 failure/);
      assert.match(output.join("\n"), /gstack hooks do not reference home or global paths/);
    } finally {
      await fs.writeFile(settingsFile, originalSettings);
    }
  } finally {
    console.log = previousLog;
  }
  } finally {
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    await fs.rm(isolatedHome, { recursive: true, force: true });
  }
}
