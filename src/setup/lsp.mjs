import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const marketplace = "claude-plugins-official";
const servers = [
  { value: "python", label: "Python", languages: ["python"], binary: "pyright-langserver", install: ["npm", "install", "-g", "pyright"], plugin: "pyright-lsp" },
  { value: "typescript", label: "TypeScript / JavaScript", languages: ["typescript", "javascript"], binary: "typescript-language-server", install: ["npm", "install", "-g", "typescript-language-server", "typescript"], plugin: "typescript-lsp" },
  { value: "rust", label: "Rust", languages: ["rust"], binary: "rust-analyzer", install: ["rustup", "component", "add", "rust-analyzer"], plugin: "rust-analyzer-lsp" }
];
export const LSP_LANGUAGES = servers.map(({ value }) => value);

export function lspOptions(languages = []) {
  return servers.map(({ value, label, languages: matches, install }) => ({
    value, label, hint: `${matches.some((language) => languages.includes(language)) ? "Detected; " : ""}${install.join(" ")} if missing`
  }));
}

async function executableOnPath(binary, target) {
  const extensions = process.platform === "win32" ? [".exe", ".cmd", ".bat"] : [""];
  for (const dir of (process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      try {
        await access(path.resolve(target, dir, binary + extension), constants.X_OK);
        return true;
      } catch { /* Continue searching PATH. */ }
    }
  }
  return false;
}

export async function installLanguageServers({ target, languages, dryRun, runCommand = run, findExecutable = executableOnPath }) {
  const results = [];
  const selected = servers.filter(({ value }) => languages.includes(value));
  const command = (file, args, timeout = 120_000) => runCommand(file, args, { cwd: target, timeout, windowsHide: true });
  const claude = (...args) => command("claude", ["plugin", ...args]);
  const list = async (...args) => {
    const entries = JSON.parse((await claude(...args, "--json")).stdout);
    if (!Array.isArray(entries)) throw new Error("unexpected Claude plugin list output");
    return entries;
  };
  let marketplaceReady = false;
  for (const server of selected) {
    const { value, label, binary, install, plugin } = server;
    const id = `${plugin}@${marketplace}`;
    if (dryRun) {
      results.push({ label, detail: `would check ${binary}, run ${install.join(" ")} if needed, and ensure ${id} is enabled` });
      continue;
    }
    const retry = `Rerun setup with ${label} selected (--with-lsp ${value} in scripted mode).`;
    let stage = `check ${binary}`;
    const ready = async () => {
      if (value === "python") return findExecutable(binary, target);
      try {
        await command(binary, ["--version"], 5_000);
        return true;
      } catch { return false; }
    };
    try {
      if (!(await ready())) {
        stage = install.join(" ");
        await command(install[0], install.slice(1));
        stage = `check ${binary} after installation`;
        if (!(await ready())) throw new Error("binary is not usable; check PATH and the active toolchain");
      }
      stage = `check ${id}`;
      const installed = (await list("list")).filter((entry) => entry.id === id && (
        ["user", "managed"].includes(entry.scope) ||
        (["local", "project"].includes(entry.scope) && entry.projectPath && path.resolve(entry.projectPath) === path.resolve(target))
      ));
      if (installed.some((entry) => entry.enabled && !entry.errors?.length)) {
        results.push({ label, detail: "already ready" });
        continue;
      }
      if (installed.some((entry) => !entry.enabled)) {
        stage = `enable ${id}`;
        await claude("enable", id, "--scope", "local");
      } else {
        if (!marketplaceReady) {
          stage = `check ${marketplace} marketplace`;
          const officialRepo = `anthropics/${marketplace}`;
          const configured = (await list("marketplace", "list")).find(({ name }) => name === marketplace);
          if (!configured) {
            stage = `register ${marketplace} marketplace`;
            await claude("marketplace", "add", officialRepo, "--scope", "local");
          } else if (!(configured.source === "github" && configured.repo === officialRepo) &&
            !(configured.source === "git" && [`https://github.com/${officialRepo}`, `https://github.com/${officialRepo}.git`].includes(configured.url))) {
            throw new Error(`marketplace does not point to ${officialRepo}`);
          }
          marketplaceReady = true;
        }
        stage = `install ${id}`;
        await claude("install", id, "--scope", "local");
      }
      results.push({ label, detail: "ready; open a new Claude Code session or run /reload-plugins" });
    } catch (error) {
      const reason = String(error.stderr || error.message).trim().split(/\r?\n/).filter(Boolean).slice(-1)[0];
      results.push({ label, warning: `${label} LSP: could not ${stage} (${reason}). ${retry}` });
    }
  }
  return results;
}
