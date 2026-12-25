import { execFile } from "node:child_process";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const NAMES = ["hindsight-coding-agent", "hindsight-coding-agent-setup"];
const UPSTREAM = "https://github.com/hindsightai/hindsight.git";
const SKILL_SOURCE = "hindsight-integrations/coding-agents/skill";
const MAX_BYTES = 256 * 1024;
const CLONE_TIMEOUT_MS = 60_000;
const READ_TIMEOUT_MS = 15_000;
const exec = promisify(execFile);
const execGit = (args, options) => exec("git", args, {
  ...options, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, windowsHide: true
});

async function directoryExists(dir) {
  try {
    if (!(await fs.lstat(dir)).isDirectory()) throw new Error("not a regular directory");
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function readSkill(dir) {
  if (!await directoryExists(dir)) return null;
  const entries = await fs.readdir(dir);
  if (entries.length !== 1 || entries[0] !== "SKILL.md") throw new Error("unexpected skill files");
  const handle = await fs.open(path.join(dir, "SKILL.md"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error("invalid skill file");
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

export async function installerUserSkills(home, runtime) {
  const claude = path.join(home, ".claude");
  const skills = path.join(claude, "skills");
  if (!await directoryExists(claude) || !await directoryExists(skills)) return [];
  const owned = await Promise.all(NAMES.map(async (name) => {
    const dir = path.join(skills, name);
    try {
      const current = await readSkill(dir);
      if (current === null) return null;
      const packaged = path.join(runtime, "skill");
      if (await directoryExists(runtime) && await directoryExists(packaged) &&
          current.equals(await readSkill(path.join(packaged, name)) ?? Buffer.alloc(0)) && current.length > 0) return dir;
    } catch {
      // An unreadable or nonstandard skill cannot be verified as installer-owned.
    }
    throw new Error(`Hindsight: customized user skill '${name}'; move it manually before rerunning setup.`);
  }));
  return owned.filter(Boolean);
}

async function readUpstreamSkill(git, name) {
  const invalid = () => new Error(`Hindsight: invalid upstream skill '${name}'.`);
  const file = `${SKILL_SOURCE}/${name}/SKILL.md`;
  let content;
  try {
    const { stdout: entry } = await git(["ls-tree", "HEAD", "--", file]);
    const blob = /^100(?:644|755) blob ([a-f0-9]+)\t/.exec(entry.toString("utf8"))?.[1];
    if (!blob) throw invalid();
    ({ stdout: content } = await git(["cat-file", "blob", blob]));
  } catch (error) {
    if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
      throw new Error(`Hindsight: upstream skill '${name}' exceeds the size limit.`);
    }
    throw invalid();
  }
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content.toString("utf8"));
  const names = frontmatter?.[1].match(/^name:.*$/gm);
  if (names?.length !== 1 || names[0].slice(5).trim() !== name) throw new Error(`Hindsight: invalid upstream skill '${name}'.`);
  return content;
}

async function cloneProjectSkills(runGit) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-hindsight-skills-"));
  const checkout = path.join(temp, "upstream");
  try {
    try {
      await runGit(["clone", "--depth=1", "--branch=main", "--no-checkout", "--", UPSTREAM, checkout], {
        cwd: temp, timeout: CLONE_TIMEOUT_MS
      });
    } catch {
      throw new Error("Hindsight: could not clone upstream main; check Git and GitHub connectivity.");
    }
    const git = (args) => runGit(args, { cwd: checkout, timeout: READ_TIMEOUT_MS, maxBuffer: MAX_BYTES, encoding: "buffer" });
    const contents = [];
    for (const name of NAMES) contents.push(await readUpstreamSkill(git, name));
    return contents;
  } finally {
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 2 }).catch((error) => {
      process.emitWarning(`Hindsight: temporary skill clone could not be removed (${error.code}); check ${temp}.`);
    });
  }
}

export async function installProjectSkills(target, runGit = execGit) {
  const claude = path.join(target, ".claude");
  const skills = path.join(claude, "skills");
  const contents = await cloneProjectSkills(runGit);
  try {
    await directoryExists(claude);
    await directoryExists(skills);
  } catch {
    throw new Error("Hindsight: project skills path must contain only regular directories.");
  }
  const missing = await Promise.all(NAMES.map(async (name, index) => {
    const dir = path.join(skills, name);
    try {
      const current = await readSkill(dir);
      if (current === null) return { dir, content: contents[index] };
      if (current.equals(contents[index])) return null;
    } catch {
      // Do not replace nonstandard project skills.
    }
    throw new Error(`Hindsight: existing project skill '${name}' differs from upstream; move it manually before rerunning setup.`);
  }));
  await fs.mkdir(skills, { recursive: true });
  for (const entry of missing.filter(Boolean)) {
    await fs.mkdir(entry.dir);
    await fs.writeFile(path.join(entry.dir, "SKILL.md"), entry.content, { flag: "wx" });
  }
}

export async function removeInstallerUserSkills(dirs) {
  if (dirs.length === 0) return;
  const backup = await fs.mkdtemp(path.join(path.dirname(path.dirname(dirs[0])), ".hindsight-skills-"));
  const moved = [];
  try {
    for (const dir of dirs) {
      const staged = path.join(backup, path.basename(dir));
      await fs.rename(dir, staged);
      moved.push({ dir, staged });
    }
  } catch (error) {
    try {
      for (const { dir, staged } of moved.toReversed()) await fs.rename(staged, dir);
    } catch {
      throw new Error(`Hindsight: could not restore user skills; check ${backup}.`);
    }
    throw error;
  } finally {
    // Never delete the backup if a restore failed. Empty backups are safe to remove.
    await fs.rmdir(backup).catch(() => {});
  }
  await fs.rm(backup, { recursive: true, force: true }).catch((error) => {
    process.emitWarning(`Hindsight: inactive user skill backup could not be removed (${error.code}); check ${backup}.`);
  });
}
