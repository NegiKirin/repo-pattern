import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { appendGitignoreLine, assertCopyDestinationIsNotSymlink, backupPaths, copyRecursiveWithProgress, ensureDir, ensureRepoPatternGitignore, exists, isTracked, readRepoConfig, readRepoLock, removePath, repoConfigPath, repoLockPath, scanCopyTree, writeJson, writePrivateJson } from "./shared/fs-utils.mjs";
import { runGitWithProgress } from "./shared/git-progress.mjs";
import { isLegacyNextSkill, matchesSkillRevision, planPatternBundles, publishPatternBundle } from "./project-pattern-bundles.mjs";


export const OPTIONAL_SKILL_GROUPS = [
  ["Design and frontend", ["taste", "ui-ux-pro-max", "impeccable", "huashu-design"]],
  ["Project patterns", ["nextjs-pattern", "fastapi-pattern", "rust-web-service-pattern"]],
  ["Documentation", ["document-specialist"]],
  ["Terminal workflow", ["herdr"]]
];

export function groupedOptionalSkillOptions(skills) {
  const byValue = new Map(skills.map((skill) => [skill.value, skill]));
  return OPTIONAL_SKILL_GROUPS.flatMap(([label, values]) => [
    { group: true, label },
    ...values.map((value) => byValue.get(value))
  ]);
}

export const OPTIONAL_SKILLS = [
  {
    value: "taste",
    label: "taste",
    description: "UI taste/design skills (MIT)",
    source: "https://github.com/Leonxlnx/taste-skill.git",
    revision: "b17742737e796305d829b3ad39eda3add0d79060",
    license: "MIT",
    plugin: { marketplace: "taste-skill", name: "taste-skill" },
    installedDirs: ["brandkit", "brutalist-skill", "gpt-tasteskill", "imagegen-frontend-mobile", "imagegen-frontend-web", "image-to-code-skill", "minimalist-skill", "output-skill", "redesign-skill", "soft-skill", "stitch-skill", "taste-skill", "taste-skill-v1"],
    sourceDir: "skills"
  },
  {
    value: "document-specialist",
    label: "document-specialist",
    description: "documentation specialist skill (license not declared; user opt-in only)",
    source: "https://github.com/SpillwaveSolutions/document-specialist-skill.git",
    branch: "main",
    license: "NOASSERTION",
    installedDirs: ["document-specialist-skill"],
    destName: "document-specialist-skill"
  },
  {
    value: "ui-ux-pro-max",
    label: "ui-ux-pro-max",
    description: "UI/UX design intelligence skill (MIT; requires Python 3.x)",
    source: "https://github.com/nextlevelbuilder/ui-ux-pro-max-skill.git",
    revision: "4baa399d00da806f83ed93652172f66943205153",
    license: "MIT",
    plugin: { marketplace: "ui-ux-pro-max-skill", name: "ui-ux-pro-max" },
    installedDirs: ["ui-ux-pro-max"],
    sourceSubdir: ".claude/skills/ui-ux-pro-max",
    destName: "ui-ux-pro-max"
  },
  {
    value: "impeccable",
    label: "impeccable",
    description: "visual design QA plugin (Apache-2.0)",
    source: "https://github.com/pbakaus/impeccable.git",
    revision: "88f52ac4e6a5ce99d39a0f5d89e7ac3a168910f5",
    license: "Apache-2.0",
    plugin: { marketplace: "impeccable", name: "impeccable" },
    installedDirs: ["impeccable"],
    sourceSubdir: ".claude/skills/impeccable",
    destName: "impeccable",
    partialClone: true
  },
  {
    value: "huashu-design",
    label: "huashu-design",
    description: "multimedia design skill (MIT; may require Node, Playwright, Python, ffmpeg)",
    source: "https://github.com/alchaincyf/huashu-design.git",
    branch: "master",
    license: "MIT",
    installedDirs: ["huashu-design"],
    includePaths: ["SKILL.md", "assets", "references", "scripts", "demos", "package.json", "package-lock.json", "README.md", "README.en.md", "LICENSE"],
    destName: "huashu-design",
    partialClone: true
  },
  {
    value: "nextjs-pattern",
    label: "nextjs-pattern",
    description: "Next.js and shadcn skills and project rules (MIT)",
    source: "https://github.com/NegiKirin/nextjs-pattern.git",
    branch: "main",
    license: "MIT",
    installedDirs: ["nextjs-pattern", "shadcn"],
    bundle: [
      {
        source: "skills/nextjs-pattern",
        requiredDirs: ["references", "scripts", "template"],
        destination: ".claude/skills/nextjs-pattern"
      },
      { source: "skills/shadcn", destination: ".claude/skills/shadcn" },
      { source: "skills/nextjs-pattern/rules/nextjs-pattern", destination: ".claude/rules/nextjs-pattern" },
      { source: "skills/shadcn/rules/shadcn", destination: ".claude/rules/shadcn" }
    ]
  },
  {
    value: "rust-web-service-pattern",
    label: "rust-web-service-pattern",
    description: "Rust web service skill and project rules (MIT)",
    source: "https://github.com/NegiKirin/rust-web-service-pattern.git",
    branch: "main",
    license: "MIT",
    installedDirs: ["rust-web-service-pattern"],
    bundle: [
      {
        include: ["SKILL.md"],
        requiredDirs: ["references", "scripts", "template"],
        destination: ".claude/skills/rust-web-service-pattern"
      },
      { source: "rules/rust-web-service", destination: ".claude/rules/rust-web-service" }
    ]
  },
  {
    value: "fastapi-pattern",
    label: "fastapi-pattern",
    description: "FastAPI skill and project rules (MIT)",
    source: "https://github.com/NegiKirin/fastapi-pattern.git",
    branch: "main",
    license: "MIT",
    installedDirs: ["fastapi-pattern"],
    bundle: [
      {
        include: ["SKILL.md"],
        requiredDirs: ["references", "scripts", "template", "rules/fastapi-pattern"],
        destination: ".claude/skills/fastapi-pattern"
      },
      { source: "rules/fastapi-pattern", destination: ".claude/rules/fastapi-pattern" }
    ]
  },
  {
    value: "herdr",
    label: "herdr",
    description: "Herdr terminal multiplexer control skill (AGPL-3.0-or-later; user opt-in only)",
    source: "https://github.com/ogulcancelik/herdr.git",
    branch: "master",
    license: "AGPL-3.0-or-later",
    installedDirs: ["herdr"],
    sourceSubdir: "skills/herdr",
    destName: "herdr",
    partialClone: true
  }
];

function knownSkill(value) {
  return OPTIONAL_SKILLS.find((skill) => skill.value === value);
}

export function normalizeOptionalSkills(skills = []) {
  return [...new Set((skills || []).filter(Boolean))];
}

export function invalidOptionalSkills(skills = []) {
  return normalizeOptionalSkills(skills).filter((skill) => !knownSkill(skill));
}

export function expectedOptionalSkillDirs(optionalSkills = []) {
  return [...new Set(optionalSkills.flatMap((entry) => {
    const skill = knownSkill(entry?.name);
    if (isLegacyNextSkill(entry, skill)) return ["nextjs-pattern"];
    if (!skill || skill.plugin || !matchesSkillRevision(skill, entry)) return [];
    return skill.installedDirs;
  }))].sort();
}

function pluginId(skill) {
  return `${skill.plugin.name}@${skill.plugin.marketplace}`;
}

export function selectedPluginSkills(skills = []) {
  return normalizeOptionalSkills(skills).map(knownSkill).filter((skill) => skill?.plugin);
}

export function reconcilePluginSkillSettings(settings = {}, skills = []) {
  const enabledPlugins = { ...(settings.enabledPlugins || {}) };
  const extraKnownMarketplaces = { ...(settings.extraKnownMarketplaces || {}) };
  for (const skill of OPTIONAL_SKILLS.filter((entry) => entry.plugin)) {
    delete enabledPlugins[pluginId(skill)];
    delete extraKnownMarketplaces[skill.plugin.marketplace];
  }
  return applyPluginSkillSettings({ ...settings, enabledPlugins, extraKnownMarketplaces }, selectedPluginSkills(skills));
}

export function applyPluginSkillSettings(settings = {}, skills = []) {
  const next = {
    ...settings,
    enabledPlugins: { ...(settings.enabledPlugins || {}) },
    extraKnownMarketplaces: { ...(settings.extraKnownMarketplaces || {}) }
  };
  for (const skill of skills) {
    next.enabledPlugins[pluginId(skill)] = true;
    next.extraKnownMarketplaces[skill.plugin.marketplace] = {
      source: {
        source: "git",
        url: skill.source
      }
    };
  }
  return next;
}

async function writePluginSkillSettings({ target, skills, dryRun, silent = false }) {
  if (skills.length === 0) return;
  if (isTracked(target, ".claude/settings.local.json")) throw new Error(".claude/settings.local.json is tracked. Untrack it before writing local plugin settings.");
  const file = path.join(target, ".claude", "settings.local.json");
  await writePrivateJson(file, (settings) => applyPluginSkillSettings(settings, skills), {
    dryRun,
    label: ".claude/settings.local.json",
    parentLabel: ".claude",
    silent
  });
  await appendGitignoreLine(target, ".claude/", { dryRun, silent });
}

function gitOutput(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function verifyRevision(cacheDir, skill, revision) {
  const actual = gitOutput(["rev-parse", "HEAD"], cacheDir);
  if (actual !== revision) throw new Error(`${skill.value} cache revision mismatch: expected ${revision}, got ${actual}`);
}

async function rejectSymlinks(root) {
  const stat = await fs.lstat(root);
  if (stat.isSymbolicLink()) throw new Error(`Optional skill source contains symlink: ${root}`);
  if (!stat.isDirectory()) return;

  const entries = await fs.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    await rejectSymlinks(path.join(root, entry.name));
  }
}

async function syncSkillCache(target, skill, { dryRun = false, progress = null, silent = false, output = null } = {}) {
  const cacheRoot = path.join(target, ".repo-pattern", "cache", "skills");
  const cacheDir = path.join(cacheRoot, skill.value);
  const cloneArgs = ["clone", "--progress", ...(skill.branch ? ["--single-branch", "--branch", skill.branch] : []), ...(skill.partialClone ? ["--filter=blob:none"] : []), skill.source, cacheDir];
  const gitDir = path.join(cacheDir, ".git");
  await assertCopyDestinationIsNotSymlink(gitDir);
  const cached = await fs.lstat(gitDir).then((stat) => {
    if (!stat.isDirectory()) throw new Error(`Optional skill cache is not a standard Git checkout: ${cacheDir}`);
    return true;
  }).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return false;
  });
  const fetchArgs = ["fetch", "--progress", ...(skill.branch ? [skill.source, `refs/heads/${skill.branch}`] : ["origin", skill.revision])];
  const operation = progress?.beginOperation?.({ id: `skill-git-${skill.value}`, label: `Syncing ${skill.value}`, totalUnits: 100, weight: 2 });

  if (dryRun) {
    if (!silent) output?.log?.(`[dry-run] git ${cached ? `-C ${cacheDir} ${fetchArgs.join(" ")}` : cloneArgs.join(" ")}`);
    operation?.complete({ detail: "preview" });
    return { cacheDir };
  }

  await ensureDir(cacheRoot);
  try {
    await runGitWithProgress(cached ? fetchArgs : cloneArgs, {
      cwd: cached ? cacheDir : target,
      onProgress: ({ percent, detail }) => operation?.update({ completedUnits: percent, totalUnits: 100, detail })
    });
    const revision = skill.branch
      ? gitOutput(["rev-parse", "--verify", cached ? "FETCH_HEAD^{commit}" : `refs/remotes/origin/${skill.branch}^{commit}`], cacheDir)
      : skill.revision;
    await runGitWithProgress(["checkout", "--quiet", "--detach", revision], { cwd: cacheDir });
    verifyRevision(cacheDir, skill, revision);
    operation?.complete({ detail: "completed" });
    return { cacheDir, revision };
  } catch (error) {
    operation?.fail({ detail: "failed" });
    throw error;
  }
}

async function copySkill(skill, cacheDir, destRoot, { dryRun = false, progress = null, silent = false, output = null } = {}) {
  const resources = [];
  let installedDirs = [];
  let operation = dryRun
    ? progress?.beginOperation?.({ id: `skill-copy-${skill.value}`, label: `Copying ${skill.value}`, totalUnits: 1, unitLabel: "items", weight: 2 })
    : null;

  if (skill.includePaths) {
    const destination = path.join(destRoot, skill.destName);
    for (const relPath of skill.includePaths) {
      const source = path.join(cacheDir, relPath);
      if (!dryRun && !exists(source)) throw new Error(`${skill.value} source path not found: ${relPath}`);
      if (!dryRun) await rejectSymlinks(source);
      resources.push({ source, destination: path.join(destination, relPath) });
    }
    installedDirs = [skill.destName];
  } else if (skill.sourceSubdir) {
    const source = path.join(cacheDir, skill.sourceSubdir);
    if (!dryRun && !exists(source)) throw new Error(`${skill.value} source dir not found: ${skill.sourceSubdir}`);
    if (!dryRun) await rejectSymlinks(source);
    resources.push({ source, destination: path.join(destRoot, skill.destName) });
    installedDirs = [skill.destName];
  } else if (skill.sourceDir) {
    const sourceDir = path.join(cacheDir, skill.sourceDir);
    if (!dryRun && !exists(sourceDir)) throw new Error(`${skill.value} source dir not found: ${skill.sourceDir}`);
    if (dryRun) {
      output?.log?.(`[dry-run] copy ${sourceDir} -> ${destRoot}`);
      operation?.complete({ detail: "preview" });
      return [skill.sourceDir];
    }
    await rejectSymlinks(sourceDir);
    const entries = await fs.readdir(sourceDir, { withFileTypes: true });
    for (const entry of entries.filter((item) => item.isDirectory())) {
      resources.push({ source: path.join(sourceDir, entry.name), destination: path.join(destRoot, entry.name) });
      installedDirs.push(entry.name);
    }
  } else {
    if (!dryRun) await rejectSymlinks(cacheDir);
    const destination = path.join(destRoot, skill.destName);
    if (dryRun) {
      if (!silent) {
        output?.log?.(`[dry-run] copy ${cacheDir} -> ${destination}`);
        output?.log?.(`[dry-run] rm -rf ${path.join(destination, ".git")}`);
      }
      operation?.complete({ detail: "preview" });
      return [skill.destName];
    }
    resources.push({ source: cacheDir, destination });
    installedDirs = [skill.destName];
  }

  const trees = dryRun ? [] : await Promise.all(resources.map(async (resource) => ({ ...resource, tree: await scanCopyTree(resource.source) })));
  const totalFiles = trees.reduce((total, resource) => total + resource.tree.files, 0);
  const totalBytes = trees.reduce((total, resource) => total + resource.tree.bytes, 0);
  operation = progress?.beginOperation?.({ id: `skill-copy-${skill.value}`, label: `Copying ${skill.value}`, totalUnits: totalFiles || resources.length, unitLabel: "files", weight: 2 });
  let completedFiles = 0;
  let completedBytes = 0;

  try {
    for (const resource of trees) {
      await copyRecursiveWithProgress(resource.source, resource.destination, {
        silent,
        onProgress: ({ completedFiles: files, completedBytes: bytes }) => {
          const nextFiles = completedFiles + files;
          const nextBytes = completedBytes + bytes;
          const detail = totalBytes > 0
            ? `${nextFiles}/${totalFiles} files · ${nextBytes}/${totalBytes} bytes`
            : `${nextFiles}/${totalFiles} files`;
          operation?.update({ completedUnits: nextFiles, totalUnits: totalFiles || resources.length, detail });
        }
      });
      completedFiles += resource.tree.files;
      completedBytes += resource.tree.bytes;
    }
    if (!skill.sourceDir) await removePath(path.join(destRoot, skill.destName, ".git"), { dryRun, silent });
    operation?.complete({ detail: dryRun ? "preview" : "completed" });
  } catch (error) {
    operation?.fail({ detail: "failed" });
    throw error;
  }
  return installedDirs;
}

async function planStandaloneSkills(target, definitions, desired, previousSkills, lockedSkills) {
  const plan = [];
  for (const skill of definitions.filter((entry) => !entry.plugin && !entry.bundle)) {
    const wanted = desired.includes(skill);
    const previous = previousSkills.find((entry) => matchesSkillRevision(skill, entry));
    if (!wanted && !previous) continue;
    const destination = skill.destName && path.join(target, ".claude", "skills", skill.destName);
    const ownsDestination = destination && lockedSkills.some((entry) => matchesSkillRevision(skill, entry) &&
      previous?.revision === entry.revision && [previous, entry].every(({ installedDirs }) =>
        installedDirs?.length === 1 && installedDirs[0] === skill.destName));
    const stat = destination && await fs.lstat(destination).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (wanted && stat && (!ownsDestination || !stat.isDirectory())) {
      throw new Error(`Optional skill conflict: ${destination} is unmanaged or not a directory`);
    }
    if (wanted || (ownsDestination && stat?.isDirectory())) {
      plan.push({ skill, destination, previous, action: wanted ? (stat ? "retain" : "install") : "remove" });
    }
  }
  return plan;
}

export async function applyOptionalSkills({
  target,
  skills = [],
  dryRun = false,
  reconcile = false,
  previousOptionalSkills = null,
  progress = null,
  silent = false,
  output = null,
  skillDefinitions = OPTIONAL_SKILLS,
  bundlePlan = null,
  onBundleWrite = null
}) {
  const known = (value) => skillDefinitions.find((skill) => skill.value === value);
  const selected = normalizeOptionalSkills(skills);
  const invalid = selected.filter((skill) => !known(skill));
  if (invalid.length > 0) throw new Error(`Unknown optional skill(s): ${invalid.join(", ")}`);

  const chosen = selected.map(known);
  const repoConfig = await readRepoConfig(target, {});
  const previousSkills = previousOptionalSkills || repoConfig.optionalSkills || [];
  const desired = reconcile
    ? chosen
    : [...new Set([...previousSkills, ...chosen].map((entry) => entry.name || entry.value))]
      .map(known)
      .filter(Boolean);
  const pluginSkills = desired.filter((skill) => skill.plugin);
  const localSkills = desired.filter((skill) => !skill.plugin);
  const shouldSyncLocalSkills = reconcile || chosen.some((skill) => !skill.plugin);
  const destRoot = path.join(target, ".claude", "skills");
  const lock = await readRepoLock(target, {});
  const lockedSkills = lock.optionalSkills?.appliedSkills || [];
  const patterns = bundlePlan ?? await planPatternBundles({ target, definitions: skillDefinitions, selected: desired.map(({ value }) => value), previousSkills, lockedSkills, dryRun });
  if (shouldSyncLocalSkills) {
    await assertCopyDestinationIsNotSymlink(destRoot);
    await assertCopyDestinationIsNotSymlink(path.join(target, ".repo-pattern", "cache"));
  }
  const standalone = shouldSyncLocalSkills ? await planStandaloneSkills(target, skillDefinitions, desired, previousSkills, lockedSkills) : [];
  if (dryRun && !silent && !bundlePlan) {
    for (const { actions } of patterns) {
      for (const { action, destination, legacyRevision } of actions) {
        output?.log?.(`[dry-run] ${action === "install" ? "copy project pattern to" : action} ${destination}${legacyRevision ? " (if legacy verification succeeds)" : ""}`);
      }
    }
  }
  if (!reconcile) await writePluginSkillSettings({ target, skills: pluginSkills, dryRun, silent });

  const appliedSkills = [];
  if (shouldSyncLocalSkills) {
    await backupPaths(target, [".claude/skills"], {
      dryRun,
      progress,
      progressId: "skills-backup",
      progressLabel: "Backing up local skills",
      progressWeight: 1,
      silent
    });
    for (const { action, destination } of standalone) {
      if (action === "remove") await removePath(destination, { dryRun, silent });
    }
    if (localSkills.length > 0) {
      await ensureDir(destRoot, { dryRun, silent });
      await ensureRepoPatternGitignore(target, { dryRun, silent });
      for (const { skill, previous, action } of standalone) {
        if (action === "remove") continue;
        if (action === "retain") {
          appliedSkills.push(previous);
          for (const kind of ["git", "copy"]) progress?.beginOperation?.({ id: `skill-${kind}-${skill.value}` })?.complete({ detail: "retained" });
          continue;
        }
        const { cacheDir, revision } = await syncSkillCache(target, skill, { dryRun, progress, silent, output });
        const installedDirs = await copySkill(skill, cacheDir, destRoot, { dryRun, progress, silent, output });
        appliedSkills.push({ name: skill.value, source: skill.source, revision, license: skill.license, installedDirs });
      }
    } else if (!dryRun) {
      try {
        await fs.rmdir(destRoot);
      } catch (error) {
        if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error;
      }
    }
    for (const bundle of patterns) {
      const { skill, wanted, actions } = bundle;
      const needsCopy = actions.some(({ action }) => action === "install" || action === "replace");
      const checkout = needsCopy ? await syncSkillCache(target, skill, { dryRun, progress, silent, output }) : null;
      const fingerprints = await publishPatternBundle(target, bundle, checkout?.cacheDir, { dryRun, progress, testHook: onBundleWrite });
      if (wanted && !needsCopy) {
        for (const kind of ["git", "copy"]) progress?.beginOperation?.({ id: `skill-${kind}-${skill.value}`, weight: 2 })?.complete({ detail: "retained" });
      }
      if (wanted) appliedSkills.push({ name: skill.value, source: skill.source, revision: needsCopy ? checkout.revision : bundle.revision, license: skill.license, installedDirs: skill.installedDirs, fingerprints });
    }
    const repoPatternDir = path.join(target, ".repo-pattern");
    if (dryRun) {
      if (!silent) {
        output?.log?.(`[dry-run] rm -rf ${path.join(repoPatternDir, "cache")}`);
        output?.log?.(`[dry-run] rmdir ${repoPatternDir} if empty`);
      }
    } else {
      await removePath(path.join(repoPatternDir, "cache"), { silent });
      try {
        await fs.rmdir(repoPatternDir);
      } catch (error) {
        if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error;
      }
    }
  } else {
    appliedSkills.push(...(repoConfig.optionalSkills || []).filter((entry) => !knownSkill(entry.name)?.plugin));
  }

  appliedSkills.push(...pluginSkills.map((skill) => ({ name: skill.value, source: skill.source, revision: skill.revision, license: skill.license, installedDirs: [], plugin: skill.plugin })));

  repoConfig.runtime = { ...(repoConfig.runtime || {}), localSkills: localSkills.length > 0 };
  repoConfig.optionalSkills = appliedSkills.map(({ name, source, revision, license, installedDirs, plugin }) => ({ name, source, revision, license, installedDirs, ...(plugin ? { plugin } : {}) }));
  await writeJson(repoConfigPath(target), repoConfig, { dryRun, silent });

  await ensureRepoPatternGitignore(target, { dryRun, silent });
  const lockPath = repoLockPath(target);
  lock.optionalSkills = { appliedSkills, appliedAt: new Date().toISOString() };
  await writeJson(lockPath, lock, { dryRun, silent });

  if (!silent) (output?.summary || (await import("./ui/prompt.mjs")).printSummary)("Applied optional skills", [
    ["Plugin settings", pluginSkills.length ? ".claude/settings.local.json" : "none"],
    ["Local skill path", localSkills.length ? path.relative(target, destRoot) : "none"],
    ["Skills", selected.join(", ") || "none"]
  ], { progress });

  return { selectedSkills: selected, appliedSkills };
}
