import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { installLanguageServers, lspOptions } from "../../src/setup/lsp.mjs";

const target = path.resolve("fixture-target");
const id = "rust-analyzer-lsp@claude-plugins-official";
const json = (value) => ({ stdout: JSON.stringify(value) });

test("LSP detection suggests one shared TypeScript/JavaScript option without installing anything", async () => {
  assert.deepEqual(lspOptions(["javascript", "typescript"]).filter(({ hint }) => hint.startsWith("Detected")).map(({ value }) => value), ["typescript"]);
  const unexpected = () => assert.fail("unexpected probe or installer");
  for (const dryRun of [false, true]) {
    const results = await installLanguageServers({ target, languages: dryRun ? ["rust"] : [], dryRun, runCommand: unexpected, findExecutable: unexpected });
    if (dryRun) assert.match(results[0].detail, /would check rust-analyzer/);
    else assert.deepEqual(results, []);
  }
});

test("Rust retries the unavailable toolchain shim, installs the scoped plugin, and skips both on rerun", async () => {
  const calls = [];
  let binaryReady = false;
  let pluginReady = false;
  const runCommand = async (file, args, options) => {
    assert.equal(options.cwd, target);
    assert.ok(options.timeout > 0);
    assert.notEqual(options.shell, true);
    calls.push([file, ...args]);
    if (file === "rust-analyzer" && !binaryReady) throw new Error("component missing");
    if (file === "rustup") binaryReady = true;
    if (args[1] === "list") return json([{ id, enabled: true, scope: "local", projectPath: pluginReady ? target : `${target}-other` }]);
    if (args[1] === "marketplace" && args[2] === "list") return json([]);
    if (args[1] === "install") pluginReady = true;
    return {};
  };
  const options = { target, languages: ["rust"], runCommand };
  assert.match((await installLanguageServers(options))[0].detail, /reload-plugins/);
  assert.deepEqual(calls.splice(0), [
    ["rust-analyzer", "--version"], ["rustup", "component", "add", "rust-analyzer"], ["rust-analyzer", "--version"],
    ["claude", "plugin", "list", "--json"], ["claude", "plugin", "marketplace", "list", "--json"],
    ["claude", "plugin", "marketplace", "add", "anthropics/claude-plugins-official", "--scope", "local"],
    ["claude", "plugin", "install", id, "--scope", "local"]
  ]);
  assert.equal((await installLanguageServers(options))[0].detail, "already ready");
  assert.deepEqual(calls, [["rust-analyzer", "--version"], ["claude", "plugin", "list", "--json"]]);
});

test("an unavailable npm does not install the Python plugin or block Rust", async () => {
  const calls = [];
  const results = await installLanguageServers({
    target, languages: ["python", "rust"], findExecutable: async () => false,
    runCommand: async (file, args) => {
      calls.push([file, ...args]);
      if (file === "npm") throw new Error("spawn npm ENOENT");
      if (file === "claude") return json([{ id, enabled: true, scope: "local", projectPath: target }]);
      return {};
    }
  });
  assert.match(results[0].warning, /npm install -g pyright.*ENOENT/);
  assert.equal(results[1].detail, "already ready");
  assert.deepEqual(calls, [["npm", "install", "-g", "pyright"], ["rust-analyzer", "--version"], ["claude", "plugin", "list", "--json"]]);
});
