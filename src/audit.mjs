import fs from "node:fs/promises";
import path from "node:path";
import { exists, isTracked, readJson, readRepoConfig, readRepoLock } from "./shared/fs-utils.mjs";
import { verifyAgentInventory } from "./ecc/ecc-agent-manifest.mjs";
import { validateProjectGstack } from "./gstack/gstack.mjs";
import { expectedOptionalSkillDirs, OPTIONAL_SKILLS } from "./skills.mjs";
import { matchesSkillRevision } from "./project-pattern-bundles.mjs";
import { GITNEXUS_HOOK_FILES } from "./setup/gitnexus-assets.mjs";
import { COMMENT_REVIEW_RULE, inspectCommentReview } from "./setup/comment-review.mjs";

const HARDCODED_PATH_RE = /"\/home\/|"\/Users\/|"[A-Za-z]:\\\\/;
const GENERATED_ATTRIBUTION_HOOK_SOURCE = "generated-attribution-removal";

function hasManagedGeneratedAttributionHook(settings) {
  return Object.values(settings.hooks || {}).flat().some((entry) => entry?._repo_pattern_source === GENERATED_ATTRIBUTION_HOOK_SOURCE);
}

function hasOnlyGeneratedAttributionHooks(settings) {
  return Object.values(settings.hooks || {}).flat().every((entry) => entry?._repo_pattern_source === GENERATED_ATTRIBUTION_HOOK_SOURCE);
}

async function hasOnlyGeneratedAttributionHookFile(target, gitnexus) {
  const hooksDir = path.join(target, ".claude", "hooks");
  if (!exists(hooksDir)) return true;
  try {
    const entries = await fs.readdir(hooksDir, { withFileTypes: true });
    const config = await readRepoConfig(target, {});
    const hasHerdr = expectedOptionalSkillDirs(config.optionalSkills || []).includes("herdr");
    const allowed = ["remove-generated-attribution.mjs", "sanitize-agent-input.mjs", ...(hasHerdr ? ["herdr-agent-state.sh"] : [])];
    for (const entry of entries) {
      if (entry.isFile() && allowed.includes(entry.name)) continue;
      if (!gitnexus?.hookRelease || entry.name !== "gitnexus" || !entry.isDirectory()) return false;
      const files = await fs.readdir(path.join(hooksDir, entry.name), { withFileTypes: true });
      if (files.length !== GITNEXUS_HOOK_FILES.length || !files.every((file) =>
        file.isFile() && GITNEXUS_HOOK_FILES.includes(file.name))) return false;
    }
    return entries.length > 0;
  } catch {
    return false;
  }
}

async function fileContains(file, regex) {
  if (!exists(file)) return false;
  const text = await fs.readFile(file, "utf8");
  return regex.test(text);
}

async function isOnlyEccRulesDir(target) {
  const rulesDir = path.join(target, ".claude", "rules");
  if (!exists(rulesDir)) return false;
  try {
    const entries = await fs.readdir(rulesDir, { withFileTypes: true });
    return entries.length === 1 && entries[0].name === "ecc" && entries[0].isDirectory();
  } catch {
    return false;
  }
}

function hasNonEmptyObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length > 0;
}

async function listDirNames(dir) {
  if (!exists(dir)) return [];
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch {
    return [];
  }
}

export function buildAuditFindings(audit) {
  const needsSetup = audit.state !== "EMPTY";
  return [
    [needsSetup && !audit.hasClaudeDir, "workspace.claude-missing", ".claude missing"],
    [needsSetup && !audit.hasMcpJson, "mcp.config-missing", ".mcp.json missing"],
    [needsSetup && !audit.hasRepoPatternJson, "workspace.metadata-missing", ".repo-pattern/.repo-pattern.json missing"],
    [audit.hasHardcodedMcpPath, "mcp.hardcoded-path", "hardcoded machine path in .mcp.json"],
    [audit.hasSettingsLocalTracked, "settings.local-tracked", ".claude/settings.local.json tracked"],
    [audit.hasSettingsHooks && audit.repoPattern?.workflow !== "gstack" && audit.repoPattern?.workflow !== "ecc-gstack", "settings.unexpected-hooks", ".claude/settings.json hooks not empty"],
    [audit.gstack && !audit.gstack.checkoutValid, "gstack.checkout-invalid", "project-local gstack checkout is missing or invalid"],
    [audit.gstack && !audit.gstack.stateValid, "gstack.state-missing", "project-local gstack state is missing"],
    [audit.gstack && !audit.gstack.wrappersValid, "gstack.wrappers-drifted", "project-local gstack wrappers have drifted"],
    [audit.gstack && !audit.gstack.assetsValid, "gstack.assets-drifted", "project-local gstack workflow assets have drifted"],
    [audit.gstack && !audit.gstack.sidecarsValid, "gstack.sidecars-drifted", "project-local gstack review sidecars have drifted"],
    [audit.lock?.gstack?.status === "failed", "gstack.bootstrap-failed", "project-local gstack bootstrap failed"],
    [audit.repoPattern?.runtime?.localSkills === true && !audit.hasOnlyManagedSkills, "skills.managed-mismatch", ".claude/skills does not match managed optional skills"],
    [audit.hasClaudeSkillsDir && !audit.hasOnlyManagedSkills, "skills.unmanaged", ".claude/skills contains unmanaged entries"],
    [audit.hasClaudeCommandsDir, "workspace.commands-present", ".claude/commands present"],
    [audit.hasClaudeHooksDir, "workspace.hooks-present", ".claude/hooks present"],
    [audit.hasClaudeScriptsDir, "workspace.scripts-present", ".claude/scripts present"],
    [audit.hasClaudeRulesDir && !(audit.hasOnlyManagedRules ?? audit.hasOnlyEccRulesDir), "rules.non-ecc", "unmanaged .claude/rules present"],
    [audit.hasClaudeEccRulesDir && !audit.hasManagedEccRules, "ecc.rules-unmanaged", ".claude/rules/ecc is not repo-pattern-managed"],
    [audit.hasManagedEccAgents && !audit.hasClaudeAgentsDir, "ecc.agents-missing", ".claude/agents is missing for repo-pattern-managed ECC agents"],
    [audit.hasClaudeAgentsDir && !audit.hasManagedEccAgents && !audit.hasOnlyGitNexusAgents && !audit.hasOnlyDefaultReviewAgents, "ecc.agents-unmanaged", ".claude/agents is not repo-pattern-managed"]
  ].filter(([bad]) => bad).map(([, id, message]) => ({ id, severity: "warning", message }));
}

export async function auditProject(target, { output = null, silent = false } = {}) {
  let settings;
  try {
    settings = await readJson(path.join(target, ".claude", "settings.json"), {});
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    settings = {};
  }
  const repoPattern = await readRepoConfig(target, null);
  const lock = await readRepoLock(target, {});

  const workflow = repoPattern?.workflow;
  const usesGstack = workflow === "gstack" || workflow === "ecc-gstack";
  const gstack = usesGstack ? await validateProjectGstack(target) : null;
  const skillsRoot = path.join(target, ".claude", "skills");
  const actualSkillDirs = await listDirNames(skillsRoot);
  const expectedSkillDirs = [
    ...expectedOptionalSkillDirs(repoPattern?.optionalSkills || []),
    ...(Array.isArray(lock.gitnexus?.skills) ? lock.gitnexus.skills.filter((name) => typeof name === "string") : []),
    ...(gstack?.wrappers || []).map((wrapper) => path.relative(skillsRoot, path.join(target, wrapper)).split(path.sep)[0]),
    ...(usesGstack ? ["gstack"] : [])
  ].sort();
  const hasOnlyManagedSkills = JSON.stringify(actualSkillDirs) === JSON.stringify([...new Set(expectedSkillDirs)].sort());
  const eccRulesDir = path.join(target, ".claude", "rules", "ecc");
  const hasClaudeEccRulesDir = exists(eccRulesDir);
  const eccRulePackDirs = await listDirNames(eccRulesDir);
  const rulesRoot = path.dirname(eccRulesDir);
  const patternRules = OPTIONAL_SKILLS.flatMap((skill) => {
    if (!skill.bundle || !lock.optionalSkills?.appliedSkills?.some((entry) => matchesSkillRevision(skill, entry) && entry.fingerprints)) return [];
    return skill.bundle.filter(({ destination }) => destination.startsWith(".claude/rules/")).map(({ destination }) => path.basename(destination));
  });
  const ruleEntries = await fs.readdir(rulesRoot, { withFileTypes: true }).catch((error) => {
    if (error.code === "ENOENT") return [];
    if (error.code === "ENOTDIR") return null;
    throw error;
  });
  const commentReview = await inspectCommentReview(target);
  const hasOnlyManagedRules = ruleEntries?.every((entry) =>
    (entry.isDirectory() && (entry.name === "ecc" || patternRules.includes(entry.name))) ||
    (entry.name === path.basename(COMMENT_REVIEW_RULE) && commentReview.ruleMatches)
  ) ?? false;
  const agentsDir = path.join(target, ".claude", "agents");
  const hasClaudeAgentsDir = exists(agentsDir);
  const agentEntries = await listDirNames(agentsDir);
  const hasMcpJson = exists(path.join(target, ".mcp.json"));
  const hasHardcodedMcpPath = hasMcpJson
    ? await fileContains(path.join(target, ".mcp.json"), HARDCODED_PATH_RE)
    : false;

  const result = {
    target,
    hasClaudeDir: exists(path.join(target, ".claude")),
    hasMcpJson,
    hasHardcodedMcpPath,
    hasSettingsLocalTracked: isTracked(target, ".claude/settings.local.json"),
    hasSettingsHooks: hasNonEmptyObject(settings.hooks),
    hasManagedGeneratedAttributionHook: hasManagedGeneratedAttributionHook(settings),
    hasOnlyGeneratedAttributionHooks: hasOnlyGeneratedAttributionHooks(settings),
    hasClaudeSkillsDir: exists(path.join(target, ".claude", "skills")),
    actualSkillDirs,
    expectedSkillDirs,
    hasOnlyManagedSkills,
    hasClaudeCommandsDir: exists(path.join(target, ".claude", "commands")),
    hasClaudeHooksDir: exists(path.join(target, ".claude", "hooks")),
    hasOnlyGeneratedAttributionHookFile: await hasOnlyGeneratedAttributionHookFile(target, lock.gitnexus),
    hasClaudeScriptsDir: exists(path.join(target, ".claude", "scripts")),
    hasClaudeRulesDir: exists(path.join(target, ".claude", "rules")),
    hasClaudeAgentsDir,
    hasOnlyGitNexusAgents: hasClaudeAgentsDir && await verifyAgentInventory(agentsDir, lock.gitnexus?.agents, commentReview.agentMatches ? commentReview.agentManifest : []),
    hasOnlyDefaultReviewAgents: commentReview.agentMatches && await verifyAgentInventory(agentsDir, commentReview.agentManifest),
    commentReview,
    agentEntries,
    hasManagedEccAgents: lock.ecc?.agentsSyncedBy === "repo-pattern-auto-cache" || (lock.ecc?.appliedAgents || []).length > 0,
    hasOnlyEccRulesDir: await isOnlyEccRulesDir(target),
    hasOnlyManagedRules,
    hasAllExpectedSkills: expectedSkillDirs.every((name) => actualSkillDirs.includes(name)),
    hasManagedEccRules: lock.ecc?.rulesSyncedBy === "repo-pattern-auto-cache" || (lock.ecc?.appliedRules || []).length > 0,
    hasClaudeEccRulesDir,
    eccRulePackDirs,
    hasRepoPatternJson: !!repoPattern,
    repoPattern,
    lock,
    gstack
  };

  const allowSourceSkills = repoPattern?.mode === "template";
  const usesEcc = workflow === "ecc-native" || workflow === "ecc-gstack";
  const legacy = (
    (result.hasSettingsHooks && !usesGstack && !result.hasOnlyGeneratedAttributionHooks && !result.hasRepoPatternJson) ||
    (result.hasClaudeSkillsDir && !repoPattern && !allowSourceSkills) ||
    result.hasClaudeCommandsDir ||
    (result.hasClaudeHooksDir && !result.hasOnlyGeneratedAttributionHookFile) ||
    result.hasClaudeScriptsDir ||
    (result.hasClaudeRulesDir && (repoPattern
      ? (result.hasClaudeEccRulesDir && !result.hasManagedEccRules)
      : !result.hasOnlyEccRulesDir))
  );

  const setupComplete = !usesGstack || (
    lock.gstack?.status === "installed" &&
    lock.gstack.installMode === "project-local" &&
    lock.gstack.path === ".claude/skills/gstack" &&
    lock.gstack.statePath === ".repo-pattern/gstack" &&
    gstack.checkoutValid &&
    gstack.stateValid &&
    gstack.wrappersValid &&
    gstack.assetsValid &&
    gstack.sidecarsValid
  );
  if (!result.hasClaudeDir && !result.hasMcpJson && !result.hasRepoPatternJson) {
    result.state = "EMPTY";
  } else if (
    result.hasRepoPatternJson &&
    ["ecc-native", "gstack", "ecc-gstack", "none"].includes(result.repoPattern?.workflow) &&
    setupComplete &&
    !legacy
  ) {
    result.state = {
      "ecc-native": "ECC_NATIVE_MINIMAL",
      gstack: "GSTACK_MINIMAL",
      "ecc-gstack": "ECC_GSTACK_MINIMAL",
      none: "NO_PIPELINE_MINIMAL"
    }[result.repoPattern.workflow];
  } else if (legacy) {
    result.state = "LEGACY_VENDOR";
  } else {
    result.state = "PARTIAL";
  }

  const report = { ...result, findings: buildAuditFindings(result) };
  if (!silent) output?.audit?.(report);
  return report;
}
