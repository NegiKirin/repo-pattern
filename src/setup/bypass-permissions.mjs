import { constants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const BYPASS_USER_SCOPE_VERSION = [2, 1, 257];
export const BYPASS_USER_SCOPE_DISCLOSURE = "Enabling bypass permissions in ~/.claude/settings.json affects every project. Existing settings other than permissions.defaultMode are preserved.";

export function claudeVersionSupportsUserScope(version) {
  const match = String(version || "").match(/(?:^|\s)v?(\d+)\.(\d+)\.(\d+)(?:\b|$)/);
  if (!match) return false;
  const actual = match.slice(1).map(Number);
  for (let index = 0; index < BYPASS_USER_SCOPE_VERSION.length; index++) {
    if (actual[index] !== BYPASS_USER_SCOPE_VERSION[index]) return actual[index] > BYPASS_USER_SCOPE_VERSION[index];
  }
  return true;
}

async function readSettingsSnapshot(file) {
  let handle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("settings must be a regular file");
    return { stat, content: await handle.readFile() };
  } finally {
    await handle.close();
  }
}

async function readSettingsDirectory(directory) {
  const stat = await fs.lstat(directory).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (stat && !stat.isDirectory()) throw new Error("settings directory must be a directory, not a symlink");
  return stat;
}

function sameFile(first, second) {
  return first?.dev === second?.dev && first?.ino === second?.ino;
}

export async function setUserBypassPermission({ accepted, settingsPath = path.join(os.homedir(), ".claude", "settings.json") }) {
  if (accepted !== true) return { changed: false, message: "Bypass permissions were declined; no user settings were changed." };
  const directory = path.dirname(settingsPath);
  let current;
  let original;
  let originalDirectory;
  try {
    originalDirectory = await readSettingsDirectory(directory);
    original = await readSettingsSnapshot(settingsPath);
    current = original ? JSON.parse(original.content.toString("utf8")) : {};
    if (!current || typeof current !== "object" || Array.isArray(current)) throw new Error("settings root must be an object");
    if (Object.hasOwn(current, "permissions") && (!current.permissions || typeof current.permissions !== "object" || Array.isArray(current.permissions))) {
      throw new Error("permissions must be an object");
    }
  } catch (error) {
    return { changed: false, message: `Cannot enable bypass permissions: unable to read or parse ${settingsPath} (${error.message}).` };
  }
  const permissions = current.permissions || {};
  if (permissions.disableBypassPermissionsMode === "disable") return { changed: false, message: "Cannot enable bypass permissions: user settings disable bypass with permissions.disableBypassPermissionsMode=disable." };
  if (permissions.defaultMode === "bypassPermissions") {
    return { changed: false, alreadyEnabled: true, message: "Bypass permissions are already enabled in user settings." };
  }
  const updated = { ...current, permissions: { ...permissions, defaultMode: "bypassPermissions" } };
  try {
    if (!originalDirectory) await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const stagingDirectory = await readSettingsDirectory(directory);
    if (!stagingDirectory || (originalDirectory && !sameFile(originalDirectory, stagingDirectory))) {
      throw new Error("settings directory changed during setup");
    }
    const tempDir = await fs.mkdtemp(path.join(directory, ".settings.json-"));
    try {
      const tempPath = path.join(tempDir, "settings.json");
      await fs.writeFile(tempPath, `${JSON.stringify(updated, null, 2)}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
      if (original) {
        await fs.chmod(tempPath, original.stat.mode & 0o777);
        const latest = await readSettingsSnapshot(settingsPath);
        if (!latest || !sameFile(original.stat, latest.stat) || original.stat.mode !== latest.stat.mode || !original.content.equals(latest.content)) {
          throw new Error("settings changed during setup");
        }
      }
      if (!sameFile(stagingDirectory, await readSettingsDirectory(directory))) throw new Error("settings directory changed during setup");
      if (original) {
        // The final check detects changes up to this point; rename is not compare-and-swap.
        await fs.rename(tempPath, settingsPath);
        return { changed: true, message: "Bypass permissions enabled in existing user settings; this affects every project." };
      }
      try {
        await fs.link(tempPath, settingsPath);
      } catch (error) {
        if (error.code === "EEXIST") {
          return { changed: false, message: `Cannot enable bypass permissions: ${settingsPath} appeared during setup; no settings were changed. Review the latest settings and try again.` };
        }
        throw error;
      }
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  } catch (error) {
    return { changed: false, message: `Cannot enable bypass permissions: failed to write ${settingsPath} (${error.message}).` };
  }
  return { changed: true, message: "Bypass permissions enabled in new user settings; this affects every project." };
}
