import { constants } from "node:fs";
import { buildAgentManifest } from "../ecc/ecc-agent-manifest.mjs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runGitWithProgress } from "../shared/git-progress.mjs";

const UPSTREAM = "https://github.com/abhigyanpatwari/GitNexus.git";
const ASSET_ROOTS = ["agents", "skills"];

async function checkoutMain(staging) {
  const checkout = path.join(staging, "upstream");
  await runGitWithProgress(["clone", "--depth=1", "--branch=main", "--filter=blob:none", "--sparse", UPSTREAM, checkout]);
  await runGitWithProgress(["sparse-checkout", "set", ".claude/agents", ".claude/skills"], { cwd: checkout });
  return checkout;
}

async function statIfPresent(file) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function checkDirectory(dir, required = false) {
  const stat = await statIfPresent(dir);
  if (!stat && !required) return false;
  if (!stat?.isDirectory()) throw new Error(`GitNexus: expected a regular directory at ${dir}`);
  return true;
}

async function planCopy(source, destination) {
  const [from, to] = await Promise.all([fs.lstat(source), statIfPresent(destination)]);
  if (from.isDirectory()) {
    if (to && !to.isDirectory()) throw new Error(`GitNexus: expected a regular directory at ${destination}`);
    const children = await fs.readdir(source);
    return [
      ...(to ? [] : [{ destination }]),
      ...(await Promise.all(children.map((name) => planCopy(path.join(source, name), path.join(destination, name))))).flat()
    ];
  }
  if (!from.isFile()) throw new Error(`GitNexus: expected a regular file or directory at ${source}`);
  if (!to) return [{ source, destination }];
  if (to.isFile() && from.size === to.size) {
    const [incoming, existing] = await Promise.all([fs.readFile(source), fs.readFile(destination)]);
    if (incoming.equals(existing)) return [];
  }
  throw new Error(`GitNexus: existing project asset differs from upstream; move it before retrying: ${destination}`);
}

export async function installGitNexusAssets({ target, checkout = checkoutMain }) {
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-gitnexus-"));
  try {
    const source = path.join(await checkout(staging), ".claude");
    const destination = path.join(target, ".claude");
    await checkDirectory(source, true);
    await checkDirectory(destination, true);
    const plans = await Promise.all(ASSET_ROOTS.map(async (name) => {
      const dir = path.join(source, name);
      await checkDirectory(dir, true);
      if (!(await fs.readdir(dir)).length) throw new Error(`GitNexus: no upstream ${name} found`);
      return planCopy(dir, path.join(destination, name));
    }));
    for (const { source: file, destination: output } of plans.flat()) {
      if (file) await fs.copyFile(file, output, constants.COPYFILE_EXCL);
      else await fs.mkdir(output);
    }
    return {
      agents: await buildAgentManifest(path.join(source, "agents")),
      skills: (await fs.readdir(path.join(source, "skills"), { withFileTypes: true }))
        .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
    };
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

export async function removeGitNexusUserSkills(configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), target) {
  const skills = path.join(configDir, "skills");
  if (!(await checkDirectory(configDir)) || !(await checkDirectory(skills))) return;
  if (target && await fs.realpath(configDir) === await fs.realpath(path.join(target, ".claude"))) {
    throw new Error("GitNexus: project and user Claude directories must be distinct");
  }
  const entries = await fs.readdir(skills, { withFileTypes: true });
  const names = entries.filter((entry) => entry.name.startsWith("gitnexus-") &&
    (entry.isDirectory() || entry.isSymbolicLink() || entry.isFile())).map((entry) => entry.name);
  if (!names.length) return;
  const backup = await fs.mkdtemp(path.join(skills, ".repo-pattern-gitnexus-"));
  const moved = [];
  try {
    for (const name of names) {
      await fs.rename(path.join(skills, name), path.join(backup, name));
      moved.push(name);
    }
  } catch (error) {
    try {
      for (const name of moved.toReversed()) await fs.rename(path.join(backup, name), path.join(skills, name));
      await fs.rmdir(backup);
    } catch (restoreError) {
      throw new Error(`GitNexus: could not restore user skills; check ${backup}`, { cause: restoreError });
    }
    throw error;
  }
  try {
    await fs.rm(backup, { recursive: true, force: true });
  } catch (error) {
    process.emitWarning(`GitNexus: inactive user skills could not be deleted (${error.code}); check ${backup}`);
  }
}
