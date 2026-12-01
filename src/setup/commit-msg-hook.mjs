import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

export const COMMIT_MSG_MARKER = "# repo-pattern: managed commit-msg v2";
export const ORIGINAL_HOOK_MARKER = "# repo-pattern: original commit-msg v1";

function git(target, args) {
  try {
    return execFileSync("git", args, { cwd: target, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    return null;
  }
}

function within(candidate, root) {
  const relative = path.relative(root, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

async function realOrParent(file) {
  try {
    return await fs.realpath(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const parent = path.dirname(file);
    if (parent === file) throw error;
    return path.join(await realOrParent(parent), path.basename(file));
  }
}

async function rejectSymlink(file, label, { missingOk = true } = {}) {
  try {
    const details = await fs.lstat(file);
    if (details.isSymbolicLink()) throw new Error(`${label} must not be a symlink.`);
    return details;
  } catch (error) {
    if (error.code === "ENOENT" && missingOk) return null;
    throw error;
  }
}

function fingerprint(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function managedBackup(bytes) {
  const suffix = Buffer.from(`\n${ORIGINAL_HOOK_MARKER}\n`);
  if (!bytes.subarray(bytes.length - suffix.length).equals(suffix)) return null;
  return bytes.subarray(0, bytes.length - suffix.length);
}

const ORIGINAL_HASH_PLACEHOLDER = "__REPO_PATTERN_ORIGINAL_SHA256__";

function expectedWrapperBytes(template, original) {
  const source = template.toString();
  if (!source.includes(ORIGINAL_HASH_PLACEHOLDER)) throw new Error("Managed commit-msg wrapper template has no original-hook fingerprint placeholder.");
  return Buffer.from(source.replaceAll(ORIGINAL_HASH_PLACEHOLDER, fingerprint(original)));
}

async function writeExclusive(file, bytes, mode, fsOps = fs) {
  const handle = await fsOps.open(file, "wx", mode);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.chmod(mode);
    } finally {
      await handle.close();
    }
  } catch (error) {
    try {
      await fsOps.rm(file, { force: true });
    } catch (cleanupError) {
      throw new Error(`${error.message}; cannot remove partial file ${file}: ${cleanupError.message}`);
    }
    throw error;
  }
}

async function stage(file, bytes, mode, fsOps = fs) {
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.repo-pattern-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await writeExclusive(temporary, bytes, mode, fsOps);
  return temporary;
}

function administrativeRoots(topLevel, commonDir) {
  return [topLevel, commonDir].map((root) => path.resolve(root));
}

export async function resolveEffectiveHooks({ target, gitRunner = git, realpath = realOrParent } = {}) {
  const topLevel = gitRunner(target, ["rev-parse", "--show-toplevel"]);
  const hooksPath = gitRunner(target, ["rev-parse", "--git-path", "hooks"]);
  const commonDir = gitRunner(target, ["rev-parse", "--git-common-dir"]);
  if (!topLevel || !hooksPath || !commonDir) return { status: "skipped", reason: "target is not a Git worktree" };

  const root = path.resolve(topLevel);
  const common = path.resolve(target, commonDir);
  const hooks = path.resolve(target, hooksPath);
  const resolvedHooks = await realpath(hooks);
  const resolvedRoot = await fs.realpath(root);
  const resolvedCommon = await fs.realpath(common);
  if (!administrativeRoots(resolvedRoot, resolvedCommon).some((allowed) => within(resolvedHooks, allowed))) {
    return { status: "conflict", reason: "effective hooks path is outside the target repository's administrative boundary" };
  }
  return { status: "ready", target: root, commonDir: resolvedCommon, hooksDir: hooks, resolvedHooksDir: resolvedHooks };
}

export async function installCommitMsgHook({ target, sourceRoot, dryRun = false, resolveHooks = resolveEffectiveHooks, fsOps = fs } = {}) {
  const resolved = await resolveHooks({ target });
  if (resolved.status !== "ready") return resolved;
  const hooksDir = resolved.hooksDir;
  const directory = await rejectSymlink(hooksDir, "effective hooks directory");
  if (directory && !directory.isDirectory()) return { status: "conflict", reason: "effective hooks directory is not a directory" };
  const wrapper = path.join(hooksDir, "commit-msg");
  const backup = path.join(hooksDir, "commit-msg.repo-pattern-original");
  const payload = path.join(hooksDir, "commit-msg.repo-pattern.mjs");
  const files = [wrapper, backup, payload];
  const details = await Promise.all(files.map((file) => rejectSymlink(file, path.basename(file))));
  if (details.some((item) => item && !item.isFile())) return { status: "conflict", reason: "managed commit-msg paths must be regular files" };
  const [existing] = details;
  const [currentWrapper, currentBackup, currentPayload] = await Promise.all(files.map((file, index) => details[index] ? fsOps.readFile(file) : null));
  const legacy = currentWrapper?.includes(Buffer.from("# repo-pattern: managed commit-msg v1"));
  const original = currentBackup && managedBackup(currentBackup);
  if (legacy) {
    // ponytail: only the released v1 template is owned; add hashes for other verified releases if needed.
    const header = `// # repo-pattern: original commit-msg sha256: ${original ? fingerprint(original) : ""}\n`;
    const normalized = Buffer.from(currentWrapper.toString().replace(header, `// # repo-pattern: original commit-msg sha256: ${ORIGINAL_HASH_PLACEHOLDER}\n`));
    if (!original || currentPayload || (existing.mode & 0o111) === 0 || !currentWrapper.includes(Buffer.from(header)) || !Buffer.from(currentWrapper.toString()).equals(currentWrapper) || fingerprint(normalized) !== "6623faca9d5f1175456cd5cf9a6dcfa5cbd73ac5a0737e1c7b2283bbf7046840") {
      return { status: "conflict", reason: "legacy v1 commit-msg ownership could not be verified or its payload path is occupied" };
    }
  }
  const payloadTemplate = await fsOps.readFile(path.join(sourceRoot, ".claude.example", "hooks", "clean-commit-attribution.mjs"));
  const wrapperTemplate = Buffer.from(`#!/bin/sh\n${COMMIT_MSG_MARKER}\n# repo-pattern: original commit-msg sha256: ${ORIGINAL_HASH_PLACEHOLDER}\nexec node "$(dirname "$0")/commit-msg.repo-pattern.mjs" "$@"\n`);
  if (currentWrapper?.includes(Buffer.from(COMMIT_MSG_MARKER))) {
    if (!original || !currentPayload) return { status: "conflict", reason: "managed commit-msg installation is missing its backup or payload" };
    if ((existing.mode & 0o111) === 0 || !currentWrapper.equals(expectedWrapperBytes(wrapperTemplate, original)) || !currentPayload.equals(expectedWrapperBytes(payloadTemplate, original))) {
      return { status: "conflict", reason: "managed commit-msg wrapper, payload or backup was modified after installation" };
    }
    return { status: "managed", hooksDir, wrapper, backup, payload };
  }
  if (!legacy && (currentBackup || currentPayload)) return { status: "conflict", reason: "unknown or partial commit-msg backup or payload exists" };
  if (existing && (existing.mode & 0o111) === 0) return { status: "conflict", reason: "existing commit-msg hook is not executable" };
  if (dryRun) return { status: "dry-run", hooksDir, wouldInstall: true };

  const originalForInstall = legacy ? original : currentWrapper ?? Buffer.alloc(0);
  const entries = [
    { file: payload, bytes: expectedWrapperBytes(payloadTemplate, originalForInstall), mode: 0o644 },
    ...(!legacy ? [{ file: backup, bytes: Buffer.concat([originalForInstall, Buffer.from(`\n${ORIGINAL_HOOK_MARKER}\n`)]), mode: existing ? existing.mode & 0o7777 : 0o755 }] : []),
    { file: wrapper, bytes: expectedWrapperBytes(wrapperTemplate, originalForInstall), mode: 0o755 }
  ];
  const temporary = [];
  const owned = [];
  let createdDirectory;
  try {
    createdDirectory = await fsOps.mkdir(hooksDir, { recursive: true });
    for (const entry of entries) temporary.push(await stage(entry.file, entry.bytes, entry.mode, fsOps));
    for (const [index, entry] of entries.entries()) {
      if (entry.file !== wrapper || !existing) {
        const handle = await fsOps.open(entry.file, "wx", entry.mode);
        owned.push(entry.file);
        await handle.close();
      }
      await fsOps.rename(temporary[index], entry.file);
    }
  } catch (error) {
    const cleanupErrors = [];
    for (const file of [...temporary, ...owned]) {
      try { await fsOps.rm(file, { force: true }); } catch (cleanupError) { cleanupErrors.push(cleanupError.message); }
    }
    if (createdDirectory) {
      for (let dir = hooksDir; ; dir = path.dirname(dir)) {
        try { await fsOps.rmdir(dir); } catch (cleanupError) { cleanupErrors.push(cleanupError.message); break; }
        if (dir === createdDirectory) break;
      }
    }
    throw new Error(`Cannot install commit-msg hook without risking existing files: ${error.message}${cleanupErrors.length ? `; rollback failed: ${cleanupErrors.join("; ")}` : ""}`);
  }
  return { status: "installed", hooksDir, wrapper, backup, payload, ...(existing ? { originalMode: existing.mode & 0o7777 } : {}) };
}
