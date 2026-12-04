import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { provisionProject } from "../../src/setup/provision.mjs";
import { cleanupProject } from "../../src/cleanup.mjs";

const sourceRoot = fileURLToPath(new URL("../../", import.meta.url));
const block = `# BEGIN repo-pattern local excludes
# repo-pattern local runtime
/.repo-pattern/
/.repo-pattern-runtime/

# Coding agents: generated or project-local configuration
/CLAUDE.md
/AGENTS.md
/.claude/
/.mcp.json
/.gstack
/.playwright-mcp/
/.impeccable/
/docs/agents/
# END repo-pattern local excludes
`;

function git(target, ...args) {
  return execFileSync("git", ["-c", "core.excludesFile=/dev/null", ...args], {
    cwd: target, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]
  });
}

async function fixture(t, withGit = true) {
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-excludes-"));
  t.after(() => fs.rm(target, { recursive: true, force: true }));
  if (withGit) git(target, "init", "-q");
  return target;
}

function provision(target, options = {}) {
  return provisionProject({ sourceRoot, target, setupPipeline: "none", mcpServers: [], interactiveSetup: true, ...options });
}

test("provisioning installs all root-only local excludes and preserves them through reruns and cleanup", async (t) => {
  // protects=local excludes and preservation; fails_when=setup changes shared agent rules or duplicates its block; no_claim=linked worktrees
  const target = await fixture(t);
  const exclude = path.join(target, ".git", "info", "exclude");
  const prefix = "# user rules\n/custom\n/CLAUDE.md\n";
  await fs.writeFile(exclude, prefix);
  await fs.writeFile(path.join(target, ".gitignore"), "# user shared rules\nshared-output/\n");
  await provision(target);
  assert.equal(await fs.readFile(exclude, "utf8"), prefix + block);
  const shared = await fs.readFile(path.join(target, ".gitignore"), "utf8");
  assert(shared.startsWith("# user shared rules\nshared-output/\n"));
  assert.match(shared, /node_modules\//);
  for (const pattern of [".claude/", ".mcp.json", "CLAUDE.md", "AGENTS.md", ".repo-pattern-runtime/", ".gstack/", ".impeccable/"]) {
    assert(!shared.split("\n").includes(pattern), pattern);
  }
  for (const relative of ["AGENTS.md", ".gstack", "docs/agents/readme.md", ".repo-pattern-runtime/state"]) {
    await fs.mkdir(path.dirname(path.join(target, relative)), { recursive: true });
    await fs.writeFile(path.join(target, relative), "local");
    assert.equal(git(target, "check-ignore", "--", relative).trim(), relative);
  }
  await fs.mkdir(path.join(target, "nested", ".claude"), { recursive: true });
  await fs.writeFile(path.join(target, "nested", "AGENTS.md"), "shared");
  await fs.writeFile(path.join(target, "nested", ".claude", "instructions.md"), "shared");
  const status = git(target, "status", "--porcelain", "--untracked-files=all");
  assert.match(status, /nested\/AGENTS.md/);
  assert.match(status, /nested\/\.claude\/instructions.md/);
  await fs.writeFile(exclude, prefix + block.replace("/docs/agents/\n", "") + "# trailing user rule\n/tail\n");
  await provision(target);
  assert.equal(await fs.readFile(exclude, "utf8"), prefix + block + "# trailing user rule\n/tail\n");
  await cleanupProject({ sourceRoot, target, silent: true });
  assert.equal(await fs.readFile(exclude, "utf8"), prefix + block + "# trailing user rule\n/tail\n");
});

test("provisioning warns about tracked files and non-Git targets without changing tracking", async (t) => {
  // protects=warnings and tracking safety; fails_when=tracked changes become hidden or non-Git setup initializes Git; no_claim=interactive renderer
  const target = await fixture(t);
  await fs.writeFile(path.join(target, "AGENTS.md"), "tracked");
  git(target, "add", "AGENTS.md");
  const summaries = [];
  await provision(target, { interactiveSetup: false, output: { summary: (_title, rows) => summaries.push(rows) } });
  assert.match(JSON.stringify(summaries), /do not hide tracked changes: AGENTS.md/);
  assert.equal(git(target, "ls-files", "AGENTS.md").trim(), "AGENTS.md");
  const plain = await fixture(t, false);
  summaries.length = 0;
  await provision(plain, { interactiveSetup: false, output: { summary: (_title, rows) => summaries.push(rows) } });
  assert.match(JSON.stringify(summaries), /not a Git repository/);
  await assert.rejects(fs.access(path.join(plain, ".git")), { code: "ENOENT" });
  const shared = await fs.readFile(path.join(plain, ".gitignore"), "utf8");
  assert(!shared.includes(".claude/"));
  assert(!shared.includes(".mcp.json"));
});

test("exclude write failure precedes configuration generation and leaves existing rules intact", async (t) => {
  // protects=write failure safety; fails_when=agent configuration is created without excludes; no_claim=OS permission enforcement
  const target = await fixture(t);
  const exclude = path.join(target, ".git", "info", "exclude");
  await fs.rm(exclude);
  await fs.mkdir(exclude);
  await fs.writeFile(path.join(exclude, "user-rules"), "preserve");
  await assert.rejects(provision(target), /exclude|EISDIR/);
  assert.equal(await fs.readFile(path.join(exclude, "user-rules"), "utf8"), "preserve");
  await assert.rejects(fs.access(path.join(target, ".claude")), { code: "ENOENT" });
  await assert.rejects(fs.access(path.join(target, "CLAUDE.md")), { code: "ENOENT" });
});

test("provisioning refuses a symlinked exclude parent without touching external rules", async (t) => {
  // protects=Git metadata boundary; fails_when=setup follows info symlinks and overwrites external files; no_claim=hostile concurrent path replacement
  const target = await fixture(t);
  const external = await fixture(t, false);
  await fs.writeFile(path.join(external, "exclude"), "external rules\n");
  await fs.rm(path.join(target, ".git", "info"), { recursive: true });
  await fs.symlink(external, path.join(target, ".git", "info"));
  await assert.rejects(provision(target), /symlink/);
  assert.equal(await fs.readFile(path.join(external, "exclude"), "utf8"), "external rules\n");
  await assert.rejects(fs.access(path.join(target, ".claude")), { code: "ENOENT" });
});

test("reruns consolidate duplicate managed blocks without changing surrounding rules", async (t) => {
  // protects=single-block ownership; fails_when=reruns leave duplicate managed blocks; no_claim=malformed marker recovery
  const target = await fixture(t);
  const exclude = path.join(target, ".git", "info", "exclude");
  await fs.writeFile(exclude, "# before\n" + block + "# between\n" + block + "# after\n");
  await provision(target);
  assert.equal(await fs.readFile(exclude, "utf8"), "# before\n" + block + "# between\n# after\n");
});

test("Git setup previews preserve excludes and successful writes preserve permissions", async (t) => {
  // protects=preview and file permissions; fails_when=preview writes metadata or replacement broadens permissions; no_claim=ACL preservation
  const target = await fixture(t);
  const exclude = path.join(target, ".git", "info", "exclude");
  await fs.writeFile(exclude, "# private rules\n", { mode: 0o640 });
  await fs.chmod(exclude, 0o640);
  await provision(target, { dryRun: true });
  assert.equal(await fs.readFile(exclude, "utf8"), "# private rules\n");
  await assert.rejects(fs.access(path.join(target, ".claude")), { code: "ENOENT" });
  await provision(target);
  assert.equal((await fs.stat(exclude)).mode & 0o777, 0o640);
});

test("rollback preserves rules edited after provisioning started", async (t) => {
  // protects=external edits during setup; fails_when=rollback overwrites newer rules; no_claim=hostile concurrent rename races
  const target = await fixture(t);
  const exclude = path.join(target, ".git", "info", "exclude");
  await assert.rejects(provision(target, {
    onBeforeSuccessSummary: async () => {
      await fs.appendFile(exclude, "# concurrent user rule\n/user-output\n");
      throw new Error("late setup failure");
    }
  }), /Local Git excludes rollback failed: Git exclude file changed/);
  assert((await fs.readFile(exclude, "utf8")).endsWith("# concurrent user rule\n/user-output\n"));
});

test("later provisioning failures restore exclude contents or absence", async (t) => {
  // protects=exclude rollback through the full setup; fails_when=a late failure leaves modified rules; no_claim=concurrent external writers
  for (const before of ["# original rules\n/user\n", null]) {
    const target = await fixture(t);
    const exclude = path.join(target, ".git", "info", "exclude");
    if (before === null) await fs.rm(exclude);
    else await fs.writeFile(exclude, before);
    await assert.rejects(provision(target, {
      onBeforeSuccessSummary: () => { throw new Error("late setup failure"); }
    }), /late setup failure/);
    if (before === null) await assert.rejects(fs.access(exclude), { code: "ENOENT" });
    else assert.equal(await fs.readFile(exclude, "utf8"), before);
  }
});
