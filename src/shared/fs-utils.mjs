import { execFileSync } from "node:child_process";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";

export function exists(p) {
  return fsSync.existsSync(p);
}

export function isTracked(root, relPath) {
  try {
    const output = execFileSync("git", ["ls-files", relPath], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    });
    return output.trim().length > 0;
  } catch {
    return false;
  }
}

export function repoConfigPath(target) {
  return path.join(target, ".repo-pattern", ".repo-pattern.json");
}

export function repoLockPath(target) {
  return path.join(target, ".repo-pattern", ".repo-pattern.lock.json");
}

export function legacyRepoConfigPath(target) {
  return path.join(target, ".repo-pattern.json");
}

export function legacyRepoLockPath(target) {
  return path.join(target, ".repo-pattern.lock.json");
}

export async function readRepoConfig(target, fallback = null) {
  return await readJson(repoConfigPath(target), null) ?? await readJson(legacyRepoConfigPath(target), fallback);
}

export async function readRepoLock(target, fallback = null) {
  return await readJson(repoLockPath(target), null) ?? await readJson(legacyRepoLockPath(target), fallback);
}

export async function ensureRepoPatternGitignore(target, { dryRun = false, silent = false } = {}) {
  await writeIfMissing(path.join(target, ".repo-pattern", ".gitignore"), "*\n", { dryRun, silent });
}

export async function ensureDir(dir, { dryRun = false, silent = false } = {}) {
  if (dryRun) {
    if (!silent) console.log(`[dry-run] mkdir -p ${dir}`);
    return;
  }
  await fs.mkdir(dir, { recursive: true });
}

export async function readJson(file, fallback = null) {
  if (!exists(file)) return fallback;
  const text = await fs.readFile(file, "utf8");
  return JSON.parse(text);
}

export async function readPrivateJson(file, fallback = null, { label = path.basename(file), parentLabel = null } = {}) {
  const parent = path.dirname(file);
  if (parentLabel) {
    try {
      if ((await fs.lstat(parent)).isSymbolicLink()) throw new Error(`${parentLabel} must not be a symlink.`);
    } catch (error) {
      if (error.code === "ENOENT") return fallback;
      throw error;
    }
  }
  let handle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    if (error.code === "ELOOP") throw new Error(`${label} must not be a symlink.`);
    throw error;
  }
  try {
    return JSON.parse(await handle.readFile("utf8"));
  } finally {
    await handle.close();
  }
}

export async function writeJson(file, data, { dryRun = false, silent = false } = {}) {
  if (dryRun) {
    if (!silent) console.log(`[dry-run] write JSON ${file}`);
    return;
  }
  await ensureDir(path.dirname(file), { silent });
  await fs.writeFile(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export async function writePrivateJson(file, data, { dryRun = false, label = path.basename(file), parentLabel = null, silent = false } = {}) {
  if (dryRun) {
    if (!silent) console.log(`[dry-run] write JSON ${file}`);
    return;
  }
  const parent = path.dirname(file);
  if (parentLabel) {
    let parentStat = null;
    try {
      parentStat = await fs.lstat(parent);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (parentStat?.isSymbolicLink()) throw new Error(`${parentLabel} must not be a symlink.`);
  }
  await ensureDir(parent);
  let stat = null;
  try {
    stat = await fs.lstat(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (stat?.isSymbolicLink()) throw new Error(`${label} must not be a symlink.`);
  const current = typeof data === "function"
    ? await readPrivateJson(file, {}, { label, parentLabel })
    : null;
  const content = `${JSON.stringify(typeof data === "function" ? data(current) : data, null, 2)}\n`;
  const tempDir = await fs.mkdtemp(path.join(parent, `.${path.basename(file)}-`));
  const tempFile = path.join(tempDir, path.basename(file));
  try {
    await fs.writeFile(tempFile, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await fs.rename(tempFile, file);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

export async function copyRecursive(src, dest, { dryRun = false, silent = false } = {}) {
  if (!exists(src)) return;
  if (dryRun) {
    if (!silent) console.log(`[dry-run] copy ${src} -> ${dest}`);
    return;
  }
  await assertCopyDestinationIsNotSymlink(path.dirname(dest));
  try {
    if ((await fs.lstat(dest)).isSymbolicLink()) throw new Error(`copy destination must not be a symlink: ${dest}`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  await ensureDir(path.dirname(dest), { silent });
  await fs.cp(src, dest, { recursive: true, force: true });
}

export async function scanCopyTree(source) {
  const entries = [];
  let files = 0;
  let bytes = 0;

  async function scan(current) {
    const stat = await fs.lstat(current);
    entries.push({ path: current, stat });
    if (stat.isFile()) {
      files++;
      bytes += stat.size;
      return;
    }
    if (!stat.isDirectory()) return;
    const children = await fs.readdir(current);
    for (const child of children) await scan(path.join(current, child));
  }

  if (exists(source)) await scan(source);
  return { entries, files, bytes };
}

export async function assertCopyDestinationIsNotSymlink(target) {
  const parsed = path.parse(target);
  let current = parsed.root;
  for (const part of target.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      if ((await fs.lstat(current)).isSymbolicLink()) {
        throw new Error(`copy destination must not be a symlink: ${current}`);
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      break;
    }
  }
}

async function copyFileWithoutFollowingDestination(source, destination, mode) {
  let handle;
  try {
    handle = await fs.open(
      destination,
      constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
      mode
    );
  } catch (error) {
    if (error.code === "ELOOP") {
      throw new Error(`copy destination must not be a symlink: ${destination}`);
    }
    throw error;
  }
  try {
    await handle.writeFile(fsSync.createReadStream(source));
    await handle.chmod(mode);
  } finally {
    await handle.close();
  }
}

export async function copyRecursiveWithProgress(source, destination, { dryRun = false, onProgress = null, silent = false } = {}) {
  if (!exists(source)) return { files: 0, bytes: 0 };
  if (dryRun) {
    if (!silent) console.log(`[dry-run] copy ${source} -> ${destination}`);
    return { files: 0, bytes: 0 };
  }
  const tree = await scanCopyTree(source);
  let copiedFiles = 0;
  let copiedBytes = 0;
  onProgress?.({ completedFiles: 0, totalFiles: tree.files, completedBytes: 0, totalBytes: tree.bytes });
  for (const entry of tree.entries) {
    const relative = path.relative(source, entry.path);
    const target = relative ? path.join(destination, relative) : destination;
    await assertCopyDestinationIsNotSymlink(target);
    if (entry.stat.isDirectory()) {
      await ensureDir(target);
      continue;
    }
    await ensureDir(path.dirname(target));
    if (entry.stat.isFile()) {
      await copyFileWithoutFollowingDestination(entry.path, target, entry.stat.mode);
      copiedFiles++;
      copiedBytes += entry.stat.size;
      onProgress?.({ completedFiles: copiedFiles, totalFiles: tree.files, completedBytes: copiedBytes, totalBytes: tree.bytes });
      continue;
    }
    if (entry.stat.isSymbolicLink()) await fs.symlink(await fs.readlink(entry.path), target);
  }
  return { files: tree.files, bytes: tree.bytes };
}

export async function removePath(p, { dryRun = false, silent = false } = {}) {
  if (!exists(p)) return;
  if (dryRun) {
    if (!silent) console.log(`[dry-run] rm -rf ${p}`);
    return;
  }
  await fs.rm(p, { recursive: true, force: true });
}

export async function writeIfMissing(file, content, { dryRun = false, silent = false } = {}) {
  if (exists(file)) return false;
  if (dryRun) {
    if (!silent) console.log(`[dry-run] write if missing ${file}`);
    return true;
  }
  await ensureDir(path.dirname(file), { silent });
  await fs.writeFile(file, content, "utf8");
  return true;
}

export async function replaceFile(file, content, { dryRun = false } = {}) {
  if (dryRun) {
    console.log(`[dry-run] replace ${file}`);
    return;
  }
  await ensureDir(path.dirname(file));
  await fs.writeFile(file, content, "utf8");
}

export async function appendGitignoreLine(target, line, { dryRun = false, silent = false } = {}) {
  const file = path.join(target, ".gitignore");
  let content = "";
  try {
    content = await fs.readFile(file, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (content.split(/\r?\n/).includes(line)) return;
  const next = `${content}${content && !content.endsWith("\n") ? "\n" : ""}${line}\n`;
  if (dryRun) {
    if (!silent) console.log(`[dry-run] append ${line} to ${file}`);
    return;
  }
  await fs.writeFile(file, next, "utf8");
}

export function timestamp() {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
}

export async function backupPaths(targetRoot, relativePaths, {
  dryRun = false,
  progress = null,
  progressId = "backup",
  progressLabel = "Backing up workspace",
  progressWeight = 1,
  silent = false
} = {}) {
  const backupPrefix = path.join(targetRoot, ".repo-pattern", "backups", `${timestamp()}-`);
  const sources = relativePaths.map((rel) => ({ rel, src: path.join(targetRoot, rel) })).filter(({ src }) => exists(src));
  if (sources.length === 0) {
    if (dryRun) {
      const operation = progress?.beginOperation?.({ id: progressId, label: progressLabel, totalUnits: 1, unitLabel: "items", weight: progressWeight });
      operation?.complete({ detail: "preview" });
    } else progress?.skipOperation?.(progressId);
    return null;
  }

  if (!dryRun) await fs.mkdir(path.dirname(backupPrefix), { recursive: true });
  const backupRoot = dryRun ? backupPrefix : await fs.mkdtemp(backupPrefix);
  const trees = dryRun ? [] : await Promise.all(sources.map(async ({ rel, src }) => ({ rel, src, tree: await scanCopyTree(src) })));
  const totalFiles = trees.reduce((total, { tree }) => total + tree.files, 0);
  const totalBytes = trees.reduce((total, { tree }) => total + tree.bytes, 0);
  const operation = progress?.beginOperation?.({
    id: progressId,
    label: progressLabel,
    totalUnits: totalFiles || sources.length,
    unitLabel: "files",
    weight: progressWeight
  });
  let copied = 0;
  let completedFiles = 0;
  let completedBytes = 0;

  try {
    for (const { rel, src } of sources) {
      const dest = path.join(backupRoot, rel);
      if (dryRun) {
        if (!silent) console.log(`[dry-run] backup ${src} -> ${dest}`);
        copied++;
        continue;
      }
      const tree = trees.find((entry) => entry.src === src).tree;
      await copyRecursiveWithProgress(src, dest, {
        silent,
        onProgress: ({ completedFiles: files, completedBytes: bytes }) => {
          const nextFiles = completedFiles + files;
          const nextBytes = completedBytes + bytes;
          const detail = totalBytes > 0
            ? `${nextFiles}/${totalFiles} files · ${nextBytes}/${totalBytes} bytes`
            : `${nextFiles}/${totalFiles} files`;
          operation?.update({ completedUnits: nextFiles, totalUnits: totalFiles || sources.length, detail });
        }
      });
      completedFiles += tree.files;
      completedBytes += tree.bytes;
      copied++;
    }
    operation?.complete({ detail: dryRun ? "preview" : "completed" });
  } catch (error) {
    operation?.fail({ detail: "failed" });
    throw error;
  }

  if (!silent && !dryRun) {
    progress?.flush?.();
    console.log(`Backup created: ${backupRoot}`);
  }
  return dryRun ? null : backupRoot;
}
