import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as doctor from "../../src/doctor.mjs";
import { provisionProject } from "../../src/setup/provision.mjs";
import { gstackCheckoutPath, resolveGstackCheckout } from "../../src/gstack/gstack.mjs";
import { commitGstackFixture, installGstackSafetyFixture, installGstackUpstreamSetupFixture } from "../fixtures/fixtures.mjs";

const cliPath = fileURLToPath(new URL("../../bin/repo-pattern.mjs", import.meta.url));

async function snapshot(target) {
  const entries = await fs.readdir(target, { recursive: true });
  return Promise.all(entries.sort().map(async (entry) => {
    const file = path.join(target, entry);
    const stat = await fs.lstat(file);
    return [entry, stat.mode, stat.mtimeMs, stat.isFile() ? await fs.readFile(file, "utf8") : null];
  }));
}

test("inspection preserves healthy and drifted workspace files and wrapper reports", async () => {
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-inspection-managed-"));
  const output = [];
  const previousLog = console.log;
  try {
    const setup = spawnSync(process.execPath, [cliPath, "setup", "--target", target, "--setup-pipeline", "none", "--yes"], { encoding: "utf8" });
    assert.equal(setup.status, 0, setup.stderr);
    console.log = (...args) => output.push(args);
    const before = await snapshot(target);
    const healthy = await doctor.inspectDoctorProject(target, { verbose: true });
    assert.equal(healthy.setupPipeline, "none");
    assert.equal(healthy.verbose, true);
    assert.deepEqual(healthy.notices, [{ id: "setup-status", severity: "info", message: "setup pipeline: none" }]);
    assert(healthy.checks.length > 0 && healthy.checks.every((check) => check.ok));
    assert.deepEqual(await snapshot(target), before);
    const reports = [];
    assert.equal(await doctor.doctorProject(target, { verbose: true, output: { doctor: (report) => reports.push(report) } }), undefined);
    assert.deepEqual(reports, [healthy]);
    const cli = spawnSync(process.execPath, [cliPath, "doctor", "--target", target], { encoding: "utf8" });
    assert.equal(cli.status, 0, cli.stderr);
    assert.match(cli.stdout, /Status  PASS/);
    assert.equal(cli.stderr, "");

    await fs.mkdir(path.join(target, ".claude", "commands"));
    await fs.writeFile(path.join(target, ".claude", "commands", "keep.txt"), "user content");
    const driftedBefore = await snapshot(target);
    const drifted = await doctor.inspectDoctorProject(target);
    assert(drifted.checks.some((check) => !check.ok && check.label === ".claude/commands does not exist"));
    await assert.rejects(() => doctor.doctorProject(target, { output: { doctor: (report) => reports.push(report) } }), /^Error: Doctor failed with 1 failure\(s\)\.$/);
    assert.deepEqual(reports[1], drifted);
    assert.deepEqual(await snapshot(target), driftedBefore);
    assert.deepEqual(output, []);
  } finally {
    console.log = previousLog;
    await fs.rm(target, { recursive: true, force: true });
  }
});

test("gstack inspection preserves workspace files and directories with unmanaged browser status", async () => {
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-inspection-gstack-"));
  const previousLog = console.log;
  try {
    const checkout = gstackCheckoutPath(target);
    await fs.mkdir(checkout, { recursive: true });
    await installGstackUpstreamSetupFixture(checkout);
    await installGstackSafetyFixture(checkout);
    await fs.writeFile(path.join(checkout, "SKILL.md"), "Fixture gstack\n");
    assert.equal(spawnSync("git", ["init", "--quiet"], { cwd: checkout }).status, 0);
    commitGstackFixture(checkout);
    console.log = () => {};
    await provisionProject({
      sourceRoot: fileURLToPath(new URL("../../", import.meta.url)), target,
      setupPipeline: "gstack", migrate: true, applyRules: false,
      resolveGstackCheckout: (options) => resolveGstackCheckout({ ...options, expectedCommit: null,
        globalCheckout: path.join(target, "missing-global"), clone: () => { throw new Error("fixture clone escape"); } })
    });
    const before = await snapshot(target);
    const healthy = await doctor.inspectDoctorProject(target);
    assert(healthy.checks.every((check) => check.ok));
    // protects=inspection reports unmanaged browser status without claiming readiness; fails_when=doctor reports browser readiness; no_claim=offline fixtures do not verify browser availability.
    assert(healthy.notices.some(({ message }) => message === "Browser provisioning is not managed by repo-pattern. Browser workflows require a separately provisioned and configured browser; browser readiness was not checked."));
    assert.deepEqual(await snapshot(target), before);

    const lockPath = path.join(target, ".repo-pattern", ".repo-pattern.lock.json");
    const lock = JSON.parse(await fs.readFile(lockPath, "utf8"));
    await fs.writeFile(lockPath, JSON.stringify({ ...lock, gstack: { ...lock.gstack, installMode: "global" } }));
    const installMode = await doctor.inspectDoctorProject(target);
    assert.deepEqual(installMode.checks.find(({ id }) => id === "gstack.lock.install-mode"), {
      id: "gstack.lock.install-mode", ok: false, label: "gstack install mode is project-local", silent: false,
      group: "gstack", reason: "The project-local gstack installation or runtime is incomplete.",
      repair: { id: "gstack", before: "Review the local gstack installation; rerun repo-pattern setup --target ", target: true, after: " --yes only if that pipeline is intended." }
    });
    await fs.writeFile(lockPath, JSON.stringify({ ...lock, gstack: { ...lock.gstack, path: "wrong", statePath: "wrong" } }));
    const paths = await doctor.inspectDoctorProject(target);
    assert.equal(paths.checks.find(({ id }) => id === "gstack.lock.paths").repair.id, "gstack");
    await fs.writeFile(lockPath, JSON.stringify({ ...lock, ecc: { appliedAgents: ["keyword-error"], agentsSyncedBy: "repo-pattern-auto-cache" } }));
    const eccReport = await doctor.inspectDoctorProject(target);
    const eccCheck = eccReport.checks.find(({ id }) => id === "ecc.agents-provenance");
    assert.equal(eccCheck.group, "ECC");
    assert.equal(eccCheck.repair.id, "lock");
    await fs.writeFile(lockPath, JSON.stringify(lock));
    const settingsPath = path.join(target, ".claude", "settings.json");
    const settings = JSON.parse(await fs.readFile(settingsPath, "utf8"));
    await fs.writeFile(settingsPath, JSON.stringify({ ...settings, hooks: { "keyword-error": [{ hooks: [{ command: "keyword-error" }] }] } }));
    const settingsReport = await doctor.inspectDoctorProject(target);
    const settingsCheck = settingsReport.checks.find(({ id }) => id === "gstack.plan-tune-settings");
    assert.equal(settingsCheck.repair.id, "gstack");
    assert.equal(settingsCheck.reason, "Generated settings or selected MCP server values do not match the expected project state.");
    settingsCheck.repair.before = "mutated";
    const isolated = await doctor.inspectDoctorProject(target);
    assert.notEqual(isolated.checks.find(({ id }) => id === "gstack.plan-tune-settings").repair.before, "mutated");
    await fs.writeFile(settingsPath, JSON.stringify(settings));

    await fs.writeFile(path.join(checkout, "node_modules", "playwright", "index.mjs"),
      "export const chromium={launch:async()=>({newPage:async()=>({goto:async()=>{},textContent:async()=> 'unexpected'}),close:async()=>{}})}");
    const failedBefore = await snapshot(target);
    const failed = await doctor.inspectDoctorProject(target);
    // protects=inspection ignores browser fixture failures and preserves non-browser health; fails_when=browser content changes inspection result; no_claim=browser readiness is not checked.
    assert(failed.checks.every((check) => check.ok));
    assert(failed.notices.some(({ message }) => message.includes("browser readiness was not checked")));
    assert.deepEqual(await snapshot(target), failedBefore);

    const documentPath = path.join(target, ".repo-pattern", "gstack", "documents.json");
    const resources = ["settings.json", "ECC-lock.json.md"];
    await fs.writeFile(documentPath, JSON.stringify({ version: 2, files: resources.map((resource) => ({ path: resource, sha256: "0".repeat(64) })) }));
    const collisions = await doctor.inspectDoctorProject(target);
    assert.deepEqual(collisions.checks.filter(({ id }) => id === "gstack.documents.file").map(({ id, resource, group, reason, repair }) => [id, resource, group, reason, repair.id]), [
      ["gstack.documents.file", "settings.json", "gstack", "The project-local gstack installation or runtime is incomplete.", "gstack"],
      ["gstack.documents.file", "ECC-lock.json.md", "gstack", "The project-local gstack installation or runtime is incomplete.", "gstack"]
    ]);
    assert.equal(collisions.checks.some(({ id }) => id === "gstack.runtime.chromium"), false);
  } finally {
    console.log = previousLog;
    await fs.rm(target, { recursive: true, force: true });
  }
});

test("inspection propagates operational errors and rejects symlinked state without writes", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-inspection-safety-"));
  const target = path.join(root, "target");
  const outside = path.join(root, "outside");
  try {
    await fs.mkdir(target);
    await fs.mkdir(outside);
    await fs.writeFile(path.join(outside, "keep.txt"), "private state");
    const before = await snapshot(outside);
    await fs.symlink(outside, path.join(target, ".repo-pattern"));
    await assert.rejects(() => doctor.inspectDoctorProject(target), /\.repo-pattern must not be a symlink/);
    await fs.unlink(path.join(target, ".repo-pattern"));
    await fs.mkdir(path.join(target, ".repo-pattern"));
    const lockPath = path.join(target, ".repo-pattern", ".repo-pattern.lock.json");
    await fs.symlink(path.join(outside, "keep.txt"), lockPath);
    await assert.rejects(() => doctor.inspectDoctorProject(target), /lock\.json must not be a symlink/);
    assert.deepEqual(await snapshot(outside), before);
    await fs.unlink(lockPath);
    await fs.mkdir(lockPath);
    await assert.rejects(() => doctor.inspectDoctorProject(target), { code: "EISDIR" });
    assert((await fs.stat(lockPath)).isDirectory());
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("inspection returns unhealthy checks without presentation or workspace writes", async () => {
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-inspection-"));
  const previousLog = console.log;
  const output = [];
  console.log = (...args) => output.push(args);
  try {
    const report = await doctor.inspectDoctorProject(target);
    assert.equal(report.target, target);
    assert.equal(report.setupPipeline, "ecc");
    assert.equal(report.verbose, false);
    assert.equal(report.checks.length, 19);
    assert.deepEqual(report.checks.map(({ id, group, repair }) => [id, group, repair.id]), [
      ["workspace.skills-preserved", "Workspace", "runtime"],
      ["workspace.commands-absent", "Workspace", "runtime"],
      ["workspace.hooks-managed", "Workspace", "runtime"],
      ["workspace.scripts-absent", "Workspace", "runtime"],
      ["workspace.ecc-managed", "ECC", "ecc"],
      ["workspace.claude", "Workspace", "claude"],
      ["settings.attribution-hook", "Settings & MCP", "settings"],
      ["settings.not-tracked", "Settings & MCP", "untracked"],
      ["settings-local.not-tracked", "Settings & MCP", "untracked"],
      ["mcp.not-tracked", "Settings & MCP", "untracked"],
      ["lock.not-tracked", "Settings & MCP", "untracked"],
      ["mcp.paths", "Settings & MCP", "settings"],
      ["metadata.exists", "Workspace", "metadata"],
      ["metadata.workflow", "Workspace", "metadata"],
      ["metadata.local-skills", "Workspace", "metadata"],
      ["metadata.local-commands", "Workspace", "metadata"],
      ["metadata.local-hooks", "Workspace", "metadata"],
      ["metadata.local-scripts", "Workspace", "metadata"],
      ["metadata.local-rules", "Workspace", "metadata"]
    ]);
    assert.deepEqual(report.checks.find((check) => check.label === ".claude/skills is preserved for initialized repo-pattern projects"), {
      id: "workspace.skills-preserved",
      ok: true,
      label: ".claude/skills is preserved for initialized repo-pattern projects",
      silent: false,
      group: "Workspace",
      reason: "An unexpected Claude runtime path is present or required workspace metadata is missing.",
      repair: { id: "runtime", before: "Move the unexpected runtime item only after confirming it is not project-owned; rerun repo-pattern setup --target ", target: true, after: " --yes if this project should be initialized." }
    });
    assert(report.checks.some((check) => !check.ok && check.label === ".claude exists"));
    assert.deepEqual(output, []);
    assert.deepEqual(await fs.readdir(target), []);
  } finally {
    console.log = previousLog;
    await fs.rm(target, { recursive: true, force: true });
  }
});
