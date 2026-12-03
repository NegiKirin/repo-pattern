import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { doctorProject } from "../../src/doctor.mjs";
import { printAudit, printDoctor, renderDoctor } from "../../src/ui/reports.mjs";

import { fileURLToPath } from "node:url";
import { test } from "node:test";

const repoRoot = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const cliPath = path.join(repoRoot, "bin", "repo-pattern.mjs");

function runCli(args, env = process.env) {
  return spawnSync(process.execPath, [cliPath, ...args], { cwd: repoRoot, env, encoding: "utf8" });
}

test("doctor output contracts preserve failure, verbose, silent, and CLI behavior", async () => {
  // protects=doctor failure output, verbose detail counts, silent mode, CLI status, target quoting, and no-write behavior; fails_when=diagnostics disappear, silent mode emits output, or CLI output/status changes; no_claim=exact ANSI bytes or successful live workspace health.
  await runDoctorOutputChecks();
});

test("renderDoctor and printAudit cover warnings, repair guidance, and verbose checks", () => {
  const output = [];
  const previousLog = console.log;
  console.log = (line = "") => output.push(String(line));
  try {
    renderDoctor({
      target: "/tmp/project\u0000'", setupPipeline: "both", verbose: true,
      checks: [
        { id: "workspace.metadata", group: "Workspace", label: ".repo-pattern/.repo-pattern.json missing", ok: false, reason: "metadata missing",
          repair: { id: "metadata", before: "Initialize repo-pattern with repo-pattern setup --target ", target: true, after: " --yes, or restore valid metadata from backup." } },
        { group: "Settings & MCP", label: ".mcp.json missing", ok: true },
        { group: "ECC", label: "ECC plugin installation is required", ok: true }
      ],
      notices: [
        { id: "browser", severity: "warning", message: "browser skipped" },
        { id: "permissions", severity: "warning", message: "Project permissions.defaultMode=bypassPermissions" },
        { id: "status", severity: "info", message: "normal information" }
      ]
    });
    const doctorText = output.join("\n");
    assert.match(doctorText, /FAIL/);
    assert.match(doctorText, /Initialize repo-pattern/);
    assert.doesNotMatch(doctorText, /\u0000/);
    assert.match(doctorText, /Warnings/);
    assert.match(doctorText, /Detailed checks/);

    output.length = 0;
    printAudit({
      target: "/tmp/audit", state: "PARTIAL", hasClaudeDir: false, hasMcpJson: false,
      hasRepoPatternJson: false, hasHardcodedMcpPath: true, hasSettingsLocalTracked: true,
      hasSettingsHooks: true, repoPattern: { workflow: "none" }, gstack: null,
      hasClaudeSkillsDir: true, hasOnlyManagedSkills: false, hasClaudeCommandsDir: true,
      hasClaudeHooksDir: true, hasClaudeScriptsDir: true, hasClaudeRulesDir: true,
      hasOnlyEccRulesDir: false, hasClaudeEccRulesDir: true, hasManagedEccRules: false,
      hasManagedEccAgents: true, hasClaudeAgentsDir: false
    });
    const auditText = output.join("\n");
    assert.match(auditText, /hardcoded machine path/);
    assert.match(auditText, /settings\.local\.json tracked/);
    assert.match(auditText, /\.claude\/commands present/);
    assert.match(auditText, /\.claude\/agents is missing/);
  } finally {
    console.log = previousLog;
  }
});

test("doctor updates lock metadata without mutating on dry-run", async () => {
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-doctor-lock-"));
  try {
    const setup = runCli(["setup", "--target", target, "--setup-pipeline", "none", "--yes"]);
    assert.equal(setup.status, 0, setup.stderr);
    const lockPath = path.join(target, ".repo-pattern", ".repo-pattern.lock.json");
    const before = JSON.parse(await fs.readFile(lockPath, "utf8"));
    await doctorProject(target, { updateLock: true, dryRun: true, silent: true });
    const afterDryRun = JSON.parse(await fs.readFile(lockPath, "utf8"));
    assert.deepEqual(afterDryRun, before);
    await doctorProject(target, { updateLock: true, silent: true });
    const after = JSON.parse(await fs.readFile(lockPath, "utf8"));
    assert.match(after.repoPattern.lastDoctorRun, /^20\d\d-\d\d-\d\dT/);
  } finally {
    await fs.rm(target, { recursive: true, force: true });
  }
});

test("doctor reports MCP drift and manual ECC plugin guidance", async () => {
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-doctor-drift-"));
  try {
    const setup = runCli(["setup", "--target", target, "--setup-pipeline", "none", "--yes"]);
    assert.equal(setup.status, 0, setup.stderr);
    const configPath = path.join(target, ".repo-pattern", ".repo-pattern.json");
    const lockPath = path.join(target, ".repo-pattern", ".repo-pattern.lock.json");
    const settingsPath = path.join(target, ".claude", "settings.json");
    const config = JSON.parse(await fs.readFile(configPath, "utf8"));
    config.workflow = "ecc-native";
    await fs.writeFile(configPath, JSON.stringify(config));
    const lock = JSON.parse(await fs.readFile(lockPath, "utf8"));
    lock.ecc = { status: "manual-plugin-install-required" };
    lock.mcp = { enabledServers: ["context7"] };
    await fs.writeFile(lockPath, JSON.stringify(lock));
    const settings = JSON.parse(await fs.readFile(settingsPath, "utf8"));
    settings.enabledMcpjsonServers = [];
    await fs.writeFile(settingsPath, JSON.stringify(settings));
    const report = [];
    await assert.rejects(
      () => doctorProject(target, { output: { doctor: (value) => report.push(value) } }),
      /Doctor failed/
    );
    assert.equal(report.length, 1);
    assert(report[0].checks.some((check) => check.label.includes("enabledMcpjsonServers matches")));
    assert(report[0].infoRows.includes("ECC plugin installation is required; open Claude Code and run:"));
    assert(report[0].infoRows.includes("/plugin install ecc@ecc"));
  } finally {
    await fs.rm(target, { recursive: true, force: true });
  }
});

test("doctor rejects symlinked lock state before auditing the workspace", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-doctor-symlink-"));
  const target = path.join(root, "target");
  const outside = path.join(root, "outside");
  try {
    await fs.mkdir(path.join(target, ".repo-pattern"), { recursive: true });
    await fs.writeFile(outside, "private state");
    await fs.rm(path.join(target, ".repo-pattern"), { recursive: true });
    await fs.symlink(outside, path.join(target, ".repo-pattern"));
    await assert.rejects(() => doctorProject(target, { silent: true }), /must not be a symlink/);
    assert.equal(await fs.readFile(outside, "utf8"), "private state");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("doctor rendering preserves explicit repair and notice meaning when wording changes", () => {
  const output = [];
  const previousLog = console.log;
  console.log = (line = "") => output.push(String(line));
  try {
    const report = {
      target: "/tmp/project with 'quote\u0000", setupPipeline: "none", verbose: false,
      checks: [{ id: "workspace.metadata", group: "Workspace", ok: false,
        label: "gstack browser healthy\u0000", reason: "Explicit reason\u0000",
        repair: { id: "initialize", before: "Run setup --target ", target: true, after: " --yes.\u0000" } }],
      infoRows: ["ignored legacy text"],
      notices: [
        { id: "warning", severity: "warning", message: "Plain warning\u0000" },
        { id: "information", severity: "info", message: "browser skipped is information" }
      ]
    };
    renderDoctor(report);
    const text = output.join("\n");
    assert.match(text, /Workspace  FAIL · 0 passed, 1 failed, 1 total/);
    assert.match(text, /Why: Explicit reason/);
    assert(text.includes("Repair: Run setup --target '/tmp/project with '\\''quote' --yes."));
    assert.match(text, /! Plain warning/);
    assert.match(text, /i browser skipped is information/);
    assert.doesNotMatch(text, /ignored legacy|Review the local gstack|\u0000/);
    output.length = 0;
    renderDoctor({ ...report, checks: [], notices: [] });
    assert.doesNotMatch(output.join("\n"), /Warnings|Information|ignored legacy/);
    output.length = 0;
    renderDoctor({ ...report, checks: [], notices: undefined, infoRows: ["browser skipped legacy"] });
    assert.match(output.join("\n"), /i browser skipped legacy/);
    assert.doesNotMatch(output.join("\n"), /Warnings/);
  } finally {
    console.log = previousLog;
  }
});

test("metadata-less doctor reports use generic repairs without decoding labels", () => {
  const output = [];
  const previousLog = console.log;
  console.log = (line = "") => output.push(String(line));
  try {
    for (const [label, expected] of [
      ["settings.json not tracked", /Stop tracking this file/],
      ["lock.json missing", /Restore the lock file/],
      ["settings.json invalid", /Review and repair this generated configuration/],
      [".mcp.json invalid", /Review and repair this generated configuration/],
      [".claude exists", /Restore the .claude workspace directory/],
      ...["skills", "commands", "hooks", "scripts"].map((name) => [`.claude/${name} unexpected`, /Move the unexpected runtime item/]),
      ["gstack invalid", /Review the local gstack installation/],
      ["ECC rules missing", /Restore the expected repo-pattern-managed ECC/],
      ["ecc agents missing", /Restore the expected repo-pattern-managed ECC/],
      ["unknown workspace path", /Repair by restoring the expected workspace path/]
    ]) {
      output.length = 0;
      renderDoctor({ target: "/tmp/project", setupPipeline: "none", checks: [{ group: "Workspace", label, ok: false }], infoRows: [], verbose: false });
      assert.match(output.join("\n"), /Repair by restoring the expected workspace path/, label);
      if (!label.startsWith("unknown")) assert.doesNotMatch(output.join("\n"), expected, label);
      assert.match(output.join("\n"), /The expected workspace condition is not met/);
    }
    output.length = 0;
    renderDoctor({ target: "/tmp/project", setupPipeline: "none", checks: [], infoRows: [], verbose: false });
    assert.match(output.join("\n"), /Status  PASS/);
    assert.match(output.join("\n"), /N\/A/);
    assert.match(output.join("\n"), /doctor --verbose/);
    assert.doesNotMatch(output.join("\n"), /Issues|Warnings|Information/);
  } finally {
    console.log = previousLog;
  }
});

test("audit distinguishes failed managed assets from empty and healthy workspaces", () => {
  const output = [];
  const previousLog = console.log;
  console.log = (line = "") => output.push(String(line));
  try {
    printAudit({ target: "/tmp/project", state: "EMPTY" });
    assert.doesNotMatch(output.join("\n"), /missing|drifted|not empty/);
    output.length = 0;
    printAudit({ target: "/tmp/project", state: "PARTIAL", hasClaudeDir: true, hasMcpJson: true, hasRepoPatternJson: true,
      hasSettingsHooks: true, repoPattern: { workflow: "ecc-gstack", runtime: { localSkills: true } },
      gstack: { checkoutValid: false, stateValid: false, wrappersValid: false, assetsValid: false, sidecarsValid: false },
      lock: { gstack: { status: "failed" } }, hasClaudeAgentsDir: true, hasManagedEccAgents: false });
    const text = output.join("\n");
    for (const message of ["checkout is missing or invalid", "state is missing", "wrappers have drifted", "workflow assets have drifted", "review sidecars have drifted", "bootstrap failed", "does not match managed optional skills", ".claude/agents is not repo-pattern-managed"]) assert.ok(text.includes(message), message);
    assert.doesNotMatch(text, /hooks not empty/);
  } finally {
    console.log = previousLog;
  }
});

export async function runDoctorOutputChecks() {
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-doctor-output-"));
  try {
    const before = await fs.readdir(target);
    let output = [];
    const previousLog = console.log;
    console.log = (line = "") => output.push(String(line));
    try {
      await assert.rejects(() => doctorProject(target, { output: { doctor: printDoctor } }), /Doctor failed/);
      assert(output.join("\n").includes("Workspace"));
      assert(output.join("\n").includes("FAIL"));
      assert(output.join("\n").includes("Repair:"));
      assert(output.join("\n").includes("Information"));
      assert(!output.join("\n").includes("Warnings and information"));
      output = [];
      await assert.rejects(() => doctorProject(target, { verbose: true, output: { doctor: printDoctor } }), /Doctor failed/);
      const verboseText = output.join("\n");
      assert(verboseText.includes("Detailed checks"));
      assert.equal((verboseText.match(/✗ \.claude exists/g) || []).length, 2);
      const summaryCounts = [...verboseText.matchAll(/(?:Workspace|Settings & MCP|ECC|gstack)  (?:PASS|WARN|FAIL|N\/A) · (\d+) passed, (\d+) failed, (\d+) total/g)];
      assert.equal(summaryCounts.length, 4);
      assert.equal(summaryCounts.reduce((sum, [, , , total]) => sum + Number(total), 0), 19);
      output = [];
      await assert.rejects(() => doctorProject(target, { silent: true, verbose: true, output: { doctor: printDoctor } }), /Doctor failed/);
      assert.deepEqual(output, []);
      assert.deepEqual(await fs.readdir(target), before);
    } finally {
      console.log = previousLog;
    }

    const wrongCommand = runCli(["audit", "--verbose"]);
    assert.equal(wrongCommand.status, 2);
    const help = runCli(["help"]);
    assert.match(help.stdout, /doctor \[--target <path>\] \[--verbose\]/);
    const plain = runCli(["doctor", "--target", target], { ...process.env, CI: "1", NO_COLOR: "1", TERM: "dumb" });
    assert.notEqual(plain.status, 0);
    assert.doesNotMatch(plain.stdout, /\x1b\[/);
    const verbose = runCli(["doctor", "--target", target, "--verbose"]);
    assert.notEqual(verbose.status, 0);
    assert.match(verbose.stdout, /Detailed checks/);
    assert.match(verbose.stdout, /Repair:/);
    const quoted = await fs.mkdtemp(path.join(os.tmpdir(), "doctor space ' quote-"));
    try {
      const result = runCli(["doctor", "--target", quoted]);
      assert.notEqual(result.status, 0);
      assert(result.stdout.includes(quoted));
    } finally {
      await fs.rm(quoted, { recursive: true, force: true });
    }
  } finally {
    await fs.rm(target, { recursive: true, force: true });
  }
}
