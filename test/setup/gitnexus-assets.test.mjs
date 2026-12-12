import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { installGitNexusAssets, removeGitNexusUserSkills } from "../../src/setup/gitnexus-assets.mjs";
import { provisionProject } from "../../src/setup/provision.mjs";
import { fileURLToPath } from "node:url";
import "../fixtures/gitnexus-offline.mjs";

test("the offline GitNexus fixture serves the default checkout", async (t) => {
  const { target } = await fixture(t);
  const inventory = await installGitNexusAssets({ target });
  assert.deepEqual(inventory.agents.map(({ path: agentPath }) => agentPath), ["gitnexus-fixture.md"]);
  assert.deepEqual(inventory.skills, ["gitnexus-fixture"]);
});

const sourceRoot = fileURLToPath(new URL("../../", import.meta.url));

for (const mode of ["selected", "malformed user settings", "not selected", "dry run", "checkout failure", "hook conflict"]) {
  test(`provision GitNexus with ${mode}`, async (t) => {
    const { target, configDir, upstream } = await fixture(t);
    const legacyCommand = `node '${path.join(configDir, "hooks/gitnexus/gitnexus-hook.cjs")}'`;
    const otherHook = { type: "command", command: "true" };
    const legacyEntry = { matcher: "Grep|Glob|Bash", hooks: [{ type: "command", command: legacyCommand }, otherHook] };
    const userSettings = { hooks: { PreToolUse: [legacyEntry], PostToolUse: [legacyEntry] }, theme: "dark" };
    const userText = mode === "malformed user settings" ? "{" : JSON.stringify(userSettings);
    await fs.writeFile(path.join(configDir, "settings.json"), userText);
    const projectHook = path.join(target, ".claude/hooks/gitnexus/gitnexus-hook.cjs");
    const gitnexus = {
      configDir,
      checkout: async () => {
        if (["not selected", "dry run", "checkout failure"].includes(mode)) throw new Error("unexpected checkout");
        return path.dirname(upstream);
      }
    };
    const options = { sourceRoot, target, setupPipeline: "none", migrate: true,
      mcpServers: mode === "not selected" ? [] : ["gitnexus"], dryRun: mode === "dry run",
      testHooks: { gitnexus } };
    if (mode === "checkout failure") await assert.rejects(() => provisionProject(options), /unexpected checkout/);
    else if (mode === "hook conflict") {
      await provisionProject({ ...options, mcpServers: [] });
      await fs.mkdir(path.dirname(projectHook), { recursive: true });
      await fs.writeFile(projectHook, "custom hook");
      await assert.rejects(() => provisionProject({ ...options, migrate: false }), /legacy\/local Claude runtime surfaces/);
      await assert.rejects(() => installGitNexusAssets({ target, checkout: gitnexus.checkout }), /existing project asset differs/);
    } else await provisionProject(options);
    const check = (file) => fs.stat(file);
    const agent = path.join(target, ".claude/agents/gitnexus-reviewer.md");
    const legacy = path.join(configDir, "skills/gitnexus-old");
    const readSettings = async (file) => JSON.parse(await fs.readFile(file, "utf8"));
    const userFile = path.join(configDir, "settings.json");
    if (mode === "selected") {
      await provisionProject(options);
      assert.ok(await check(agent));
      await assert.rejects(check(legacy), { code: "ENOENT" });
      assert.ok(await check(path.join(target, ".claude/hooks/gitnexus/gitnexus-hook.cjs")));
      const settings = await readSettings(path.join(target, ".claude/settings.json"));
      assert.deepEqual(settings.hooks.PreToolUse.filter(({ matcher }) => matcher === "Grep|Glob|Bash").flatMap(({ hooks }) => hooks), [{
        type: "command", command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/gitnexus/gitnexus-hook.cjs"',
        timeout: 10, statusMessage: "Enriching with GitNexus graph context..."
      }]);
      assert.deepEqual(await readSettings(userFile), { ...userSettings, hooks: {
        ...userSettings.hooks, PreToolUse: [{ ...legacyEntry, hooks: [otherHook] }]
      } });
    } else {
      if (mode === "malformed user settings") {
        assert.ok(await check(projectHook));
      } else {
        await assert.rejects(check(agent), { code: "ENOENT" });
        assert.ok(await check(legacy));
        if (mode === "hook conflict") assert.equal(await fs.readFile(projectHook, "utf8"), "custom hook");
        else await assert.rejects(check(projectHook), { code: "ENOENT" });
      }
      assert.equal(await fs.readFile(userFile, "utf8"), userText);
    }
  });
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-gitnexus-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const target = path.join(root, "project");
  const configDir = path.join(root, "user-config");
  const upstream = path.join(root, "upstream", ".claude");
  async function put(base, relative, value = relative) {
    const file = path.join(base, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, value);
  }
  await put(upstream, "agents/gitnexus-reviewer.md");
  await put(upstream, "skills/gitnexus/gitnexus-pdg-query/SKILL.md");
  await put(upstream, "skills/gitnexus-work/scripts/helper.mjs");
  await put(configDir, "skills/gitnexus-old/SKILL.md");
  await put(configDir, "skills/other/SKILL.md");
  await put(configDir, "agents/gitnexus-reviewer.md");
  await put(target, ".claude/agents/local.md");
  const install = () => installGitNexusAssets({ target, checkout: async () => path.dirname(upstream) });
  return { target, configDir, upstream, put, install };
}

test("installs recursive project assets and removes only direct GitNexus user skills", async (t) => {
  const { target, configDir, install } = await fixture(t);
  await install();
  await install();
  await fs.symlink("other", path.join(configDir, "skills/gitnexus-link"));
  await removeGitNexusUserSkills(configDir);
  for (const file of ["agents/gitnexus-reviewer.md", "skills/gitnexus/gitnexus-pdg-query/SKILL.md", "skills/gitnexus-work/scripts/helper.mjs"]) {
    assert.equal(await fs.readFile(path.join(target, ".claude", file), "utf8"), file);
  }
  assert.equal(await fs.readFile(path.join(target, ".claude/agents/local.md"), "utf8"), ".claude/agents/local.md");
  assert.deepEqual(await fs.readdir(path.join(configDir, "skills")), ["other"]);
  assert.equal(await fs.readFile(path.join(configDir, "skills/other/SKILL.md"), "utf8"), "skills/other/SKILL.md");
  assert.deepEqual(await fs.readdir(path.join(configDir, "agents")), ["gitnexus-reviewer.md"]);
});

test("rejects project conflicts before copying or overwriting assets", async (t) => {
  const { target, configDir, put, install } = await fixture(t);
  const conflict = ".claude/skills/gitnexus-work/scripts/helper.mjs";
  await put(target, conflict, "custom");
  await assert.rejects(install, /existing project asset differs/);
  assert.equal(await fs.readFile(path.join(target, conflict), "utf8"), "custom");
  assert.deepEqual(await fs.readdir(path.join(target, ".claude/agents")), ["local.md"]);
  assert.ok(await fs.stat(path.join(configDir, "skills/gitnexus-old")));
});

test("rejects symlinked source and destination trees", async (t) => {
  const { target, configDir, upstream, install } = await fixture(t);
  await fs.symlink(path.join(configDir, "skills"), path.join(target, ".claude/skills"));
  await assert.rejects(install, /regular directory/);
  await fs.unlink(path.join(target, ".claude/skills"));
  await fs.symlink(path.join(configDir, "agents/gitnexus-reviewer.md"), path.join(upstream, "agents/link.md"));
  await assert.rejects(install, /regular file or directory/);
  assert.deepEqual(await fs.readdir(path.join(target, ".claude/agents")), ["local.md"]);
});
