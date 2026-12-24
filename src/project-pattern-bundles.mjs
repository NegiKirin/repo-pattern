import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { copyRecursiveWithProgress } from "./shared/fs-utils.mjs";
import { runGitWithProgress } from "./shared/git-progress.mjs";

const LEGACY_NEXT_REVISION = "d5b1ac4ea33f6054841ed9d8005ac587ab2a9a5d";
const LEGACY_NEXT_DESTINATION = ".claude/skills/nextjs-pattern";

async function statIfPresent(file) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

async function missingRequiredDirectory(root, requiredDirs = []) {
  for (const directory of requiredDirs) {
    if (!(await statIfPresent(path.join(root, directory)))?.isDirectory()) return directory;
  }
  return null;
}

export function isLegacyNextSkill(entry, skill) {
  return skill?.value === "nextjs-pattern" && entry?.name === skill.value && entry.source === skill.source &&
    entry.revision === LEGACY_NEXT_REVISION && Array.isArray(entry.installedDirs) &&
    entry.installedDirs.length === 1 && entry.installedDirs[0] === "nextjs-pattern";
}

export function matchesSkillRevision(skill, entry) {
  return entry?.name === skill.value && entry.source === skill.source &&
    (skill.branch ? typeof entry.revision === "string" && /^[0-9a-f]{40}$/.test(entry.revision) : entry.revision === skill.revision);
}

async function fingerprint(root, { excludeGit = false } = {}) {
  const hash = createHash("sha256");
  async function visit(relative) {
    const file = path.join(root, relative);
    const stat = await fs.lstat(file);
    if (stat.isDirectory()) {
      hash.update(JSON.stringify([relative, "directory"]));
      for (const child of (await fs.readdir(file)).sort()) {
        if (excludeGit && !relative && child === ".git") continue;
        if (!await visit(relative ? `${relative}/${child}` : child)) return false;
      }
    } else if (stat.isFile()) {
      const bytes = await fs.readFile(file);
      hash.update(JSON.stringify([relative, "file", stat.mode & 0o777, createHash("sha256").update(bytes).digest("hex")]));
    } else return false;
    return true;
  }
  return await visit("") ? hash.digest("hex") : null;
}

async function inspectDestination(target, destination) {
  const [, kind] = destination.split("/");
  for (const root of [".claude", `.claude/${kind}`]) {
    const stat = await statIfPresent(path.join(target, root));
    if (!stat) return null;
    if (!stat.isDirectory()) throw new Error(`Project pattern conflict: ${root} must be a directory for ${destination}`);
  }
  return statIfPresent(path.join(target, destination));
}

function isLegacyFastapiSkill(skill, previous, locked, destination) {
  return skill.value === "fastapi-pattern" && destination === ".claude/skills/fastapi-pattern" &&
    matchesSkillRevision(skill, previous) && locked && !Object.hasOwn(locked, "fingerprints") &&
    [previous, locked].every(({ installedDirs }) =>
      Array.isArray(installedDirs) && installedDirs.length === 1 && installedDirs[0] === skill.value);
}

async function verifyLegacyFastapi(target, skill, { destination, legacyRevision }) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-fastapi-legacy-"));
  try {
    const checkout = path.join(temp, "checkout");
    await runGitWithProgress(["clone", "--no-checkout", "--", skill.source, checkout], { cwd: temp });
    await runGitWithProgress(["-c", `core.hooksPath=${temp}`, "checkout", "--quiet", "--detach", "--no-recurse-submodules", legacyRevision], { cwd: checkout });
    const { stdout } = await runGitWithProgress(["rev-parse", "HEAD"], { cwd: checkout });
    if (stdout.trim() !== legacyRevision) throw new Error("checkout revision mismatch");
    const expected = await fingerprint(checkout, { excludeGit: true });
    if (!expected || !(await inspectDestination(target, destination))?.isDirectory() ||
      expected !== await fingerprint(path.join(target, destination))) {
      throw new Error("installed tree differs from the recorded revision");
    }
    return expected;
  } catch (error) {
    throw new Error(`Project pattern conflict: ${destination} could not be verified at ${legacyRevision}; preserved ${skill.value} destinations`, { cause: error });
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}

export async function planPatternBundles({ target, definitions, selected, previousSkills, lockedSkills, dryRun = false }) {
  const plan = [];
  for (const skill of definitions.filter((entry) => entry.bundle)) {
    const wanted = selected.includes(skill.value);
    const previous = previousSkills.find((entry) => entry?.name === skill.value);
    if (!wanted && !previous) continue;
    const locked = lockedSkills.find((entry) => matchesSkillRevision(skill, entry) && previous?.revision === entry.revision);
    const actions = [];
    for (const resource of skill.bundle) {
      const { destination } = resource;
      const stat = await inspectDestination(target, destination);
      if (!stat) {
        if (wanted) actions.push({ ...resource, action: "install" });
        continue;
      }
      const legacy = destination === LEGACY_NEXT_DESTINATION && isLegacyNextSkill(previous, skill);
      const recorded = locked?.fingerprints?.[destination];
      const matches = matchesSkillRevision(skill, previous) &&
        typeof recorded === "string" && stat.isDirectory() && recorded === await fingerprint(path.join(target, destination));
      if (wanted && stat.isDirectory() && isLegacyFastapiSkill(skill, previous, locked, destination)) {
        actions.push({ ...resource, action: "replace", legacyRevision: locked.revision });
        continue;
      }
      if (wanted && !matches && !(legacy && stat.isDirectory())) {
        throw new Error(`Project pattern conflict: ${destination} is modified or unmanaged; preserved ${skill.value} destinations`);
      }
      const incomplete = wanted && matches && await missingRequiredDirectory(path.join(target, destination), resource.requiredDirs);
      actions.push({ ...resource, action: wanted ? (legacy || incomplete ? "replace" : "retain") : (matches ? "remove" : "preserve"), digest: matches ? recorded : null });
    }
    const replacing = wanted && actions.some(({ action }) => action === "install" || action === "replace");
    const plannedActions = replacing ? actions.map((entry) => entry.action === "retain" ? { ...entry, action: "replace" } : entry) : actions;
    if (wanted || actions.length) plan.push({ skill, wanted, actions: plannedActions, revision: locked?.revision });
  }
  if (dryRun) return plan;
  return Promise.all(plan.map(async (bundle) => ({
    ...bundle,
    actions: await Promise.all(bundle.actions.map(async (action) => action.legacyRevision
      ? { ...action, digest: await verifyLegacyFastapi(target, bundle.skill, action) }
      : action))
  })));
}

export async function publishPatternBundle(target, bundle, cacheDir, { dryRun, progress, testHook } = {}) {
  const { skill, actions } = bundle;
  const writes = actions.filter(({ action }) => action === "install" || action === "replace");
  const fingerprints = Object.fromEntries(actions.filter(({ action }) => action === "retain").map(({ destination, digest }) => [destination, digest]));
  if (dryRun) return fingerprints;
  const stage = writes.length ? await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-bundle-")) : null;
  const operation = writes.length ? progress?.beginOperation?.({ id: `skill-copy-${skill.value}`, label: `Copying ${skill.value}`, totalUnits: writes.length, unitLabel: "directories", weight: 2 }) : null;
  try {
    for (const [index, resource] of writes.entries()) {
      const staged = path.join(stage, String(index));
      const sourceRoot = resource.include ? cacheDir : path.join(cacheDir, resource.source);
      const missing = await missingRequiredDirectory(sourceRoot, resource.requiredDirs);
      if (missing) throw new Error(`Project pattern source requires directory ${missing}: ${resource.destination}`);
      if (resource.include) {
        for (const entry of [...resource.include, ...(resource.requiredDirs ?? [])]) {
          await copyBundleSource(path.join(cacheDir, entry), path.join(staged, entry));
        }
      } else await copyBundleSource(sourceRoot, staged);
      if (resource.destination.startsWith(".claude/skills/") && !(await statIfPresent(path.join(staged, "SKILL.md")))?.isFile()) {
        throw new Error(`Project pattern source has no root SKILL.md: ${resource.destination}`);
      }
      fingerprints[resource.destination] = await fingerprint(staged);
      operation?.update({ completedUnits: index + 1 });
    }
    for (const [index, { destination, action }] of writes.entries()) {
      const fullPath = path.join(target, destination);
      const existing = await inspectDestination(target, destination);
      if (existing && (action !== "replace" || !existing.isDirectory())) {
        throw new Error(`Project pattern conflict: ${destination} changed before publication`);
      }
      const digest = writes[index].digest;
      if (existing && digest && await fingerprint(fullPath) !== digest) {
        throw new Error(`Project pattern conflict: ${destination} changed before replacement`);
      }
      if (existing) await fs.rm(fullPath, { recursive: true });
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      if (await inspectDestination(target, destination)) throw new Error(`Project pattern conflict: ${destination} appeared before publication`);
      await fs.mkdir(fullPath);
      await copyRecursiveWithProgress(path.join(stage, String(index)), fullPath, { silent: true });
      await testHook?.(destination);
    }
    let removedRule = false;
    for (const { destination, action, digest } of actions) {
      if (action !== "remove" || !await inspectDestination(target, destination)) continue;
      if (await fingerprint(path.join(target, destination)) !== digest) throw new Error(`Project pattern conflict: ${destination} changed before removal`);
      if (!await inspectDestination(target, destination)) continue;
      await fs.rm(path.join(target, destination), { recursive: true });
      removedRule ||= destination.startsWith(".claude/rules/");
      await testHook?.(destination);
    }
    if (removedRule) {
      await fs.rmdir(path.join(target, ".claude/rules")).catch((error) => {
        if (error.code !== "ENOTEMPTY" && error.code !== "ENOENT") throw error;
      });
    }
    operation?.complete({ detail: "completed" });
    return fingerprints;
  } catch (error) {
    operation?.fail({ detail: "failed" });
    throw error;
  } finally {
    if (stage) await fs.rm(stage, { recursive: true, force: true });
  }
}

async function copyBundleSource(source, destination) {
  if (!await fingerprint(source)) throw new Error(`Project pattern source contains an unsupported entry: ${source}`);
  await copyRecursiveWithProgress(source, destination, { silent: true });
}
