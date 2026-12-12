import fs from "node:fs/promises";
import path from "node:path";
import { withoutPersistedMcpValues } from "../mcp.mjs";
import { ECC_PLUGIN, applyEccPluginSettings } from "../ecc/ecc.mjs";
import { appendGitignoreLine, copyRecursive, isTracked, readJson, readPrivateJson, writePrivateJson } from "../shared/fs-utils.mjs";
import { reconcilePluginSkillSettings } from "../skills.mjs";
import { installCommitMsgHook } from "./commit-msg-hook.mjs";
import { applyHindsightProjectHooks } from "./hindsight.mjs";

const GENERATED_ATTRIBUTION_HOOK_SOURCE = "generated-attribution-removal";
const AGENT_INPUT_HOOK_SOURCE = "agent-input-sanitization";
const LEGACY_AGENT_INPUT_COMMAND = "jq -c 'if (.tool_input | has(\"effort\") or has(\"isolation\")) then {hookSpecificOutput: {hookEventName: \"PreToolUse\", updatedInput: (.tool_input | del(.effort, .isolation)), additionalContext: \"Agent effort and isolation were removed by the user hook. Do not assume worktree or remote isolation; verify the actual working directory and checkout.\"}} else {} end'";
const MATT_POCOCK_PLUGIN_ID = "mattpocock-skills@mattpocock";
const MATT_POCOCK_MARKETPLACE = { source: { source: "git", url: "https://github.com/mattpocock/skills.git" } };

export function validateAgentHookSettingsShape(settings = {}) {
  if (settings.hooks?.PreToolUse !== undefined && !Array.isArray(settings.hooks.PreToolUse)) {
    throw new Error(".claude/settings.json has an invalid hooks.PreToolUse shape. Repair it to an array, then rerun setup.");
  }
  return settings;
}

function agentInputHook() {
  return {
    _repo_pattern_source: AGENT_INPUT_HOOK_SOURCE,
    matcher: "^Agent$",
    hooks: [{ type: "command", command: "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/sanitize-agent-input.mjs\"", timeout: 5 }]
  };
}

function isLegacyAgentInputHook(entry) {
  return entry && Object.keys(entry).length === 2 && entry.matcher === "^Agent$" && Array.isArray(entry.hooks) && entry.hooks.length === 1
    && Object.keys(entry.hooks[0]).length === 3 && entry.hooks[0].type === "command" && entry.hooks[0].command === LEGACY_AGENT_INPUT_COMMAND && entry.hooks[0].timeout === 5;
}

function applyAgentInputHook(settings) {
  const hooks = { ...(settings.hooks || {}) };
  const entries = Array.isArray(hooks.PreToolUse) ? hooks.PreToolUse : [];
  hooks.PreToolUse = [...entries.filter((entry) => entry?._repo_pattern_source !== AGENT_INPUT_HOOK_SOURCE && !isLegacyAgentInputHook(entry)), agentInputHook()];
  return { ...settings, hooks };
}

function generatedAttributionHook(attributionConfig = { mode: "off" }) {
  return {
    _repo_pattern_source: GENERATED_ATTRIBUTION_HOOK_SOURCE,
    _repo_pattern_attribution_mode: attributionConfig.mode,
    matcher: "^Bash$",
    hooks: [{ type: "command", command: "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/remove-generated-attribution.mjs\"", timeout: 5 }]
  };
}

export function applyGeneratedAttributionHook(settings = {}, attributionConfig = { mode: "off" }) {
  const hooks = { ...(settings.hooks || {}) };
  if (Array.isArray(hooks.PreToolUse)) {
    hooks.PreToolUse = hooks.PreToolUse.filter((entry) => entry?._repo_pattern_source !== GENERATED_ATTRIBUTION_HOOK_SOURCE);
  } else {
    hooks.PreToolUse = [];
  }
  hooks.PreToolUse.push(generatedAttributionHook(attributionConfig));
  return { ...settings, hooks };
}

export async function copyGeneratedAttributionHook(sourceRoot, target, { dryRun, silent = false }) {
  await copyRecursive(
    path.join(sourceRoot, ".claude.example", "hooks", "remove-generated-attribution.mjs"),
    path.join(target, ".claude", "hooks", "remove-generated-attribution.mjs"),
    { dryRun, silent }
  );
}

export async function copyAgentInputHook(sourceRoot, target, { dryRun, silent = false, testHook }) {
  await copyRecursive(
    path.join(sourceRoot, ".claude.example", "hooks", "sanitize-agent-input.mjs"),
    path.join(target, ".claude", "hooks", "sanitize-agent-input.mjs"),
    { dryRun, silent }
  );
  if (testHook) await testHook();
}

export function applyAttributionSetting(settings, attributionConfig = { mode: "off" }) {
  return {
    ...settings,
    attribution: {
      commit: attributionConfig.mode === "custom" ? attributionConfig.commit : "",
      pr: ""
    }
  };
}

export function applyPermissionSettings(settings, permissionConfig = { bypass: "deny" }) {
  const permissions = { ...(settings.permissions || {}) };
  if (permissionConfig.bypass === "preserve") return { ...settings, permissions };
  if (permissionConfig.bypass === "user") {
    delete permissions.defaultMode;
    delete permissions.disableBypassPermissionsMode;
    return { ...settings, permissions };
  }
  if (permissionConfig.bypass === "allow") {
    permissions.defaultMode = "bypassPermissions";
    delete permissions.disableBypassPermissionsMode;
  } else {
    permissions.defaultMode = "default";
    permissions.disableBypassPermissionsMode = "disable";
  }
  return { ...settings, permissions };
}

export async function writeClaudeSettings({ sourceRoot, target, attributionConfig, permissionConfig, hindsightEnabled = false, dryRun, silent = false, testHook }) {
  const template = await readJson(path.join(sourceRoot, ".claude.example", "settings.example.json"), {});
  let current;
  try {
    current = await readPrivateJson(path.join(target, ".claude", "settings.json"), {}, { label: ".claude/settings.json", parentLabel: ".claude" });
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error(".claude/settings.json is malformed. Fix it before running setup.");
  }
  const merged = validateAgentHookSettingsShape({ ...template, ...current, hooks: current.hooks || template.hooks });
  const settings = applyGeneratedAttributionHook(applyAgentInputHook(applyPermissionSettings(applyAttributionSetting(merged, attributionConfig), permissionConfig)), attributionConfig);
  if (testHook) await testHook();
  await writePrivateJson(path.join(target, ".claude", "settings.json"), applyHindsightProjectHooks(settings, hindsightEnabled), {
    dryRun,
    label: ".claude/settings.json",
    parentLabel: ".claude",
    silent
  });
}

export async function updateClaudeAttribution({ sourceRoot, target, attributionConfig, dryRun }) {
  if (isTracked(target, ".claude/settings.json")) throw new Error(".claude/settings.json is tracked. Untrack it before writing Claude Code settings.");
  const file = path.join(target, ".claude", "settings.json");
  const current = await readPrivateJson(file, null, { label: ".claude/settings.json", parentLabel: ".claude" });
  const template = await readJson(path.join(sourceRoot, ".claude.example", "settings.example.json"), {});
  validateAgentHookSettingsShape(current || template);
  await writePrivateJson(file, applyGeneratedAttributionHook(applyAttributionSetting(current || template, attributionConfig), attributionConfig), {
    dryRun,
    label: ".claude/settings.json",
    parentLabel: ".claude"
  });
  await copyGeneratedAttributionHook(sourceRoot, target, { dryRun });
  await appendGitignoreLine(target, ".claude/", { dryRun });
  return installCommitMsgHook({ target, sourceRoot, dryRun });
}

export async function updateClaudePermissions({ sourceRoot, target, permissionConfig, dryRun }) {
  if (isTracked(target, ".claude/settings.json")) throw new Error(".claude/settings.json is tracked. Untrack it before writing Claude Code settings.");
  const file = path.join(target, ".claude", "settings.json");
  const current = await readPrivateJson(file, null, { label: ".claude/settings.json", parentLabel: ".claude" });
  const template = await readJson(path.join(sourceRoot, ".claude.example", "settings.example.json"), {});
  await writePrivateJson(file, applyPermissionSettings(current || template, permissionConfig), {
    dryRun,
    label: ".claude/settings.json",
    parentLabel: ".claude"
  });
  await appendGitignoreLine(target, ".claude/", { dryRun });
}

export function applyLocalSettings(settings, localSettingsEnv) {
  const env = Object.fromEntries(Object.entries(withoutPersistedMcpValues({
    ...(settings.env || {}),
    ...localSettingsEnv
  })).filter(([name]) => name !== "workflowSizeGuideline"));
  return { ...settings, env };
}

export function reconcileLocalPluginSettings(settings = {}, { setupPipeline, optionalSkills = [], mattPocockSkills = false }) {
  const { attribution, ...withoutAttribution } = settings;
  const withoutManagedSkills = reconcilePluginSkillSettings(withoutAttribution, optionalSkills);
  const enabledPlugins = { ...(withoutManagedSkills.enabledPlugins || {}) };
  const extraKnownMarketplaces = { ...(withoutManagedSkills.extraKnownMarketplaces || {}) };
  delete enabledPlugins[ECC_PLUGIN.id];
  delete extraKnownMarketplaces[ECC_PLUGIN.marketplaceName];
  delete enabledPlugins[MATT_POCOCK_PLUGIN_ID];
  delete extraKnownMarketplaces.mattpocock;
  const withoutManagedPlugins = { ...withoutManagedSkills, enabledPlugins, extraKnownMarketplaces };
  const withPipeline = setupPipeline === "ecc" || setupPipeline === "both"
    ? applyEccPluginSettings(withoutManagedPlugins)
    : withoutManagedPlugins;
  return mattPocockSkills
    ? {
      ...withPipeline,
      enabledPlugins: { ...(withPipeline.enabledPlugins || {}), [MATT_POCOCK_PLUGIN_ID]: true },
      extraKnownMarketplaces: { ...(withPipeline.extraKnownMarketplaces || {}), mattpocock: MATT_POCOCK_MARKETPLACE }
    }
    : withPipeline;
}

export async function rejectClaudeSymlink(target, { dryRun = false } = {}) {
  if (dryRun) return;
  try {
    if ((await fs.lstat(target)).isSymbolicLink()) throw new Error("target must not be a symlink.");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const managedPaths = [
    [".claude", ".claude"],
    [".claude/settings.json", ".claude/settings.json"],
    [".claude/settings.local.json", ".claude/settings.local.json"],
    [".repo-pattern", ".repo-pattern"],
    [".repo-pattern/.repo-pattern.json", ".repo-pattern/.repo-pattern.json"],
    [".repo-pattern/.repo-pattern.lock.json", ".repo-pattern/.repo-pattern.lock.json"]
  ];
  for (const [relativePath, label] of managedPaths) {
    try {
      if ((await fs.lstat(path.join(target, relativePath))).isSymbolicLink()) throw new Error(`${label} must not be a symlink.`);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}

export async function writeLocalSettings({ sourceRoot, target, localSettingsEnv = {}, effortLevel = "medium", setupPipeline, optionalSkills, mattPocockSkills = false, dryRun, silent = false, sharedIgnore = true }) {
  if (isTracked(target, ".claude/settings.local.json")) throw new Error(".claude/settings.local.json is tracked. Untrack it before writing local provider settings.");
  const claudeDir = path.join(target, ".claude");
  await rejectClaudeSymlink(target, { dryRun });
  const template = await readJson(path.join(sourceRoot, ".claude.example", "settings.local.example.json"), {});
  const file = path.join(claudeDir, "settings.local.json");
  await writePrivateJson(file, (current) => ({
    ...reconcileLocalPluginSettings(applyLocalSettings({
      ...template,
      ...current,
      env: { ...(template.env || {}), ...(current.env || {}) }
    }, localSettingsEnv), { setupPipeline, optionalSkills, mattPocockSkills }),
    effortLevel
  }), {
    dryRun,
    label: ".claude/settings.local.json",
    silent
  });
  if (sharedIgnore) await appendGitignoreLine(target, ".claude/", { dryRun, silent });
}
