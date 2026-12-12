import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { provisionProject } from "../../src/setup/provision.mjs";

const sourceRoot = fileURLToPath(new URL("../../", import.meta.url));
const events = { SessionStart: "claude-sessionstart-hook.js", UserPromptSubmit: "claude-hook.js", Stop: "claude-stop-hook.js" };
const put = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(data));
};
const get = async (file) => JSON.parse(await fs.readFile(file, "utf8"));

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-hindsight-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  const target = path.join(root, "project");
  await Promise.all([fs.mkdir(home), fs.mkdir(target)]);
  const runtime = path.join(home, ".hindsight", "coding-agents");
  const stage = async () => {
    await put(path.join(runtime, "package.json"), { name: "@vectorize-io/hindsight-coding-agents", version: "0.9.1" });
    await Promise.all([...Object.values(events), "mcp-server.js"].map((script) => put(path.join(runtime, "dist", script), {})));
  };
  const options = { sourceRoot, target, setupPipeline: "none", mcpServers: ["hindsight"], interactiveSetup: true };
  return { home, target, runtime, stage, options };
}

test("setup migrates only Hindsight wiring and reconciles project hooks on rerun and deselection", async (t) => {
  const { home, target, runtime, stage, options } = await fixture(t);
  await stage();
  const userSettings = path.join(home, ".claude", "settings.json");
  const userMcp = path.join(home, ".claude.json");
  const config = path.join(home, ".hindsight", "coding-agent.json");
  const other = { type: "command", command: "keep" };
  await put(userSettings, { keep: true, hooks: Object.fromEntries(Object.entries(events).map(([event, script]) => [event, [{ hooks: [{ type: "command", command: `node "${path.join(runtime, "dist", script)}"`, timeout: event === "Stop" ? 60 : 30 }, other] }]])) });
  await put(userMcp, { mcpServers: { other: { command: "keep" }, hindsight: { type: "stdio", command: "node", args: [path.join(runtime, "dist", "mcp-server.js")], env: { HINDSIGHT_MCP_HARNESS: "claude-code" } } } });
  await put(config, { serverMode: "cloud", custom: true });
  const run = (overrides = {}) => provisionProject({ ...options, testHooks: { hindsight: { home, install: () => assert.fail("runtime already staged") } }, ...overrides });
  await run();
  await run();
  const projectSettings = path.join(target, ".claude", "settings.json");
  const settings = await get(projectSettings);
  assert.deepEqual(settings.enabledMcpjsonServers, ["hindsight"]);
  assert.deepEqual((await get(path.join(target, ".mcp.json"))).mcpServers.hindsight, { type: "stdio", command: "node", args: ["${HOME}/.hindsight/coding-agents/dist/mcp-server.js"], env: { HINDSIGHT_MCP_HARNESS: "claude-code" } });
  for (const [event, script] of Object.entries(events)) {
    assert.equal(settings.hooks[event].length, 1);
    assert.deepEqual(settings.hooks[event][0].hooks[0], { type: "command", command: `node "$HOME/.hindsight/coding-agents/dist/${script}"`, timeout: event === "Stop" ? 60 : 30 });
    assert.deepEqual((await get(userSettings)).hooks[event], [{ hooks: [other] }]);
  }
  assert.equal((await get(userSettings)).keep, true);
  assert.deepEqual((await get(userMcp)).mcpServers, { other: { command: "keep" } });
  const preset = await get(config);
  assert.equal(preset.serverMode, "daemon");
  assert.equal(preset.surveyRefreshCommits, 5);
  assert.deepEqual(preset.recallOptions, { types: ["observation"], budget: "mid", max_tokens: 2000 });
  assert.equal(preset.custom, true);
  await run({ mcpServers: [] });
  assert.equal((await get(projectSettings)).hooks.Stop, undefined);
});

test("preview leaves home untouched; setup installs a missing runtime once", async (t) => {
  const { home, stage, options } = await fixture(t);
  const calls = [];
  const input = { ...options, testHooks: { hindsight: { home, install: async (...args) => { calls.push(args); await stage(); } } } };
  await provisionProject({ ...input, dryRun: true });
  assert.deepEqual(await fs.readdir(home), []);
  await provisionProject(input);
  await provisionProject(input);
  assert.equal(calls.length, 1);
});

test("failed installer restores user settings and does not leave project MCP", async (t) => {
  const { home, target, options } = await fixture(t);
  const userSettings = path.join(home, ".claude", "settings.json");
  await put(userSettings, { before: true });
  const install = async () => { await fs.writeFile(userSettings, '{"truncated":'); throw new Error("private stderr"); };
  await assert.rejects(provisionProject({ ...options, testHooks: { hindsight: { home, install } } }), (error) => /Hindsight.*install/i.test(error.message) && !error.message.includes("private stderr"));
  assert.deepEqual(await get(userSettings), { before: true });
  await assert.rejects(fs.access(path.join(target, ".mcp.json")), { code: "ENOENT" });
});
