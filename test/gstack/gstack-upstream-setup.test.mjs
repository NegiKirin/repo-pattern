import "../fixtures/offline-guard.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveGstackCheckout, setupGstack, validateProjectGstack, GSTACK_REVIEW_SIDECARS } from "../../src/gstack/gstack.mjs";
import { installGstackSafetyFixture, installGstackRenderedUpstreamSetupFixture, commitGstackFixture } from "../fixtures/fixtures.mjs";
import { test } from "node:test";

// Protects real upstream publication, not merely invoking setup before rewriting its output.
async function runGstackUpstreamSetupChecks() {
const root = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-upstream-local-"));
const target = path.join(root, "project");
const home = path.join(root, "home");
const checkout = path.join(target, ".claude/skills/gstack");
const originalEnvironment = { ...process.env };
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, "supplied-playwright");
process.env.GSTACK_CHROMIUM_PATH = path.join(root, "supplied-chromium");
try {
  await fs.mkdir(checkout, { recursive: true });
  await fs.mkdir(path.join(target, ".claude"), { recursive: true });
  await fs.writeFile(path.join(target, ".claude/settings.json"), JSON.stringify({ env: {
    PLAYWRIGHT_BROWSERS_PATH: path.join(root, "persisted-playwright"),
    GSTACK_CHROMIUM_PATH: path.join(root, "persisted-chromium")
  } }));
  const unrelatedSkill = path.join(target, ".claude/skills/user-skill");
  await fs.mkdir(unrelatedSkill);
  await fs.writeFile(path.join(unrelatedSkill, "SKILL.md"), "User-owned skill\n");
  await fs.mkdir(home);
  await fs.writeFile(path.join(home, "sentinel"), "preserve global home");
  await installGstackSafetyFixture(checkout);
  for (const sidecar of GSTACK_REVIEW_SIDECARS) {
    await fs.mkdir(path.dirname(path.join(checkout, sidecar)), { recursive: true });
    await fs.writeFile(path.join(checkout, sidecar), `Fixture ${sidecar}`);
  }
  await fs.mkdir(path.join(checkout, "autoplan/sections"), { recursive: true });
  await fs.writeFile(path.join(checkout, "SKILL.md"), "---\nname: gstack\n---\nLocal gstack\n");
  await fs.writeFile(path.join(checkout, "autoplan/SKILL.md"), "---\nname: autoplan\n---\nRead ~/.claude/skills/gstack/autoplan/sections/ceo-phase.md\nClose: ~/.claude/skills/gstack/autoplan/sections/phase-close.md\nState: ~/.gstack\nConfig: ~/.claude.json ~/.claude ~/.codex ~/.bun\n");
  await fs.writeFile(path.join(checkout, "autoplan/sections/ceo-phase.md"), "Canonical CEO phase: ~/.gstack\nClose: ~/.claude/skills/gstack/autoplan/sections/phase-close.md\n");
  await fs.writeFile(path.join(checkout, "autoplan/sections/phase-close.md"), "Canonical phase close: ~/.codex\n");
  await fs.writeFile(path.join(checkout, ".gitignore"), "node_modules/\n.repo-pattern-runtime/\n*/dist/\nbun.lock\nsetup-call.json\n");
  await fs.writeFile(path.join(checkout, "setup"), `#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const source = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
if (!args.includes('--local')) process.exit(8);
if (process.env.FIXTURE_BROWSER_PROBE === '1') { await fs.writeFile(path.join(source, 'browser-probe.txt'), 'browser discovery or launch attempted'); process.exit(10); }
const skills = path.join(process.cwd(), '.claude/skills');
await fs.writeFile(path.join(source, 'setup-call.json'), JSON.stringify({cwd:process.cwd(),args,home:process.env.HOME,state:process.env.GSTACK_HOME,render:process.env.GSTACK_USER_RENDER_DIR,skipAside:process.env.GSTACK_SKIP_ASIDE,playwright:process.env.PLAYWRIGHT_BROWSERS_PATH,gstackChromium:process.env.GSTACK_CHROMIUM_PATH}));
const build = spawnSync('bun', ['run','build'], {cwd:source,stdio:'inherit'});
if (build.status !== 0) process.exit(build.status || 1);
for (const skill of ['autoplan','careful','freeze','guard']) {
  const destination = path.join(skills, skill);
  await fs.mkdir(destination, {recursive:true});
  const content = (await fs.readFile(path.join(source,skill,'SKILL.md'),'utf8')).replaceAll('~/.claude/skills/gstack',source);
  await fs.writeFile(path.join(destination,'SKILL.md'),content);
  if (skill === 'autoplan') await fs.symlink(path.join(source,skill,'sections'),path.join(destination,'sections'));
}
await fs.writeFile(path.join(skills,'autoplan','upstream-owned.txt'),'published by upstream');
if (await fs.access(path.join(source, 'runtime-invalid')).then(() => true, () => false)) await fs.rm(path.join(source, 'browse/dist/browse'));
if (process.env.FIXTURE_SETUP_FAIL === '1' || await fs.access(path.join(source, 'setup-fail')).then(() => true, () => false)) process.exit(9);
`, { mode: 0o755 });
  assert.equal(spawnSync("git", ["init", "-q"], { cwd: checkout }).status, 0);
  commitGstackFixture(checkout);
  process.env.HOME = home;
  delete process.env.GSTACK_SKIP_PLAYWRIGHT;
  const fixtureResolver = (options) => resolveGstackCheckout({ ...options, expectedCommit: null, globalCheckout: path.join(home, "missing-global"), clone: () => { throw new Error("gstack fixture clone escape"); } });
  const previewTarget = path.join(root, "preview-project");
  const preview = await setupGstack({ target: previewTarget, dryRun: true, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver });
  assert.equal(preview.status, "dry-run", preview.error);
  assert.equal(await fs.access(previewTarget).then(() => true, () => false), false, "dry-run must not create the target or run upstream setup");
  const legacyTarget = path.join(root, "legacy-project");
  const legacyState = path.join(legacyTarget, ".repo-pattern/gstack");
  await fs.mkdir(legacyState, { recursive: true });
  const legacyBytes = JSON.stringify({ wrappers: [".claude/skills/autoplan"], assets: [], sidecars: [] });
  await fs.writeFile(path.join(legacyState, "state.json"), legacyBytes);
  for (const dryRun of [true, false]) {
    const rejected = await setupGstack({ target: legacyTarget, dryRun, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver });
    assert.equal(rejected.status, "failed", "unsupported legacy installation must not be migrated");
    assert.match(rejected.error, /unsupported|legacy/i);
    assert.equal(await fs.readFile(path.join(legacyState, "state.json"), "utf8"), legacyBytes);
    assert.equal(await fs.access(path.join(legacyTarget, ".claude")).then(() => true, () => false), false);
  }
  assert.equal((await validateProjectGstack(legacyTarget)).stateValid, false);
  const originalMkdtemp = fs.mkdtemp;
  const snapshotError = new Error("Injected snapshot creation failure");
  fs.mkdtemp = async (prefix, ...args) => {
    if (prefix === path.join(target, ".gstack-upstream-transaction-")) throw snapshotError;
    return originalMkdtemp(prefix, ...args);
  };
  try {
    const failedSnapshot = await setupGstack({ target, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver });
    assert.equal(failedSnapshot.status, "failed");
    assert.deepEqual(snapshotError.rollbackErrors, [], "original snapshot error must survive without secondary rollback errors");
    assert.deepEqual(failedSnapshot.rollbackErrors, [], "snapshot failure must not attempt rollback without a transaction");
    assert.equal(failedSnapshot.recoverySnapshot, undefined);
    assert.equal(await fs.readFile(path.join(unrelatedSkill, "SKILL.md"), "utf8"), "User-owned skill\n");
  } finally {
    fs.mkdtemp = originalMkdtemp;
  }
  const runtimeRoot = path.join(target, ".repo-pattern-runtime");
  await fs.mkdir(path.join(runtimeRoot, "chromium"), { recursive: true });
  await fs.mkdir(path.join(runtimeRoot, "bun-cache"), { recursive: true });
  await fs.writeFile(path.join(runtimeRoot, "chromium", "legacy-sentinel"), "preserve chromium\n");
  await fs.writeFile(path.join(runtimeRoot, "bun-cache", "cache-sentinel"), "preserve cache\n");
  const installed = await setupGstack({ target, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver });
  assert.equal(installed.status, "installed", installed.error);
  const callFile = path.join(checkout, "setup-call.json");
  assert.equal(await fs.access(callFile).then(() => true, () => false), true, "upstream ./setup --local must run");
  const call = JSON.parse(await fs.readFile(callFile, "utf8"));
  assert.equal(call.cwd, target, "installer must render against the stable project path");
  for (const flag of ["--local", "--no-team", "--no-harness-auto", "--no-browser"]) assert(call.args.includes(flag), `installer must receive ${flag}`);
  assert.equal(call.skipAside, "1", "upstream aside discovery must be disabled");
  assert.equal(call.playwright, path.join(root, "supplied-playwright"));
  assert.equal(call.gstackChromium, path.join(root, "supplied-chromium"));
  const settingsFile = path.join(target, ".claude/settings.json");
  const persistedSettings = JSON.parse(await fs.readFile(settingsFile, "utf8"));
  // protects=custom browser path preservation and warning; fails_when=custom path is removed or warning is absent; no_claim=does not verify a browser at the custom path
  assert.equal(persistedSettings.env.PLAYWRIGHT_BROWSERS_PATH, path.join(root, "persisted-playwright"));
  assert.equal(persistedSettings.env.GSTACK_CHROMIUM_PATH, path.join(root, "persisted-chromium"));
  assert.deepEqual(installed.warnings, ["Custom PLAYWRIGHT_BROWSERS_PATH remains configured; repo-pattern does not manage browser provisioning."]);
  // protects=unrelated settings and GSTACK_CHROMIUM_PATH; fails_when=migration removes non-legacy values; no_claim=does not exercise Claude environment inheritance
  await fs.writeFile(settingsFile, JSON.stringify({ ...persistedSettings, custom: true, hooks: { PostToolUse: [{ matcher: "keep" }] }, env: { ...persistedSettings.env, GSTACK_CHROMIUM_PATH: path.join(root, "persisted-chromium") } }));
  const preserved = await setupGstack({ target, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver });
  assert.equal(preserved.status, "installed", preserved.error);
  const preservedSettings = JSON.parse(await fs.readFile(settingsFile, "utf8"));
  assert.equal(preservedSettings.custom, true);
  assert.equal(preservedSettings.hooks.PostToolUse[0].matcher, "keep");
  assert.equal(preservedSettings.env.GSTACK_CHROMIUM_PATH, path.join(root, "persisted-chromium"));
  // protects=exact target-runtime legacy migration; fails_when=the exact generated value remains; no_claim=does not remove inherited process environment
  await fs.writeFile(settingsFile, JSON.stringify({ ...preservedSettings, env: { ...preservedSettings.env, PLAYWRIGHT_BROWSERS_PATH: path.join(target, ".repo-pattern-runtime", "chromium") } }));
  const migratedTargetRuntime = await setupGstack({ target, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver });
  assert.equal(migratedTargetRuntime.status, "installed", migratedTargetRuntime.error);
  assert.equal(JSON.parse(await fs.readFile(settingsFile, "utf8")).env.PLAYWRIGHT_BROWSERS_PATH, undefined);
  // protects=exact checkout-runtime legacy migration; fails_when=the second generated value remains; no_claim=does not match paths from another project
  await fs.writeFile(settingsFile, JSON.stringify({ ...preservedSettings, env: { ...preservedSettings.env, PLAYWRIGHT_BROWSERS_PATH: path.join(target, ".claude", "skills", "gstack", ".repo-pattern-runtime", "chromium") } }));
  const migratedCheckoutRuntime = await setupGstack({ target, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver });
  assert.equal(migratedCheckoutRuntime.status, "installed", migratedCheckoutRuntime.error);
  assert.equal(JSON.parse(await fs.readFile(settingsFile, "utf8")).env.PLAYWRIGHT_BROWSERS_PATH, undefined);
  // protects=idempotent migration; fails_when=rerun changes absent browser settings or repeats a warning; no_claim=does not compare volatile install timestamps
  const idempotent = await setupGstack({ target, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver });
  assert.equal(idempotent.status, "installed", idempotent.error);
  assert.deepEqual(idempotent.warnings, []);
  assert.notEqual(call.home, home, "upstream HOME must be isolated");
  assert(call.home.startsWith(`${target}${path.sep}`));
  const skill = await fs.readFile(path.join(target, ".claude/skills/autoplan/SKILL.md"), "utf8");
  assert(skill.includes(path.join(checkout, "autoplan/sections/ceo-phase.md")), "upstream canonical section reference must survive");
  assert.equal(await fs.readFile(path.join(target, ".claude/skills/autoplan/upstream-owned.txt"), "utf8"), "published by upstream");
  assert.equal(await fs.realpath(path.join(target, ".claude/skills/autoplan/sections/ceo-phase.md")), path.join(checkout, "autoplan/sections/ceo-phase.md"));
  // protects=browser cache preservation; fails_when=migration deletes cache contents; no_claim=does not verify cache executables
  assert.equal(await fs.readFile(path.join(runtimeRoot, "chromium", "legacy-sentinel"), "utf8"), "preserve chromium\n");
  assert.equal(await fs.readFile(path.join(runtimeRoot, "bun-cache", "cache-sentinel"), "utf8"), "preserve cache\n");
  const repeatedWithBrowserEnv = await setupGstack({ target, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver });
  assert.equal(repeatedWithBrowserEnv.status, "installed", repeatedWithBrowserEnv.error);
  assert.equal(await fs.readFile(path.join(runtimeRoot, "chromium", "legacy-sentinel"), "utf8"), "preserve chromium\n");
  assert.equal(await fs.readFile(path.join(runtimeRoot, "bun-cache", "cache-sentinel"), "utf8"), "preserve cache\n");
  const repeatedSettings = JSON.parse(await fs.readFile(path.join(target, ".claude/settings.json"), "utf8"));
  assert.equal(repeatedSettings.env.PLAYWRIGHT_BROWSERS_PATH, undefined);
  assert.equal(repeatedSettings.env.GSTACK_CHROMIUM_PATH, path.join(root, "persisted-chromium"));
  assert.deepEqual(await fs.readdir(home), ["sentinel"]);
  const validation = await validateProjectGstack(target);
  assert.equal(validation.wrappersValid, true, validation.documentErrors?.join("\n"));
  assert.equal(validation.documentsValid, true, validation.documentErrors?.join("\n"));
  const documentsFile = path.join(target, ".repo-pattern/gstack/documents.json");
  const documentsBytes = await fs.readFile(documentsFile);
  await fs.unlink(documentsFile);
  assert.equal((await validateProjectGstack(target)).documentsValid, false, "missing source integrity record must fail validation");
  assert.equal((await setupGstack({ target, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver })).status, "failed", "missing source integrity record must block replacement");
  await fs.writeFile(documentsFile, documentsBytes);
  const phaseFile = path.join(checkout, "autoplan/sections/ceo-phase.md");
  const phaseBytes = await fs.readFile(phaseFile);
  await fs.writeFile(phaseFile, "User-edited linked section\n");
  assert.equal((await validateProjectGstack(target)).documentsValid, false, "linked section edits must fail integrity validation");
  await fs.writeFile(phaseFile, phaseBytes);
  const before = await fs.readFile(path.join(target, ".repo-pattern/gstack/state.json"), "utf8");
  const rollbackSettings = JSON.stringify({ ...preservedSettings, env: { ...preservedSettings.env, PLAYWRIGHT_BROWSERS_PATH: path.join(target, ".repo-pattern-runtime", "chromium") } });
  await fs.writeFile(settingsFile, rollbackSettings);
  await fs.writeFile(path.join(checkout, "runtime-invalid"), "fixture failure\n");
  const failed = await setupGstack({ target, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver });
  assert.equal(failed.status, "failed", "post-migration runtime validation must fail setup");
  assert.equal(await fs.readFile(path.join(target, ".repo-pattern/gstack/state.json"), "utf8"), before);
  assert.equal(await fs.readFile(path.join(target, ".claude/skills/autoplan/SKILL.md"), "utf8"), skill);
  // protects=transaction rollback after migration; fails_when=later failure leaves the legacy value removed; no_claim=does not simulate rollback failure
  assert.equal(await fs.readFile(settingsFile, "utf8"), rollbackSettings);
  await fs.unlink(path.join(checkout, "runtime-invalid"));
  const repeated = await setupGstack({ target, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver });
  assert.equal(repeated.status, "installed", repeated.error);
  await fs.writeFile(path.join(unrelatedSkill, "SKILL.md"), "User updated unrelated skill\n");
  assert.equal((await setupGstack({ target, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver })).status, "installed", "unrelated skills must not become managed publication");
  assert.equal(await fs.readFile(path.join(unrelatedSkill, "SKILL.md"), "utf8"), "User updated unrelated skill\n");
  const userFile = path.join(target, ".claude/skills/autoplan/user-notes.md");
  await fs.writeFile(userFile, "Preserve additional user files\n");
  const addedFileConflict = await setupGstack({ target, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver });
  assert.equal(addedFileConflict.status, "failed", "untracked publication files must block replacement");
  assert.equal(await fs.readFile(userFile, "utf8"), "Preserve additional user files\n");
  await fs.unlink(userFile);
  await fs.appendFile(path.join(target, ".claude/skills/autoplan/SKILL.md"), "User edit\n");
  const conflict = await setupGstack({ target, silent: true, expectedCommit: null, resolveCheckout: fixtureResolver });
  assert.equal(conflict.status, "failed", "must preserve modified upstream publication");
  assert.match(await fs.readFile(path.join(target, ".claude/skills/autoplan/SKILL.md"), "utf8"), /User edit/);
  assert.deepEqual(await fs.readdir(home), ["sentinel"]);
  const renderedTarget = path.join(root, "rendered project's checkout");
  const renderedCheckout = path.join(renderedTarget, ".claude/skills/gstack");
  await fs.mkdir(path.dirname(renderedCheckout), { recursive: true });
  await fs.cp(checkout, renderedCheckout, { recursive: true });
  await installGstackRenderedUpstreamSetupFixture(renderedCheckout);
  const trackedDocuments = spawnSync("git", ["ls-files", "*.md"], { cwd: renderedCheckout, encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean);
  for (const relative of trackedDocuments) {
    const original = spawnSync("git", ["show", `HEAD:${relative}`], { cwd: renderedCheckout });
    if (original.status === 0) await fs.writeFile(path.join(renderedCheckout, relative), original.stdout);
  }
  const phaseTemplate = "Probe: ~/.claude/skills/gstack/bin/gstack-codex-probe\nClose: ~/.claude/skills/gstack/autoplan/sections/phase-close.md\n```bash\nprintf '%s' $HOME/.claude/skills/gstack/bin/gstack-codex-probe\nprintf '%s' \"$HOME/.claude/skills/gstack/bin/gstack-codex-probe\"\n```\nState: ${GSTACK_HOME:-$HOME/.gstack}\n";
  await fs.writeFile(path.join(renderedCheckout, "autoplan/sections/ceo-phase.md"), phaseTemplate);
  await fs.writeFile(path.join(renderedCheckout, "autoplan/sections/ceo-phase.md.tmpl"), phaseTemplate);
  const setupFile = path.join(renderedCheckout, "setup.mjs");
  let renderedSetup = await fs.readFile(setupFile, "utf8");
  renderedSetup = renderedSetup.replace('const build = spawnSync', 'await fs.copyFile(path.join(source, "autoplan/sections/ceo-phase.md.tmpl"), path.join(source, "autoplan/sections/ceo-phase.md"));\nconst build = spawnSync');
  renderedSetup = renderedSetup.replace('await fs.cp(skill, rendered, { recursive: true, force: true });', `await fs.cp(skill, rendered, { recursive: true, force: true });
  async function renderDocuments(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await renderDocuments(file);
      else if (entry.isFile() && entry.name.endsWith(".md")) {
        const text = (await fs.readFile(file, "utf8"))
          .replace(/~\\/\\.claude\\/skills\\/gstack\\/([^\\s)\x60"'*]+\\/sections\\/)/g, (_, section) => renderRoot + "/" + section)
          .replaceAll("$HOME/.claude/skills/gstack", source).replaceAll("~/.claude/skills/gstack", source);
        await fs.writeFile(file, text);
      }
    }
  }
  await renderDocuments(rendered);`);
  renderedSetup = renderedSetup.replace('const renderRoot = path.join(', 'const externalRender = await fs.readFile(path.join(source, "external-render-path"), "utf8").catch(() => null);\nconst renderRoot = externalRender || path.join(');
  await fs.writeFile(setupFile, renderedSetup);
  commitGstackFixture(renderedCheckout);
  const externalRender = path.join(root, "external-render");
  await fs.mkdir(externalRender);
  const foreignDocument = path.join(externalRender, "foreign.md");
  await fs.writeFile(foreignDocument, "Keep ~/.gstack unchanged\n");
  await fs.writeFile(path.join(renderedCheckout, "external-render-path"), externalRender);
  const escapedRender = await setupGstack({ target: renderedTarget, silent: true, expectedCommit: null });
  await fs.unlink(path.join(renderedCheckout, "external-render-path"));
  assert.equal(escapedRender.status, "failed");
  assert.equal(await fs.readFile(foreignDocument, "utf8"), "Keep ~/.gstack unchanged\n");
  const renderedInstall = await setupGstack({ target: renderedTarget, silent: true, expectedCommit: null });
  assert.equal(renderedInstall.status, "installed", renderedInstall.error);
  const renderedSkill = path.join(renderedTarget, ".claude/skills/autoplan/SKILL.md");
  const actualRenderRoot = path.dirname(path.dirname(await fs.realpath(renderedSkill)));
  const renderedSettings = JSON.parse(await fs.readFile(path.join(renderedTarget, ".claude/settings.json"), "utf8"));
  assert.equal(renderedSettings.env.GSTACK_USER_RENDER_DIR, actualRenderRoot);
  assert(actualRenderRoot.startsWith(path.join(renderedTarget, ".repo-pattern-runtime")));
  assert((await fs.lstat(renderedSkill)).isSymbolicLink());
  assert.equal(await fs.readFile(renderedSkill, "utf8"), await fs.readFile(path.join(renderedCheckout, "autoplan/SKILL.md"), "utf8"));
  const renderedPhase = path.join(actualRenderRoot, "autoplan/sections/ceo-phase.md");
  const canonicalPhase = path.join(renderedCheckout, "autoplan/sections/ceo-phase.md");
  const canonicalBytes = await fs.readFile(canonicalPhase, "utf8");
  assert.equal(await fs.readFile(renderedPhase, "utf8"), canonicalBytes, "rendered phase must satisfy upstream's exact-content ownership check");
  assert(canonicalBytes.includes(renderedSettings.env.GSTACK_HOME));
  const shell = canonicalBytes.match(/```bash\n([\s\S]*?)```/)[1];
  const executed = spawnSync("bash", ["-c", shell], { encoding: "utf8" });
  assert.equal(executed.status, 0, executed.stderr);
  assert.equal(executed.stdout, path.join(renderedCheckout, "bin/gstack-codex-probe").repeat(2));
  assert.equal((await validateProjectGstack(renderedTarget)).documentsValid, true);
  assert.equal((await setupGstack({ target: renderedTarget, silent: true, expectedCommit: null })).status, "installed");
  await fs.appendFile(renderedPhase, "Foreign modification\n");
  assert.equal((await validateProjectGstack(renderedTarget)).wrappersValid, false);
  assert.equal((await setupGstack({ target: renderedTarget, silent: true, expectedCommit: null })).status, "failed");
  console.log("gstack upstream local setup checks passed");
} finally {
  for (const key of Object.keys(process.env)) if (!Object.hasOwn(originalEnvironment, key)) delete process.env[key];
  Object.assign(process.env, originalEnvironment);
  await fs.rm(root, { recursive: true, force: true });
}
}

test("gstack upstream setup checks", async () => {
  // protects=dry-run, local upstream setup, rendering, publication, rollback, and user-owned file preservation; fails_when=upstream output escapes or failed setup mutates user state; no_claim=live upstream availability.
  await runGstackUpstreamSetupChecks();
});
