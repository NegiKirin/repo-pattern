import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { provisionProject } from "../../src/setup/provision.mjs";

const sourceRoot = fileURLToPath(new URL("../../", import.meta.url));

function git(target, ...args) {
  return execFileSync("git", ["-c", "core.excludesFile=/dev/null", ...args], {
    cwd: target, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}

async function fixture(t, context) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-exclude-context-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, "repository");
  await fs.mkdir(root);
  git(root, "init", "-q");
  git(root, "config", "core.excludesFile", "/dev/null");
  let target;
  if (context === "linked worktree") {
    git(root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", "commit", "--allow-empty", "-qm", "fixture");
    target = path.join(directory, "linked");
    git(root, "worktree", "add", "--detach", target, "HEAD");
    assert((await fs.stat(path.join(target, ".git"))).isFile());
  } else {
    target = path.join(root, "packages", "app");
    await fs.mkdir(target, { recursive: true });
  }
  const exclude = path.resolve(target, git(target, "rev-parse", "--git-path", "info/exclude"));
  return { root, target, exclude };
}

function provision(target, options = {}) {
  return provisionProject({ sourceRoot, target, setupPipeline: "none", mcpServers: [], interactiveSetup: true, ...options });
}

for (const context of ["linked worktree", "nested target"]) {
  test(`${context}: provisioning resolves root-only excludes and preserves shared rules across reruns`, async (t) => {
    // protects=Git-resolved destination and root anchoring; fails_when=setup uses target/.git or prefixes patterns; no_claim=other ignore sources
    const { root, target, exclude } = await fixture(t, context);
    await fs.writeFile(exclude, "# user rule\n/user-output\n");
    await provision(target);
    const installed = await fs.readFile(exclude, "utf8");
    assert(installed.startsWith("# user rule\n/user-output\n"));
    assert.equal(installed.split("# BEGIN repo-pattern local excludes").length - 1, 1);
    assert.match(installed, /^\/AGENTS\.md$/m);
    assert.doesNotMatch(installed, /\/packages\/app\//);
    const checkout = context === "linked worktree" ? target : root;
    const nestedDirectory = context === "linked worktree" ? "nested" : "packages/app";
    const nestedPaths = [`${nestedDirectory}/AGENTS.md`, `${nestedDirectory}/.claude/instructions.md`];
    for (const relative of ["AGENTS.md", "docs/agents/readme.md", ...nestedPaths]) {
      await fs.mkdir(path.dirname(path.join(checkout, relative)), { recursive: true });
      await fs.writeFile(path.join(checkout, relative), "fixture");
    }
    assert.equal(git(checkout, "check-ignore", "--", "AGENTS.md", "docs/agents/readme.md"), "AGENTS.md\ndocs/agents/readme.md");
    const nested = spawnSync("git", ["-c", "core.excludesFile=/dev/null", "check-ignore", "--", ...nestedPaths], { cwd: checkout, encoding: "utf8" });
    assert.equal(nested.status, 1, nested.stderr);
    assert.equal(nested.stdout, "");
    const status = git(checkout, "status", "--porcelain", "--untracked-files=all");
    for (const relative of nestedPaths) assert(status.includes(`?? ${relative}`), status);
    if (context === "linked worktree") {
      assert.equal(exclude, path.resolve(root, git(root, "rev-parse", "--git-path", "info/exclude")));
      assert.equal(git(root, "check-ignore", "--no-index", "--", "AGENTS.md"), "AGENTS.md");
      await provision(root);
    }
    await provision(target);
    assert.equal(await fs.readFile(exclude, "utf8"), installed);
  });

  test(`${context}: later failures restore shared exclude bytes or absence`, async (t) => {
    // protects=rollback in nonstandard Git contexts; fails_when=failed setup leaves shared metadata changed; no_claim=concurrent external writers
    for (const before of ["# shared user rules\n/user-output\n", null]) {
      const { root, target, exclude } = await fixture(t, context);
      if (before === null) await fs.rm(exclude);
      else await fs.writeFile(exclude, before);
      await assert.rejects(provision(target, {
        onBeforeSuccessSummary: () => { throw new Error("context setup failure"); }
      }), /context setup failure/);
      const shared = path.resolve(root, git(root, "rev-parse", "--git-path", "info/exclude"));
      assert.equal(exclude, shared);
      if (before === null) await assert.rejects(fs.access(shared), { code: "ENOENT" });
      else assert.equal(await fs.readFile(shared, "utf8"), before);
    }
  });
}
