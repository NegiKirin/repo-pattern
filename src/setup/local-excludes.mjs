import { execFileSync } from "node:child_process";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

const START = "# BEGIN repo-pattern local excludes";
const END = "# END repo-pattern local excludes";
const PATTERNS = ["/.repo-pattern/", "/.repo-pattern-runtime/", "/CLAUDE.md", "/AGENTS.md", "/.claude/", "/.mcp.json", "/.gstack", "/.playwright-mcp/", "/.impeccable/", "/docs/agents/"];
const BLOCK = [START, "# repo-pattern local runtime", ...PATTERNS.slice(0, 2), "", "# Coding agents: generated or project-local configuration", ...PATTERNS.slice(2), END, ""].join("\n");

function git(target, args) {
  return execFileSync("git", args, { cwd: target, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

async function rejectExcludeSymlinks(file) {
  const parent = path.dirname(file);
  for (const candidate of [parent, file]) {
    try {
      if ((await fs.lstat(candidate)).isSymbolicLink()) throw new Error("Git exclude path must not be a symlink.");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  // ponytail: exclude lives directly under Git's info directory; validate ancestors too if supporting deeper destinations.
  const ancestor = path.dirname(parent);
  if (await fs.realpath(ancestor) !== ancestor) throw new Error("Git exclude parent must not contain symlinks.");
}

async function writeExclude(file, content, mode) {
  await rejectExcludeSymlinks(file);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = await fs.mkdtemp(path.join(path.dirname(file), ".repo-pattern-exclude-"));
  try {
    const staged = path.join(temporary, "exclude");
    await fs.writeFile(staged, content, { flag: "wx", mode: mode ?? 0o600 });
    if (mode !== undefined) await fs.chmod(staged, mode);
    await rejectExcludeSymlinks(file);
    await fs.rename(staged, file);
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

export async function setupLocalExcludes(target, { dryRun = false } = {}) {
  let root;
  try {
    root = git(target, ["rev-parse", "--show-toplevel"]).trim();
  } catch (error) {
    if (error.code !== "ENOENT" && !error.stderr?.toString().includes("not a git repository")) throw error;
    return { warnings: ["Local Git excludes unavailable: target is not a Git repository. Initialize Git and rerun setup to install local excludes."] };
  }
  const file = path.resolve(target, git(target, ["rev-parse", "--git-path", "info/exclude"]).trim());
  await rejectExcludeSymlinks(file);
  let before = null;
  let mode;
  let handle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("Git exclude destination must be a regular file.");
    mode = stat.mode & 0o777;
    before = await handle.readFile();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  } finally {
    await handle?.close();
  }
  const content = before?.toString("utf8") || "";
  const managed = /^# BEGIN repo-pattern local excludes\r?\n[\s\S]*?^# END repo-pattern local excludes(?:\r?\n|$)/gm;
  const matches = [...content.matchAll(managed)];
  const remaining = content.replace(managed, "");
  if (remaining.split(/\r?\n/).some((line) => line === START || line === END)) throw new Error("Malformed repo-pattern local exclude block; repair its markers before setup.");
  const next = matches.length
    ? content.replace(managed, (_match, offset) => offset === matches[0].index ? BLOCK : "")
    : `${content}${content && !content.endsWith("\n") ? "\n" : ""}${BLOCK}`;
  const tracked = git(root, ["ls-files", "-z"]).split("\0").filter((name) => name && PATTERNS.some((pattern) => {
    const relative = pattern.slice(1);
    return relative.endsWith("/") ? name.startsWith(relative) : name === relative || name.startsWith(`${relative}/`);
  }));
  const warnings = tracked.length ? [`Local Git excludes do not hide tracked changes: ${tracked.join(", ")}. Files remain tracked; review them before committing.`] : [];
  if (!dryRun) await writeExclude(file, next, mode);
  return { file, before, mode, after: Buffer.from(next), warnings, changed: !dryRun };
}

export async function restoreLocalExcludes(snapshot) {
  if (!snapshot.changed) return;
  await rejectExcludeSymlinks(snapshot.file);
  if (!(await fs.readFile(snapshot.file)).equals(snapshot.after)) throw new Error("Git exclude file changed during setup; refusing to overwrite it during rollback.");
  if (snapshot.before === null) await fs.rm(snapshot.file, { force: true });
  else await writeExclude(snapshot.file, snapshot.before, snapshot.mode);
}
