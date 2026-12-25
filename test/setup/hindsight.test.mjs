import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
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
const names = ["hindsight-coding-agent", "hindsight-coding-agent-setup"];
const markdown = (name, body) => `---\nname: ${name}\ndescription: Test skill\n---\n${body}\n`;
const skillFile = (root, name) => path.join(root, ".claude", "skills", name, "SKILL.md");
const putSkill = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exec = promisify(execFile);
const upstreamUrl = "https://github.com/hindsightai/hindsight.git";
const upstreamSkill = (root, name) => path.join(root, "hindsight-integrations/coding-agents/skill", name, "SKILL.md");
const noRawFetch = () => assert.fail("setup must not fetch raw skill files");

async function upstreamFixture(root) {
  const upstream = path.join(root, "upstream");
  const git = (...args) => exec("git", args, { cwd: upstream });
  await fs.mkdir(upstream);
  await git("init", "-q", "-b", "main");
  for (const name of names) await putSkill(upstreamSkill(upstream, name), markdown(name, "upstream main"));
  const commit = async () => {
    await git("add", ".");
    await git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "-c", `core.hooksPath=${path.join(root, "no-hooks")}`, "commit", "-qm", "fixture skills");
  };
  await commit();
  const runGit = (args, options) => exec("git", args.map((arg) => arg === upstreamUrl ? `file://${upstream}` : arg), options);
  return { upstream, runGit, commit };
}
const stageUserSkills = async (home, runtime) => {
  for (const name of names) {
    const text = markdown(name, "packaged release");
    await putSkill(path.join(runtime, "skill", name, "SKILL.md"), text);
    await putSkill(skillFile(home, name), text);
  }
};

test("setup clones main once per run for both project skills and removes only the packaged user copies", async (t) => {
  const { home, target, runtime, stage, options, runGit } = await fixture(t);
  const other = skillFile(home, "other-skill");
  await putSkill(other, "keep");
  let installs = 0;
  const clones = [];
  const install = async () => { installs++; await stage(); await stageUserSkills(home, runtime); };
  const git = async (args, options) => {
    if (args[0] !== "clone") return runGit(args, options);
    assert.equal(installs, 1);
    if (clones.length === 0) for (const name of names) await fs.access(skillFile(home, name));
    assert.deepEqual(args.slice(0, -1), ["clone", "--depth=1", "--branch=main", "--no-checkout", "--", upstreamUrl]);
    clones.push(options.cwd);
    return runGit(args, options);
  };
  const input = { ...options, testHooks: { hindsight: { home, install, runGit: git, fetchSkill: noRawFetch } } };
  await provisionProject({ ...input, dryRun: true });
  assert.equal(clones.length, 0);
  await provisionProject(input);
  assert.equal(clones.length, 1);
  await provisionProject(input);
  await provisionProject({ ...input, mcpServers: [] });
  assert.equal(installs, 1);
  assert.equal(clones.length, 2);
  for (const dir of clones) await assert.rejects(fs.access(dir), { code: "ENOENT" });
  for (const name of names) {
    assert.equal(await fs.readFile(skillFile(target, name), "utf8"), markdown(name, "upstream main"));
    await assert.rejects(fs.access(path.dirname(skillFile(home, name))), { code: "ENOENT" });
  }
  assert.equal(await fs.readFile(other, "utf8"), "keep");
});

for (const [kind, expected] of [
  ["clone failure", /could not clone.*Rollback: completed/s],
  ["invalid frontmatter", /invalid upstream skill/],
  ["missing file", /invalid upstream skill/],
  ["symlink", /invalid upstream skill/],
  ["oversized file", /exceeds the size limit/]
]) {
  test(`${kind} preserves user skills and rolls back project setup`, async (t) => {
    const { home, target, runtime, stage, options, upstream, runGit, commit } = await fixture(t);
    await stage();
    await stageUserSkills(home, runtime);
    const file = upstreamSkill(upstream, names[1]);
    if (kind === "invalid frontmatter") await fs.writeFile(file, markdown(names[0], "wrong name"));
    if (kind === "missing file" || kind === "symlink") await fs.unlink(file);
    if (kind === "symlink") await fs.symlink(upstreamSkill(upstream, names[0]), file);
    if (kind === "oversized file") await fs.writeFile(file, markdown(names[1], "x".repeat(256 * 1024)));
    if (kind !== "clone failure") await commit();
    let temp;
    const git = (args, options) => {
      if (args[0] === "clone") {
        temp = options.cwd;
        if (kind === "clone failure") throw new Error("private stderr");
      }
      return runGit(args, options);
    };
    await assert.rejects(provisionProject({ ...options, testHooks: { hindsight: { home, runGit: git } } }), (error) => (
      expected.test(error.message) && !error.message.includes("private stderr")
    ));
    await assert.rejects(fs.access(temp), { code: "ENOENT" });
    for (const name of names) {
      assert.equal(await fs.readFile(skillFile(home, name), "utf8"), markdown(name, "packaged release"));
      await assert.rejects(fs.access(skillFile(target, name)), { code: "ENOENT" });
    }
    await assert.rejects(fs.access(path.join(target, ".mcp.json")), { code: "ENOENT" });
  });
}

test("setup preserves customized user skills and rejects symlinked project skills", async (t) => {
  const { home, target, runtime, stage, options, runGit } = await fixture(t);
  await stage();
  await stageUserSkills(home, runtime);
  const input = { ...options, testHooks: { hindsight: { home, runGit } } };
  const custom = skillFile(home, names[0]);
  await fs.writeFile(custom, "custom");
  await assert.rejects(provisionProject(input), /customized user skill/i);
  assert.equal(await fs.readFile(custom, "utf8"), "custom");
  await fs.writeFile(custom, markdown(names[0], "packaged release"));
  await provisionProject(input);
  await stageUserSkills(home, runtime);
  const projectSkill = skillFile(target, names[0]);
  await fs.unlink(projectSkill);
  await fs.symlink(custom, projectSkill);
  await assert.rejects(provisionProject(input), /project skill/i);
  assert.equal((await fs.lstat(projectSkill)).isSymbolicLink(), true);
  for (const name of names) await fs.access(skillFile(home, name));
});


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
  return { home, target, runtime, stage, options, ...await upstreamFixture(root) };
}

test("setup migrates only Hindsight wiring and reconciles project hooks on rerun and deselection", async (t) => {
  const { home, target, runtime, stage, options, runGit } = await fixture(t);
  await stage();
  const userSettings = path.join(home, ".claude", "settings.json");
  const userMcp = path.join(home, ".claude.json");
  const config = path.join(home, ".hindsight", "coding-agent.json");
  const other = { type: "command", command: "keep" };
  await put(userSettings, { keep: true, hooks: Object.fromEntries(Object.entries(events).map(([event, script]) => [event, [{ hooks: [{ type: "command", command: `node "${path.join(runtime, "dist", script)}"`, timeout: event === "Stop" ? 60 : 30 }, other] }]])) });
  await put(userMcp, { mcpServers: { other: { command: "keep" }, hindsight: { type: "stdio", command: "node", args: [path.join(runtime, "dist", "mcp-server.js")], env: { HINDSIGHT_MCP_HARNESS: "claude-code" } } } });
  await put(config, { serverMode: "cloud", custom: true });
  const run = (overrides = {}) => provisionProject({ ...options, testHooks: { hindsight: { home, runGit, install: () => assert.fail("runtime already staged") } }, ...overrides });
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
  const { home, stage, options, runGit } = await fixture(t);
  const calls = [];
  const input = { ...options, testHooks: { hindsight: { home, runGit, install: async (...args) => { calls.push(args); await stage(); } } } };
  await provisionProject({ ...input, dryRun: true });
  assert.deepEqual(await fs.readdir(home), []);
  await provisionProject(input);
  await provisionProject(input);
  assert.equal(calls.length, 1);
});

test("an installer that would overwrite a customized user skill is not run", async (t) => {
  const { home, options } = await fixture(t);
  const custom = skillFile(home, names[1]);
  await putSkill(custom, "custom setup notes");
  const install = () => assert.fail("installer would replace the user skill");
  await assert.rejects(provisionProject({ ...options, testHooks: { hindsight: { home, install } } }), /customized user skill/i);
  assert.equal(await fs.readFile(custom, "utf8"), "custom setup notes");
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
