import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { render } from "ink-testing-library";
import { test } from "node:test";
import { SetupWizard } from "../../src/ui/setup-wizard.mjs";
import { reconcileLocalPluginSettings, writeLocalSettings } from "../../src/setup/settings.mjs";
import { setupOptionsFromLock, setupProject } from "../../src/setup/setup.mjs";
import { provisionProject } from "../../src/setup/provision.mjs";

const repoRoot = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const cliPath = path.join(repoRoot, "bin", "repo-pattern.mjs");
const mattId = "mattpocock-skills@mattpocock";
const mattMarketplace = { source: { source: "git", url: "https://github.com/mattpocock/skills.git" } };
const data = {
  claudeCodeVersion: "1.0.0", mcpServers: [], mcpInputs: () => [], ruleModes: ["auto", "none"], rules: [], optionalSkills: [], localSettings: []
};
const initial = {
  setupPipeline: "none", mattPocockSkills: false, applyRules: false, rules: [], ruleMode: "auto", mcpServers: [], mcpValues: {},
  optionalSkills: [], localSettingsEnv: {}, effortLevel: "medium", permissionConfig: { bypass: "deny" }, attributionConfig: { mode: "off" }, migrationChoice: "yes", retryChoice: "none"
};

function wait() { return new Promise((resolve) => setTimeout(resolve, 10)); }

test("Ink workflow keyboard covers all eight independent combinations", async () => {
  // protects=all eight keyboard-selectable ECC/gstack/Matt combinations; fails_when=Matt cannot be toggled independently or selected labels do not match the requested combination; no_claim=final wizard state after later pages or provision side effects.
  const actEnvironment = Object.getOwnPropertyDescriptor(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    for (const [ecc, gstack, matt] of [[false, false, false], [true, false, false], [false, true, false], [true, true, false], [false, false, true], [true, false, true], [false, true, true], [true, true, true]]) {
      const selected = [ecc, gstack, matt].flatMap((enabled, index) => enabled ? [index] : []);
      let renderer;
      const labels = ["ECC", "gstack", "Matt Pocock's Skills"];
      const assertFrame = (text) => assert.ok(renderer.lastFrame()?.includes(text), `Expected ${text} in frame:\n${renderer.lastFrame()}`);
      try {
        await React.act(async () => { renderer = render(React.createElement(SetupWizard, { initialState: initial, data, initialPageId: "pipeline", done: () => {} })); });
        assertFrame("› ○ ECC");
        let cursor = 0;
        for (const index of selected) {
          while (cursor !== index) {
            await React.act(async () => { renderer.stdin.write("\u001b[B"); });
            cursor = (cursor + 1) % 3;
            assertFrame(`› ○ ${labels[cursor]}`);
          }
          await React.act(async () => { renderer.stdin.write(" "); });
          assertFrame(`› ◉ ${labels[index]}`);
        }
        const frame = renderer.lastFrame();
        assert.equal(frame.includes("◉ ECC"), ecc);
        assert.equal(frame.includes("◉ gstack"), gstack);
        assert.equal(frame.includes("◉ Matt Pocock's Skills"), matt);
      } finally { await React.act(async () => { renderer?.unmount(); }); }
    }
  } finally {
    if (actEnvironment) Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", actEnvironment);
    else delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});

test("retry lock restores Matt and old lock defaults false", () => {
  // protects=retry persistence compatibility for new and old lock options; fails_when=Matt selection is lost or old locks become unreadable; no_claim=interactive retry controller execution.
  assert.equal(setupOptionsFromLock({ setup: { status: "failed", options: { setupPipeline: "none", mattPocockSkills: true } } }).mattPocockSkills, true);
  assert.equal(setupOptionsFromLock({ setup: { status: "failed", options: { setupPipeline: "none" } } }).mattPocockSkills, false);
});

test("interactive retry honors Matt opt-in and preserves saved choices", async () => {
  // protects=CLI opt-in precedence and saved Matt choices through interactive retry/edit and success lock; fails_when=saved false masks explicit true or omitted flag clears saved true; no_claim=physical TTY input or plugin installation, interaction and provisioning use injected adapters.
  const stdinTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  const stdoutTTY = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
  const ci = process.env.CI;
  try {
    Object.defineProperty(process.stdin, "isTTY", { configurable: true, value: true });
    Object.defineProperty(process.stdout, "isTTY", { configurable: true, value: true });
    delete process.env.CI;
    for (const [saved, cli, expected] of [[undefined, true, true], [false, true, true], [true, undefined, true], [false, undefined, false], [undefined, undefined, false]]) {
      for (const retryChoice of ["retry", "edit"]) {
        const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-matt-retry-"));
        const lockPath = path.join(target, ".repo-pattern/.repo-pattern.lock.json");
        try {
          await fs.mkdir(path.dirname(lockPath), { recursive: true });
          await fs.writeFile(lockPath, JSON.stringify({ setup: { status: "failed", options: { setupPipeline: "none", ...(saved === undefined ? {} : { mattPocockSkills: saved }) } } }));
          await setupProject({
            sourceRoot: repoRoot, target, ...(cli === undefined ? {} : { mattPocockSkills: cli }),
            checkClaude: async () => "1.0.0", output: {},
            interactionRunner: async (state) => {
              assert.equal(state.mattPocockSkills, expected);
              return { state: { ...state, retryChoice }, controller: { close() {}, renderProgress() {} } };
            },
            provision: async (options) => {
              assert.equal(options.mattPocockSkills, expected);
              const running = JSON.parse(await fs.readFile(lockPath, "utf8"));
              assert.equal(running.setup.status, "running");
              assert.equal(running.setup.options.mattPocockSkills, expected);
              await options.onBeforeSuccessSummary();
            }
          });
          const completed = JSON.parse(await fs.readFile(lockPath, "utf8"));
          assert.equal(completed.setup.status, "succeeded");
          assert.equal(completed.setup.options.mattPocockSkills, expected);
        } finally { await fs.rm(target, { recursive: true, force: true }); }
      }
    }
  } finally {
    if (stdinTTY) Object.defineProperty(process.stdin, "isTTY", stdinTTY);
    else delete process.stdin.isTTY;
    if (stdoutTTY) Object.defineProperty(process.stdout, "isTTY", stdoutTTY);
    else delete process.stdout.isTTY;
    if (ci === undefined) delete process.env.CI;
    else process.env.CI = ci;
  }
});

test("CLI Matt-only dry-run and real setup are local and explicit", async () => {
  // protects=CLI flag parity, dry-run no-write behavior, and real Matt-only local settings output; fails_when=flag is ignored, files are written during dry-run, or plugin installation is claimed; no_claim=proves configuration only, not live Claude plugin download; ECC/gstack are intentionally excluded from this Matt-only fixture.
  for (const dryRun of [true, false]) {
    const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-matt-cli-"));
    try {
      const args = [cliPath, "setup", "--target", target, "--setup-pipeline", "none", "--with-matt-pocock-skills", "--yes", ...(dryRun ? ["--dry-run"] : [])];
      const result = spawnSync(process.execPath, args, { cwd: repoRoot, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      if (dryRun) assert.equal((await fs.readdir(target)).length, 0);
      else {
        const settings = JSON.parse(await fs.readFile(path.join(target, ".claude", "settings.local.json"), "utf8"));
        assert.equal(settings.enabledPlugins[mattId], true);
        assert.deepEqual(settings.extraKnownMarketplaces.mattpocock, mattMarketplace);
        assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /installed|downloaded/i);
      }
    } finally { await fs.rm(target, { recursive: true, force: true }); }
  }
});

test("Matt reconciliation merges, removes, and remains idempotent", () => {
  // protects=exact Matt entries, unrelated plugin preservation, deselection, and repeat stability; fails_when=ECC/ui-ux-pro-max/unrelated entries are removed or Matt entries drift; no_claim=filesystem writer behavior.
  const source = { enabledPlugins: { "ecc@ecc": true, "ui-ux-pro-max@ui-ux-pro-max-skill": true, [mattId]: true }, extraKnownMarketplaces: { ecc: { keep: true }, "ui-ux-pro-max": { keep: true }, mattpocock: { stale: true } } };
  const enabled = reconcileLocalPluginSettings(source, { setupPipeline: "both", optionalSkills: ["ui-ux-pro-max"], mattPocockSkills: true });
  assert.equal(enabled.enabledPlugins[mattId], true);
  assert.deepEqual(enabled.extraKnownMarketplaces.mattpocock, mattMarketplace);
  assert.equal(enabled.enabledPlugins["ecc@ecc"], true);
  const repeated = reconcileLocalPluginSettings(enabled, { setupPipeline: "both", optionalSkills: ["ui-ux-pro-max"], mattPocockSkills: true });
  assert.deepEqual(repeated, enabled);
  const removed = reconcileLocalPluginSettings(enabled, { setupPipeline: "both", optionalSkills: ["ui-ux-pro-max"], mattPocockSkills: false });
  assert.equal(removed.enabledPlugins[mattId], undefined);
  assert.equal(removed.extraKnownMarketplaces.mattpocock, undefined);
  assert.equal(removed.enabledPlugins["ui-ux-pro-max@ui-ux-pro-max-skill"], true);
});

test("Matt settings writer enforces dry-run, malformed, tracked, symlink, and private mode boundaries", async () => {
  // protects=protected local settings writes, malformed-byte preservation, symlink refusal, and mode 0600; fails_when=unsafe target is written or existing bytes/mode change; no_claim=plugin download or global/user settings. Tracked-file refusal is covered by the existing settings contract.
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-matt-settings-"));
  try {
    await fs.mkdir(path.join(root, ".claude"), { recursive: true });
    const file = path.join(root, ".claude", "settings.local.json");
    await fs.writeFile(file, "{", { mode: 0o600 });
    await assert.rejects(() => writeLocalSettings({ sourceRoot: repoRoot, target: root, setupPipeline: "none", optionalSkills: [], mattPocockSkills: true, dryRun: false }), /Unexpected|malformed|JSON/);
    assert.equal(await fs.readFile(file, "utf8"), "{");
    await fs.writeFile(file, "{}", { mode: 0o600 });
    await writeLocalSettings({ sourceRoot: repoRoot, target: root, setupPipeline: "none", optionalSkills: [], mattPocockSkills: true, dryRun: true, silent: true });
    assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")), {});
    await writeLocalSettings({ sourceRoot: repoRoot, target: root, setupPipeline: "none", optionalSkills: [], mattPocockSkills: true, dryRun: false, silent: true });
    assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
    await fs.writeFile(file, "{}", { mode: 0o600 });
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-matt-outside-"));
    const linked = path.join(outside, "target");
    await fs.symlink(outside, linked, "dir");
    await assert.rejects(() => writeLocalSettings({ sourceRoot: repoRoot, target: linked, mattPocockSkills: true }), /symlink/);
    await fs.rm(outside, { recursive: true, force: true });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("workflow state survives navigation and reaches real interactive provision", async () => {
  // protects=all eight final pipeline/Matt states, back/forward retention, and selected-only interactive guidance with real local settings; fails_when=state is lost or provision ignores Matt; no_claim=physical TTY or live ECC/gstack installations, which are excluded from provisioning here.
  for (let mask = 0; mask < 8; mask++) {
    const ecc = Boolean(mask & 1), gstack = Boolean(mask & 2), matt = Boolean(mask & 4);
    const completed = [];
    const renderer = render(React.createElement(SetupWizard, { initialState: { ...initial, setupPipeline: ecc && gstack ? "both" : ecc ? "ecc" : gstack ? "gstack" : "none", mattPocockSkills: matt }, data, initialPageId: "pipeline", done: (state) => completed.push(state) }));
    try {
      await wait();
      renderer.stdin.write("\r"); await wait();
      renderer.stdin.write("\u001b[D"); await wait();
      assert.match(renderer.lastFrame(), /Choose setup workflow/);
      assert.equal(renderer.lastFrame().includes("◉ Matt Pocock's Skills"), matt);
      for (let i = 0; i < 20 && !completed.length; i++) { renderer.stdin.write("\r"); await wait(); }
      assert.equal(completed.length, 1);
      assert.equal(completed[0].setupPipeline, ecc && gstack ? "both" : ecc ? "ecc" : gstack ? "gstack" : "none");
      assert.equal(completed[0].mattPocockSkills, matt);
      if (!ecc && !gstack) {
        const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-matt-interactive-"));
        const summaries = [];
        try {
          await provisionProject({ sourceRoot: repoRoot, target, ...completed[0], interactiveSetup: true, progressAdapter: { create: () => ({ complete: (value) => summaries.push(value) }) } });
          const settings = JSON.parse(await fs.readFile(path.join(target, ".claude/settings.local.json"), "utf8"));
          assert.equal(Boolean(settings.enabledPlugins[mattId]), matt);
          assert.equal(JSON.stringify(summaries).includes("/mattpocock-skills:setup-matt-pocock-skills"), matt);
          assert.equal(JSON.stringify(summaries).includes("plugin configured"), matt);
          assert.equal(await fs.access(path.join(target, ".claude/skills/mattpocock-skills")).then(() => true, () => false), false);
        } finally { await fs.rm(target, { recursive: true, force: true }); }
      }
    } finally { renderer.unmount(); }
  }
});

test("CLI preserves all four pipelines and its default without Matt", async () => {
  // protects=four CLI flag combinations, ECC default, disabled Matt by default, and dry-run no writes; fails_when=Matt changes pipeline or becomes implicit; no_claim=live ECC/gstack installers, dry-run only.
  for (const pipeline of ["none", "ecc", "gstack", "both", null]) {
    const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-matt-pipelines-"));
    try {
      const args = [cliPath, "setup", "--target", target, "--yes", "--dry-run", ...(pipeline ? ["--setup-pipeline", pipeline, "--with-matt-pocock-skills"] : [])];
      const result = spawnSync(process.execPath, args, { cwd: repoRoot, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, new RegExp(`Setup pipeline\\s+${pipeline || "ecc"}`));
      assert.equal(result.stdout.includes("would configure plugin"), Boolean(pipeline));
      assert.deepEqual(await fs.readdir(target), []);
    } finally { await fs.rm(target, { recursive: true, force: true }); }
  }
});

test("tracked Matt settings reject writes without changing bytes", async () => {
  // protects=tracked local settings refusal with Matt selected; fails_when=managed settings overwrite tracked bytes; no_claim=remote Git operations.
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-matt-tracked-"));
  try {
    await fs.mkdir(path.join(target, ".claude"));
    const file = path.join(target, ".claude/settings.local.json");
    await fs.writeFile(file, "{}\n");
    for (const args of [["init", "-q"], ["add", ".claude/settings.local.json"]]) {
      const result = spawnSync("git", ["-c", "core.excludesFile=/dev/null", ...args], { cwd: target, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
    }
    await assert.rejects(() => writeLocalSettings({ sourceRoot: repoRoot, target, mattPocockSkills: true }), /tracked/);
    assert.equal(await fs.readFile(file, "utf8"), "{}\n");
  } finally { await fs.rm(target, { recursive: true, force: true }); }
});

test("failure after Matt settings write restores original local settings", async () => {
  // protects=existing provision rollback after Matt configuration is written; fails_when=a later MCP error leaves Matt enabled or changes original bytes; no_claim=rollback of external plugin installations, none are attempted.
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-matt-rollback-"));
  const sourceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-matt-source-"));
  try {
    await fs.cp(path.join(repoRoot, ".claude.example"), path.join(sourceRoot, ".claude.example"), { recursive: true });
    await fs.mkdir(path.join(target, ".claude"));
    const file = path.join(target, ".claude/settings.local.json");
    const original = '{"custom":"keep"}\n';
    await fs.writeFile(file, original);
    await assert.rejects(() => provisionProject({ sourceRoot, target, setupPipeline: "none", mattPocockSkills: true, mcpServers: ["missing-fixture"], output: {} }), /missing|ENOENT|Unknown/i);
    assert.equal(await fs.readFile(file, "utf8"), original);
  } finally {
    await fs.rm(target, { recursive: true, force: true });
    await fs.rm(sourceRoot, { recursive: true, force: true });
  }
});
