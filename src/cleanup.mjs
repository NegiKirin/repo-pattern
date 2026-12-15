import fs from "node:fs/promises";
import path from "node:path";
import { backupPaths, ensureDir, readJson, removePath, writePrivateJson } from "./shared/fs-utils.mjs";
import { gstackCheckoutPath, isValidGstackCheckout } from "./gstack/gstack.mjs";

export async function cleanupProject({ sourceRoot, target, dryRun = false, preserveGstack = false, preservePatternRoots = false, preserveOptionalSkills = false, progress = null, silent = false }) {
  if (!silent) {
    progress?.flush?.();
    console.log(`Cleaning target: ${target}`);
  }

  const claudeDir = path.join(target, ".claude");
  if (!dryRun) {
    try {
      if ((await fs.lstat(claudeDir)).isSymbolicLink()) {
        throw new Error(".claude must not be a symlink.");
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  const gstackCheckout = gstackCheckoutPath(target);
  const skillsRoot = path.dirname(gstackCheckout);
  const preserveLocalGstack = preserveGstack &&
    await fs.lstat(skillsRoot).then((stat) => stat.isDirectory() && !stat.isSymbolicLink()).catch(() => false) &&
    await isValidGstackCheckout(gstackCheckout);
  const backupList = [
    ".claude/commands",
    ".claude/hooks",
    ".claude/scripts",
    ".claude/rules",
    ".claude/settings.json",
    ...(preserveLocalGstack ? [] : [".claude/skills"])
  ];
  const backupRoot = await backupPaths(target, backupList, { dryRun, progress, silent });

  const removeList = [
    ".claude/commands",
    ".claude/hooks",
    ".claude/scripts",
    ...(preservePatternRoots ? [".claude/rules/ecc"] : [".claude/rules"]),
    ...(preserveLocalGstack || preservePatternRoots || preserveOptionalSkills ? [] : [".claude/skills"])
  ];

  for (const rel of removeList) {
    await removePath(path.join(target, rel), { dryRun, silent });
  }
  const settings = await readJson(path.join(sourceRoot, ".claude.example", "settings.example.json"), {});
  await ensureDir(path.join(target, ".claude"), { dryRun, silent });
  await writePrivateJson(path.join(target, ".claude", "settings.json"), settings, {
    dryRun,
    label: ".claude/settings.json",
    parentLabel: ".claude",
    silent
  });

  if (!silent) {
    progress?.flush?.();
    console.log("Cleanup complete.");
  }
  return backupRoot;
}
