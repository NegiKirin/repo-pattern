import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { applyOptionalSkills, expectedOptionalSkillDirs, invalidOptionalSkills, normalizeOptionalSkills, reconcilePluginSkillSettings, selectedPluginSkills } from "../../src/skills.mjs";
import { printAudit, renderDoctor } from "../../src/ui/reports.mjs";

test("optional skill selection and dry-run migration preserve local and plugin contracts", async () => {
  assert.deepEqual(normalizeOptionalSkills(["herdr", "herdr", ""]), ["herdr"]);
  assert.deepEqual(invalidOptionalSkills(["herdr", "unknown", "unknown"]), ["unknown"]);
  assert.deepEqual(selectedPluginSkills(["taste", "herdr"]).map((skill) => skill.value), ["taste"]);
  assert.deepEqual(expectedOptionalSkillDirs([{ name: "herdr", source: "https://github.com/ogulcancelik/herdr.git", revision: "9450b168c727e9e4cbee95e6edf4f11cfe6f2154", installedDirs: ["herdr"] }]), ["herdr"]);
  assert.deepEqual(expectedOptionalSkillDirs([{ name: "herdr", source: "wrong", revision: "wrong", installedDirs: ["herdr"] }]), []);
  assert.deepEqual(reconcilePluginSkillSettings({ enabledPlugins: { "taste-skill@taste-skill": true } }, ["taste"]).enabledPlugins, { "taste-skill@taste-skill": true });

  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-skills-dry-run-"));
  try {
    const log = [];
    const result = await applyOptionalSkills({
      target,
      skills: ["herdr", "taste"],
      dryRun: true,
      output: { log: (line) => log.push(line) },
      silent: false
    });
    assert.deepEqual(result.selectedSkills, ["herdr", "taste"]);
    assert.deepEqual(result.appliedSkills.map((skill) => skill.name), ["herdr", "taste"]);
    assert(log.some((line) => String(line).includes("git clone")));
    assert.deepEqual(await fs.readdir(target), []);
    await assert.rejects(() => applyOptionalSkills({ target, skills: ["missing"], dryRun: true }), /Unknown optional skill/);
  } finally {
    await fs.rm(target, { recursive: true, force: true });
  }
});

test("doctor and audit reports preserve grouped warnings, repairs, and safe target text", () => {
  const lines = [];
  const previousLog = console.log;
  console.log = (line = "") => lines.push(String(line));
  try {
    renderDoctor({
      target: "/tmp/doctor\nunsafe",
      setupPipeline: "ecc",
      checks: [
        { id: "mcp.untracked", ok: false, label: ".mcp.json is not tracked", group: "Settings & MCP", reason: "tracked",
          repair: { id: "untrack", before: "Stop tracking this file and retain the local copy; deleting it is not required. If credentials were committed, revoke and rotate them. Never delete local config as a substitute." } },
        { ok: true, label: ".claude exists", group: "Workspace" }
      ],
      notices: [
        { id: "browser", severity: "warning", message: "browser skipped by persisted GSTACK_SKIP_PLAYWRIGHT=1" },
        { id: "setup", severity: "info", message: "setup pipeline: ecc" }
      ],
      verbose: true
    });
    printAudit({ target: "/tmp/audit", state: "PARTIAL", hasClaudeDir: false, hasMcpJson: false, hasRepoPatternJson: false, hasHardcodedMcpPath: true, hasSettingsLocalTracked: false, hasSettingsHooks: true, repoPattern: { workflow: "none" }, gstack: null, lock: {}, hasClaudeSkillsDir: false, hasOnlyManagedSkills: true, hasClaudeCommandsDir: false, hasClaudeHooksDir: false, hasClaudeScriptsDir: false, hasClaudeRulesDir: false, hasOnlyEccRulesDir: true, hasClaudeEccRulesDir: false, hasManagedEccRules: false, hasManagedEccAgents: false, hasClaudeAgentsDir: false });
  } finally {
    console.log = previousLog;
  }
  const output = lines.join("\n");
  assert.match(output, /Warnings/);
  assert.match(output, /Detailed checks/);
  assert.match(output, /hardcoded machine path/);
  assert.doesNotMatch(output, /\u0000/);
});

test("plugin reconciliation removes managed entries but preserves unrelated settings", () => {
  const settings = {
    model: "sonnet",
    enabledPlugins: {
      "taste-skill@taste-skill": true,
      "unrelated@marketplace": false
    },
    extraKnownMarketplaces: {
      "taste-skill": { source: { source: "git", url: "old" } },
      unrelated: { source: { source: "git", url: "keep" } }
    }
  };
  const empty = reconcilePluginSkillSettings(settings, []);
  assert.deepEqual(empty, {
    model: "sonnet",
    enabledPlugins: { "unrelated@marketplace": false },
    extraKnownMarketplaces: { unrelated: { source: { source: "git", url: "keep" } } }
  });
  assert.deepEqual(settings.enabledPlugins, { "taste-skill@taste-skill": true, "unrelated@marketplace": false });
  assert.deepEqual(reconcilePluginSkillSettings(settings, ["taste"]).enabledPlugins, {
    "unrelated@marketplace": false,
    "taste-skill@taste-skill": true
  });
});

test("optional skill metadata validation rejects mismatches and plugin metadata", () => {
  assert.deepEqual(expectedOptionalSkillDirs([
    { name: "herdr", source: "https://github.com/ogulcancelik/herdr.git", revision: "9450b168c727e9e4cbee95e6edf4f11cfe6f2154", installedDirs: ["wrong"] },
    { name: "taste", source: "https://github.com/Leonxlnx/taste-skill.git", revision: "b17742737e796305d829b3ad39eda3add0d79060" },
    { name: "missing", source: "x", revision: "y" }
  ]), ["herdr"]);
});

test("empty, plugin-only, and local-only optional skill dry-runs report callbacks without touching targets", async () => {
  const cases = [
    { name: "empty", skills: [] },
    { name: "plugin-only", skills: ["taste"] },
    { name: "local-only", skills: ["herdr"] }
  ];
  for (const current of cases) {
    const target = await fs.mkdtemp(path.join(os.tmpdir(), `repo-pattern-${current.name}-`));
    const log = [];
    const operations = [];
    try {
      const progress = {
        beginOperation(spec) {
          operations.push({ type: "begin", ...spec });
          return {
            update: (values) => operations.push({ type: "update", ...values }),
            complete: (values) => operations.push({ type: "complete", ...values }),
            fail: (values) => operations.push({ type: "fail", ...values })
          };
        },
        skipOperation: (id) => operations.push({ type: "skip", id })
      };
      const result = await applyOptionalSkills({ target, skills: current.skills, dryRun: true, progress, output: { log: (line) => log.push(String(line)) } });
      assert.deepEqual(result.selectedSkills, current.skills);
      assert.equal((await fs.readdir(target)).length, 0);
      if (current.name === "empty") assert.deepEqual(log, []);
      if (current.name === "plugin-only") {
        assert.deepEqual(log, []);
        assert.deepEqual(operations, []);
      }
      if (current.name === "local-only") {
        assert(log.some((line) => line.includes("git clone")));
        assert(operations.some((entry) => entry.type === "complete"));
      }
    } finally {
      await fs.rm(target, { recursive: true, force: true });
    }
  }
});

test("empty optional skill selection writes metadata and invokes summary callback", async () => {
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-skills-empty-"));
  const summaries = [];
  try {
    const result = await applyOptionalSkills({ target, skills: [], silent: false, output: { summary: (...args) => summaries.push(args) } });
    assert.deepEqual(result, { selectedSkills: [], appliedSkills: [] });
    assert.equal(summaries.length, 1);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(target, ".repo-pattern", ".repo-pattern.json"), "utf8")).optionalSkills, []);
  } finally {
    await fs.rm(target, { recursive: true, force: true });
  }
});

test("local-only dry-run accepts a custom skill definition and output callback", async () => {
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-custom-skill-"));
  const log = [];
  try {
    const result = await applyOptionalSkills({
      target,
      skills: ["local-fixture"],
      dryRun: true,
      output: { log: (line) => log.push(String(line)) },
      skillDefinitions: [{ value: "local-fixture", source: "fixture", revision: "revision", license: "MIT", destName: "local-fixture" }]
    });
    assert.deepEqual(result.selectedSkills, ["local-fixture"]);
    assert(log.some((line) => line.includes("copy")));
  } finally {
    await fs.rm(target, { recursive: true, force: true });
  }
});
