import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { auditProject } from "./audit.mjs";
import { ensureRepoPatternGitignore, isTracked, readJson, readRepoLock, repoLockPath, writePrivateJson } from "./shared/fs-utils.mjs";
import { applyPlanTuneHooks, validateProjectGstack } from "./gstack/gstack.mjs";
import { isValidEccAgentProvenance, verifyAgentInventory } from "./ecc/rules.mjs";
import { claudeVersionSupportsUserScope } from "./setup/bypass-permissions.mjs";
import { printDoctor } from "./ui/reports.mjs";
import { OPTIONAL_SKILLS } from "./skills.mjs";
import { matchesSkillRevision } from "./project-pattern-bundles.mjs";

const execFileAsync = promisify(execFile);

async function detectClaudeCodeVersion() {
  try {
    return (await execFileAsync("claude", ["--version"])).stdout.trim();
  } catch {
    return "";
  }
}

const REPAIRS = {
  untracked: { id: "untracked", before: "Stop tracking this file and retain the local copy; deleting it is not required. If credentials were committed, revoke and rotate them. Never delete local config as a substitute." },
  metadata: { id: "metadata", before: "Initialize repo-pattern with repo-pattern setup --target ", target: true, after: " --yes, or restore valid metadata from backup." },
  lock: { id: "lock", before: "Restore the lock file from backup or rerun repo-pattern setup --target ", target: true, after: " --yes after reviewing local configuration." },
  settings: { id: "settings", before: "Review and repair this generated configuration from the project's selected setup; do not copy credentials into tracked files." },
  claude: { id: "claude", before: "Restore the .claude workspace directory from backup, or initialize repo-pattern with repo-pattern setup --target ", target: true, after: " --yes." },
  runtime: { id: "runtime", before: "Move the unexpected runtime item only after confirming it is not project-owned; rerun repo-pattern setup --target ", target: true, after: " --yes if this project should be initialized." },
  gstack: { id: "gstack", before: "Review the local gstack installation; rerun repo-pattern setup --target ", target: true, after: " --yes only if that pipeline is intended." },
  ecc: { id: "ecc", before: "Restore the expected repo-pattern-managed ECC rules/agents, or rerun repo-pattern setup --target ", target: true, after: " --yes if ECC is intended." },
  generic: { id: "generic", before: "Repair by restoring the expected workspace path or removing only confirmed unmanaged runtime items." }
};

async function addEccChecks(check, audit, lock, target) {
  const appliedRules = lock.ecc?.appliedRules || [];
  const managedRulesClaimed = lock.ecc?.rulesSyncedBy === "repo-pattern-auto-cache" || appliedRules.length > 0;
  if (managedRulesClaimed) {
    const existingRules = new Set(audit.eccRulePackDirs || []);
    check(appliedRules.length > 0, ".repo-pattern/.repo-pattern.lock.json ecc.appliedRules lists synced ECC rule packs", { id: "ecc.applied-rules", group: "ECC", reason: "ECC rules or agent inventory do not match the managed manifest.", repair: REPAIRS.lock });
    const entries = await fs.readdir(path.join(target, ".claude", "rules", "ecc"), { withFileTypes: true }).catch((error) => {
      if (error.code === "ENOTDIR" || error.code === "ENOENT") return null;
      throw error;
    });
    check(entries !== null && entries.every((entry) => entry.isDirectory() && appliedRules.includes(entry.name)), ".claude/rules/ecc contains only ECC-managed project rules", { id: "ecc.rules-only", group: "ECC", reason: "ECC rules or agent inventory do not match the managed manifest.", repair: REPAIRS.ecc });
    check(audit.hasClaudeEccRulesDir && existingRules.size > 0, ".claude/rules/ecc contains synced ECC rule pack directories", { id: "ecc.rules-present", group: "ECC", reason: "ECC rules or agent inventory do not match the managed manifest.", repair: REPAIRS.ecc });
    check(appliedRules.every((rule) => existingRules.has(rule)), "all locked ECC rule packs exist under .claude/rules/ecc", { id: "ecc.rules-match", group: "ECC", reason: "ECC rules or agent inventory do not match the managed manifest.", repair: REPAIRS.ecc });
  }
  const appliedAgents = lock.ecc?.appliedAgents || [];
  const managedAgentsClaimed = lock.ecc?.agentsSyncedBy === "repo-pattern-auto-cache" || appliedAgents.length > 0;
  if (managedAgentsClaimed) {
    check(audit.hasClaudeAgentsDir, ".claude/agents exists for managed ECC agents", { id: "ecc.agents-present", group: "ECC", reason: "ECC rules or agent inventory do not match the managed manifest.", repair: REPAIRS.ecc });
    check(isValidEccAgentProvenance(lock.ecc), ".repo-pattern/.repo-pattern.lock.json ECC agent provenance and manifest are valid", { id: "ecc.agents-provenance", group: "ECC", reason: "ECC rules or agent inventory do not match the managed manifest.", repair: REPAIRS.lock });
    check(await verifyAgentInventory(path.join(target, ".claude", "agents"), appliedAgents, lock.gitnexus?.agents, audit.commentReview.agentManifest), ".claude/agents exactly matches the locked ECC SHA-256 manifest", { id: "ecc.agents-match", group: "ECC", reason: "ECC rules or agent inventory do not match the managed manifest.", repair: REPAIRS.ecc });
  }
}

async function updateDoctorLock(target, lockPath, lock, dryRun) {
  await ensureRepoPatternGitignore(target, { dryRun });
  const updatedLock = {
    ...lock,
    repoPattern: {
      ...(lock.repoPattern || {}),
      lastDoctorRun: new Date().toISOString()
    }
  };
  await writePrivateJson(lockPath, updatedLock, {
    dryRun,
    label: ".repo-pattern/.repo-pattern.lock.json",
    parentLabel: ".repo-pattern"
  });
}

async function addGstackChecks(check, addNotice, target, lock, settings, setupPipeline) {
  if (setupPipeline !== "gstack" && setupPipeline !== "both") return;
  const gstack = await validateProjectGstack(target);
  const checkout = gstack.checkout;
  const statePath = gstack.statePath;
  const expectedSettings = applyPlanTuneHooks(settings, {
    checkout,
    statePath,
    enabled: Boolean(lock.gstack?.planTuneHooks)
  });
  const actualHooks = JSON.stringify(settings.hooks || {});
  const expectedHooks = JSON.stringify(expectedSettings.hooks || {});
  const hookCommands = Object.values(settings.hooks || {}).flatMap((entries) => (entries || []).flatMap((entry) => entry.hooks || [])).map((hook) => hook.command || "");
  const hasHomePathLeak = hookCommands.some((command) => /\/\.claude\/skills\/gstack(?:\/|["'\s]|$)/.test(command) && !command.includes(checkout));
  const gstackCheck = (condition, label, id, reason = "The project-local gstack installation or runtime is incomplete.") => check(condition, label, { id, group: "gstack", reason, repair: REPAIRS.gstack });
  check(lock.gstack?.status === "installed", ".repo-pattern/.repo-pattern.lock.json gstack.status=installed", { id: "gstack.lock.status", group: "gstack", reason: "The project-local gstack installation or runtime is incomplete.", repair: REPAIRS.lock });
  gstackCheck(lock.gstack?.installMode === "project-local", "gstack install mode is project-local", "gstack.lock.install-mode");
  gstackCheck(lock.gstack?.path === ".claude/skills/gstack" && lock.gstack?.statePath === ".repo-pattern/gstack", "gstack lock paths are project-local", "gstack.lock.paths");
  check(gstack.checkoutValid, ".claude/skills/gstack is a valid local Git checkout", { id: "gstack.checkout", group: "gstack", reason: "The project-local gstack installation or runtime is incomplete.", repair: REPAIRS.runtime });
  gstackCheck(gstack.stateValid, ".repo-pattern/gstack state exists", "gstack.state");
  gstackCheck(gstack.wrappersValid, "gstack wrappers match local checkout state", "gstack.wrappers");
  gstackCheck(gstack.assetsValid, "gstack workflow assets match local checkout state", "gstack.assets");
  gstackCheck(gstack.sidecarsValid, "gstack review sidecars match local checkout state", "gstack.sidecars");
  gstackCheck(gstack.documentsValid, "gstack checkout document paths and manifest valid; rerun repo-pattern setup to repair", "gstack.documents");
  for (const [index, error] of gstack.documentErrors.entries()) {
    const diagnostic = gstack.documentDiagnostics[index];
    check(false, error, { id: diagnostic.id, group: "gstack", reason: "The project-local gstack installation or runtime is incomplete.", repair: REPAIRS.gstack, resource: diagnostic.resource });
  }
  for (const warning of gstack.documentWarnings) addNotice("gstack.documents-warning", "info", `gstack documents: ${warning}; not traversed`);
  for (const runtime of gstack.runtimeChecks) gstackCheck(runtime.ok, `gstack ${runtime.stage}${runtime.ok ? " executable" : `: ${runtime.error}`}`, runtime.id);
  gstackCheck(gstack.runtimeValid, "gstack browse/design/PDF runtimes ready; rerun repo-pattern setup to repair failures", "gstack.runtime");
  addNotice("gstack.browser-unmanaged", "info", "Browser provisioning is not managed by repo-pattern. Browser workflows require a separately provisioned and configured browser; browser readiness was not checked.");
  check(
    !lock.gstack?.planTuneHooks || await Promise.all(["question-log-hook", "question-preference-hook"].map(async (hookName) => {
      const hook = path.join(checkout, "hosts", "claude", "hooks", hookName);
      try {
        const stat = await fs.lstat(hook);
        if (!stat.isFile() || stat.isSymbolicLink()) return false;
        await fs.access(hook, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    })).then((valid) => valid.every(Boolean)),
    "gstack plan-tune hook files are local and executable",
    { id: "gstack.plan-tune-files", group: "gstack", reason: "The project-local gstack installation or runtime is incomplete.", repair: REPAIRS.gstack }
  );
  gstackCheck(actualHooks === expectedHooks, "gstack plan-tune hooks match local settings", "gstack.plan-tune-settings", "Generated settings or selected MCP server values do not match the expected project state.");
  gstackCheck(!hasHomePathLeak, "gstack hooks do not reference home or global paths", "gstack.plan-tune-paths");
}

async function assertNoDoctorLockSymlink(target) {
  const statePath = path.dirname(repoLockPath(target));
  try {
    if ((await fs.lstat(statePath)).isSymbolicLink()) {
      throw new Error(".repo-pattern must not be a symlink.");
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const lockPath = repoLockPath(target);
  try {
    if ((await fs.lstat(lockPath)).isSymbolicLink()) {
      throw new Error(".repo-pattern/.repo-pattern.lock.json must not be a symlink.");
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function collectDoctorReport(target, verbose) {
  await assertNoDoctorLockSymlink(target);
  const audit = await auditProject(target);
  const checks = [];
  const infoRows = [];
  const notices = [];
  const addNotice = (id, severity, message) => {
    infoRows.push(message);
    notices.push({ id, severity, message });
  };

  const check = (condition, label, { id, silentPass = false, group, reason, repair = REPAIRS.generic, resource } = {}) => {
    checks.push({ id, ok: Boolean(condition), label, silent: Boolean(condition && silentPass), group, reason, repair: { ...repair }, ...(resource ? { resource } : {}) });
  };

  const lock = await readRepoLock(target, {});
  const allowSourceSkills = audit.repoPattern?.mode === "template";
  const managedSkills = audit.repoPattern?.runtime?.localSkills === true && Array.isArray(audit.repoPattern?.optionalSkills) && audit.expectedSkillDirs.length > 0 && audit.hasAllExpectedSkills;
  const workspaceCheck = (condition, label, id, repair = REPAIRS.runtime, reason = "An unexpected Claude runtime path is present or required workspace metadata is missing.") => check(condition, label, { id, group: "Workspace", reason, repair });
  workspaceCheck(!audit.hasClaudeSkillsDir || allowSourceSkills || audit.hasRepoPatternJson, ".claude/skills is preserved for initialized repo-pattern projects", "workspace.skills-preserved");
  workspaceCheck(!audit.hasClaudeCommandsDir, ".claude/commands does not exist", "workspace.commands-absent");
  workspaceCheck(!audit.hasClaudeHooksDir || audit.hasOnlyGeneratedAttributionHookFile, ".claude/hooks contains only repo-pattern-managed hooks", "workspace.hooks-managed");
  workspaceCheck(!audit.hasClaudeScriptsDir, ".claude/scripts does not exist", "workspace.scripts-absent");
  check(!audit.hasClaudeEccRulesDir || audit.hasManagedEccRules, ".claude/rules/ecc is repo-pattern-managed when present", { id: "workspace.ecc-managed", group: "ECC", reason: "ECC rules or agent inventory do not match the managed manifest.", repair: REPAIRS.ecc });
  workspaceCheck(audit.hasClaudeDir, ".claude exists", "workspace.claude", REPAIRS.claude);
  const usesGstack = audit.repoPattern?.workflow === "gstack" || audit.repoPattern?.workflow === "ecc-gstack";
  const settingsCheck = (condition, label, id, repair = REPAIRS.settings, reason = "Generated settings or selected MCP server values do not match the expected project state.") => check(condition, label, { id, group: "Settings & MCP", reason, repair });
  settingsCheck(!audit.hasSettingsHooks || usesGstack || audit.hasManagedGeneratedAttributionHook, ".claude/settings.json includes the managed attribution removal hook", "settings.attribution-hook");
  settingsCheck(!isTracked(target, ".claude/settings.json"), ".claude/settings.json is not tracked", "settings.not-tracked", REPAIRS.untracked, "This generated configuration is tracked by Git and may expose machine-specific data.");
  settingsCheck(!isTracked(target, ".claude/settings.local.json"), ".claude/settings.local.json is not tracked", "settings-local.not-tracked", REPAIRS.untracked, "This generated configuration is tracked by Git and may expose machine-specific data.");
  settingsCheck(!isTracked(target, ".mcp.json"), ".mcp.json is not tracked", "mcp.not-tracked", REPAIRS.untracked, "This generated configuration is tracked by Git and may expose machine-specific data.");
  settingsCheck(!isTracked(target, ".repo-pattern/.repo-pattern.lock.json"), ".repo-pattern/.repo-pattern.lock.json is not tracked", "lock.not-tracked", REPAIRS.untracked, "This generated configuration is tracked by Git and may expose machine-specific data.");
  settingsCheck(!audit.hasHardcodedMcpPath, ".mcp.json has no absolute machine path", "mcp.paths");
  const metadataCheck = (condition, label, id, reason = "Repo-pattern metadata is missing or does not describe a supported setup.") => check(condition, label, { id, group: "Workspace", reason, repair: REPAIRS.metadata });
  metadataCheck(audit.hasRepoPatternJson, ".repo-pattern/.repo-pattern.json exists", "metadata.exists");

  const repoPattern = audit.repoPattern || {};
  const setupPipeline = {
    "ecc-native": "ecc",
    gstack: "gstack",
    "ecc-gstack": "both",
    none: "none"
  }[repoPattern.workflow] || "ecc";
  workspaceCheck(["ecc-native", "gstack", "ecc-gstack", "none"].includes(repoPattern.workflow), ".repo-pattern/.repo-pattern.json workflow is ecc-native, gstack, ecc-gstack, or none", "metadata.workflow", REPAIRS.metadata, "Repo-pattern metadata does not declare a supported setup workflow.");
  workspaceCheck(repoPattern.runtime?.localSkills === false || managedSkills, ".repo-pattern/.repo-pattern.json runtime.localSkills=false unless optional skills are managed", "metadata.local-skills", REPAIRS.metadata, "Repo-pattern metadata is missing or does not describe a supported setup.");
  if (managedSkills) workspaceCheck(audit.hasClaudeSkillsDir, ".claude/skills exists for managed optional skills", "workspace.skills-managed");
  for (const skill of OPTIONAL_SKILLS.filter((entry) => entry.bundle)) {
    if (!Array.isArray(repoPattern.optionalSkills) || !repoPattern.optionalSkills.some((entry) => matchesSkillRevision(skill, entry))) continue;
    for (const { destination } of skill.bundle) {
      const installed = await fs.lstat(path.join(target, destination)).catch((error) => {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
        throw error;
      });
      workspaceCheck(installed?.isDirectory() === true, `${destination} exists for ${skill.value}`, `patterns.${destination}`, REPAIRS.metadata);
    }
  }
  workspaceCheck(repoPattern.runtime?.localCommands === false, ".repo-pattern/.repo-pattern.json runtime.localCommands=false", "metadata.local-commands", REPAIRS.metadata, "Repo-pattern metadata is missing or does not describe a supported setup.");
  workspaceCheck(repoPattern.runtime?.localHooks === false, ".repo-pattern/.repo-pattern.json runtime.localHooks=false", "metadata.local-hooks", REPAIRS.metadata, "Repo-pattern metadata is missing or does not describe a supported setup.");
  workspaceCheck(repoPattern.runtime?.localScripts === false, ".repo-pattern/.repo-pattern.json runtime.localScripts=false", "metadata.local-scripts", REPAIRS.metadata, "Repo-pattern metadata is missing or does not describe a supported setup.");
  workspaceCheck(repoPattern.runtime?.localRules === false, ".repo-pattern/.repo-pattern.json runtime.localRules=false", "metadata.local-rules", REPAIRS.metadata, "Repo-pattern metadata is missing or does not describe a supported setup.");

  const settings = await readJson(path.join(target, ".claude", "settings.json"), {});
  if (settings.permissions?.defaultMode === "bypassPermissions" && claudeVersionSupportsUserScope(await detectClaudeCodeVersion())) {
    addNotice("settings.bypass-scope", "warning", "Project permissions.defaultMode=bypassPermissions is ineffective in Claude Code v2.1.257+; user-scope bypass affects every project. No settings were changed.");
  }
  const expectedMcpServers = lock.mcp?.enabledServers || [];
  if (expectedMcpServers.length > 0) {
    const actualMcpServers = settings.enabledMcpjsonServers || [];
    check(
      JSON.stringify(actualMcpServers) === JSON.stringify(expectedMcpServers),
      ".claude/settings.json enabledMcpjsonServers matches selected MCP servers",
      { id: "settings.mcp-servers", group: "Settings & MCP", reason: "Generated settings or selected MCP server values do not match the expected project state.", repair: REPAIRS.settings }
    );
  }
  if (audit.hasRepoPatternJson && (!audit.commentReview.ruleMatches || !audit.commentReview.agentMatches)) {
    addNotice("workspace.comment-review", "warning", "The default comment review rule or agent is missing or differs from the bundled version. Review local files before rerunning setup.");
  }
  await addEccChecks(check, audit, lock, target);
  await addGstackChecks(check, addNotice, target, lock, settings, setupPipeline);
  if (setupPipeline === "both") addNotice("setup-status", "info", `ECC setup status: ${lock.ecc?.status || "unknown"}, gstack setup status: ${lock.gstack?.status || "unknown"}`);
  else if (setupPipeline !== "none") addNotice("setup-status", "info", `${setupPipeline === "gstack" ? "gstack" : "ECC"} setup status: ${lock[setupPipeline]?.status || "unknown"}`);
  else addNotice("setup-status", "info", "setup pipeline: none");
  if ((setupPipeline === "ecc" || setupPipeline === "both") && lock.ecc?.status === "manual-plugin-install-required") {
    addNotice("ecc.plugin-install", "warning", "ECC plugin installation is required; open Claude Code and run:");
    addNotice("ecc.plugin-marketplace", "warning", "/plugin marketplace add https://github.com/affaan-m/ECC");
    addNotice("ecc.plugin-enable", "warning", "/plugin install ecc@ecc");
  }

  return { report: { target, setupPipeline, checks, infoRows, notices, verbose }, lock };
}

// Failed checks are data; operational errors still reject.
export async function inspectDoctorProject(target, { verbose = false } = {}) {
  const { report } = await collectDoctorReport(target, verbose);
  return report;
}

export async function doctorProject(target, { updateLock = false, dryRun = false, silent = false, verbose = false, output = null } = {}) {
  const { report, lock } = await collectDoctorReport(target, verbose);
  if (updateLock) await updateDoctorLock(target, repoLockPath(target), lock, dryRun);
  if (!silent) (output?.doctor || printDoctor)(report);

  const failures = report.checks.filter((row) => !row.ok);
  if (failures.length > 0) {
    throw new Error(`Doctor failed with ${failures.length} failure(s).`);
  }
}
