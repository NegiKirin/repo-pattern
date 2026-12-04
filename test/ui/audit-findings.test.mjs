import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { auditProject } from "../../src/audit.mjs";
import { printAudit } from "../../src/ui/reports.mjs";

async function snapshot(target) {
  const entries = await fs.readdir(target, { recursive: true });
  return Promise.all(entries.sort().map(async (entry) => {
    const file = path.join(target, entry);
    const stat = await fs.lstat(file);
    return [entry, stat.mode, stat.mtimeMs, stat.isFile() ? await fs.readFile(file, "utf8") : null];
  }));
}

test("audit findings preserve workspace files, CLI warnings, and operational errors", async () => {
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-audit-preserved-"));
  const cli = fileURLToPath(new URL("../../bin/repo-pattern.mjs", import.meta.url));
  try {
    const setup = spawnSync(process.execPath, [cli, "setup", "--target", target, "--setup-pipeline", "none", "--yes"], { encoding: "utf8" });
    assert.equal(setup.status, 0, setup.stderr);
    const before = await snapshot(target);
    const healthy = await auditProject(target);
    assert.equal(healthy.state, "NO_PIPELINE_MINIMAL");
    assert.deepEqual(healthy.findings.map(({ id }) => id), ["settings.unexpected-hooks", "workspace.hooks-present"]);
    assert.deepEqual(await snapshot(target), before);
    await fs.mkdir(path.join(target, ".claude", "commands"));
    await fs.writeFile(path.join(target, ".claude", "commands", "keep.txt"), "user content");
    const driftedBefore = await snapshot(target);
    const drifted = await auditProject(target);
    assert.equal(drifted.state, "LEGACY_VENDOR");
    assert.deepEqual(drifted.findings.map(({ id }) => id), ["settings.unexpected-hooks", "workspace.commands-present", "workspace.hooks-present"]);
    const result = spawnSync(process.execPath, [cli, "audit", "--target", target], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, /State   LEGACY_VENDOR/);
    assert(result.stdout.indexOf(".claude/commands present") < result.stdout.indexOf(".claude/hooks present"));
    assert.deepEqual(await snapshot(target), driftedBefore);
    const lock = path.join(target, ".repo-pattern", ".repo-pattern.lock.json");
    await fs.unlink(lock);
    await fs.mkdir(lock);
    const errorBefore = await snapshot(target);
    await assert.rejects(() => auditProject(target), { code: "EISDIR" });
    assert.deepEqual(await snapshot(target), errorBefore);
  } finally {
    await fs.rm(target, { recursive: true, force: true });
  }
});

test("audit findings identify managed and unmanaged surfaces in stable order", async () => {
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-audit-identities-"));
  try {
    await fs.writeFile(path.join(target, ".mcp.json"), '{"path":"/home/example"}');
    assert.deepEqual((await auditProject(target)).findings.map(({ id }) => id), [
      "workspace.claude-missing", "workspace.metadata-missing", "mcp.hardcoded-path"
    ]);
    for (const directory of ["skills/custom", "commands", "hooks", "scripts", "rules/ecc", "rules/custom", "agents/custom"]) {
      await fs.mkdir(path.join(target, ".claude", directory), { recursive: true });
    }
    await fs.mkdir(path.join(target, ".repo-pattern"));
    const config = path.join(target, ".repo-pattern", ".repo-pattern.json");
    const lock = path.join(target, ".repo-pattern", ".repo-pattern.lock.json");
    await fs.writeFile(config, JSON.stringify({ workflow: "gstack", runtime: { localSkills: true } }));
    await fs.writeFile(lock, JSON.stringify({ gstack: { status: "failed" } }));
    await fs.writeFile(path.join(target, ".claude", "settings.local.json"), "{}");
    for (const args of [["init", "--quiet"], ["add", ".claude/settings.local.json"]]) {
      const result = spawnSync("git", ["-c", "core.excludesFile=/dev/null", ...args], { cwd: target, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
    }
    const report = await auditProject(target);
    assert.equal(report.state, "LEGACY_VENDOR");
    assert.deepEqual(report.findings.map(({ id }) => id), [
      "mcp.hardcoded-path", "settings.local-tracked", "gstack.checkout-invalid", "gstack.state-missing",
      "gstack.wrappers-drifted", "gstack.assets-drifted", "gstack.sidecars-drifted", "gstack.bootstrap-failed",
      "skills.managed-mismatch", "skills.unmanaged", "workspace.commands-present", "workspace.hooks-present",
      "workspace.scripts-present", "rules.non-ecc", "ecc.rules-unmanaged", "ecc.agents-unmanaged"
    ]);
    assert.equal(new Set(report.findings.map(({ id }) => id)).size, report.findings.length);
    assert(report.findings.every(({ severity }) => severity === "warning"));
    await fs.writeFile(lock, JSON.stringify({ ecc: { appliedAgents: ["expected"] } }));
    await fs.rm(path.join(target, ".claude", "agents"), { recursive: true });
    assert((await auditProject(target)).findings.some(({ id, message }) => id === "ecc.agents-missing" && message === ".claude/agents is missing for repo-pattern-managed ECC agents"));
  } finally {
    await fs.rm(target, { recursive: true, force: true });
  }
});

test("audit rendering trusts finding metadata instead of raw flags or message wording", () => {
  const previousLog = console.log;
  const lines = [];
  console.log = (line = "") => lines.push(String(line));
  try {
    const finding = { id: "mcp.config-missing", severity: "warning", message: "Renamed diagnostic\u0000" };
    const report = { target: "/tmp/audit\u0000", state: "PARTIAL", findings: [finding] };
    printAudit(report);
    const text = lines.join("\n");
    assert.match(text, /Renamed diagnostic/);
    assert.doesNotMatch(text, /missing|\u0000/);
    assert.deepEqual(report.findings, [finding]);
    lines.length = 0;
    printAudit({ ...report, findings: [], hasClaudeCommandsDir: true });
    assert.doesNotMatch(lines.join("\n"), /missing|commands present/);
    lines.length = 0;
    printAudit({ target: "/tmp/legacy", state: "PARTIAL" });
    assert.match(lines.join("\n"), /\.claude missing/);
  } finally {
    console.log = previousLog;
  }
});

test("audit returns ordered explicit findings without changing classifications or callbacks", async () => {
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-audit-findings-"));
  try {
    const empty = await auditProject(target);
    assert.equal(empty.state, "EMPTY");
    assert.deepEqual(empty.findings, []);
    await fs.mkdir(path.join(target, ".claude"));
    const reports = [];
    const partial = await auditProject(target, { output: { audit: (report) => reports.push(report) } });
    assert.equal(partial.state, "PARTIAL");
    assert.equal(partial.hasClaudeDir, true);
    assert.equal(reports[0], partial);
    assert.deepEqual(partial.findings, [
      { id: "mcp.config-missing", severity: "warning", message: ".mcp.json missing" },
      { id: "workspace.metadata-missing", severity: "warning", message: ".repo-pattern/.repo-pattern.json missing" }
    ]);
    await auditProject(target, { silent: true, output: { audit: () => assert.fail("silent audit invoked output") } });
  } finally {
    await fs.rm(target, { recursive: true, force: true });
  }
});
