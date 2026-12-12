import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { readPrivateJson, writePrivateJson } from "../shared/fs-utils.mjs";

const MATCHER = "Grep|Glob|Bash";
const LAUNCHER = "hooks/gitnexus/gitnexus-hook.cjs";
const PROJECT_COMMAND = `node "$CLAUDE_PROJECT_DIR/.claude/${LAUNCHER}"`;

export async function registerGitNexusProjectHook(target) {
  const file = path.join(target, ".claude", "settings.json");
  const options = { label: ".claude/settings.json", parentLabel: ".claude", silent: true };
  const settings = await readPrivateJson(file, {}, options);
  if (!settings || typeof settings !== "object" || Array.isArray(settings) ||
    (settings.hooks !== undefined && (!settings.hooks || typeof settings.hooks !== "object" || Array.isArray(settings.hooks)))) {
    throw new Error(`${options.label} must contain a settings object with an optional hooks object.`);
  }
  const entries = settings.hooks?.PreToolUse === undefined ? [] : settings.hooks.PreToolUse;
  if (!Array.isArray(entries)) throw new Error(`${options.label} has an invalid hooks.PreToolUse shape.`);
  if (entries.some((entry) => entry?.matcher === MATCHER && entry.hooks?.some?.((hook) =>
    hook?.type === "command" && hook.command === PROJECT_COMMAND))) return;
  const entry = { matcher: MATCHER, hooks: [{ type: "command", command: PROJECT_COMMAND,
    timeout: 10, statusMessage: "Enriching with GitNexus graph context..." }] };
  await writePrivateJson(file, { ...settings, hooks: { ...settings.hooks, PreToolUse: [entry, ...entries] } }, options);
}

export async function removeGitNexusUserHook(configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), target) {
  const file = path.join(configDir, "settings.json");
  const options = { label: "Claude user settings.json", parentLabel: "Claude user config directory", silent: true };
  const settings = await readPrivateJson(file, null, options);
  if (!settings) return;
  if (await fs.realpath(configDir) === await fs.realpath(path.join(target, ".claude"))) {
    throw new Error("project and user Claude directories must be distinct");
  }
  const entries = settings.hooks?.PreToolUse;
  if (entries === undefined) return;
  if (!Array.isArray(entries)) throw new Error(`${options.label} has an invalid hooks.PreToolUse shape.`);
  const launcher = path.resolve(configDir, LAUNCHER).replaceAll("\\", "/");
  const commands = [`node '${launcher.replaceAll("'", "'\\''")}'`, `node "${launcher}"`];
  const updated = entries.flatMap((entry) => {
    if (entry?.matcher !== MATCHER || !Array.isArray(entry.hooks)) return [entry];
    const hooks = entry.hooks.filter((hook) => hook?.type !== "command" || !commands.includes(hook.command));
    if (hooks.length === entry.hooks.length) return [entry];
    return hooks.length ? [{ ...entry, hooks }] : [];
  });
  if (updated.length === entries.length && updated.every((entry, i) => entry === entries[i])) return;
  await writePrivateJson(file, { ...settings, hooks: { ...settings.hooks, PreToolUse: updated } }, options);
}
