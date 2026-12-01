import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { installCommitMsgHook } from "../../src/setup/commit-msg-hook.mjs";

const contract = "protects=existing commit-msg hook composition; fails_when=hook contract, status, or cleanup order changes; no_claim=unsupported hook managers or server enforcement";

async function repo() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-compose-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  await fs.mkdir(path.join(root, ".claude"));
  await fs.writeFile(path.join(root, ".claude", "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ _repo_pattern_source: "generated-attribution-removal", _repo_pattern_attribution_mode: "off" }] } }));
  return root;
}

test("preserves executable hook and cleans trailer added by it", async () => {
  // protects=single existing-hook invocation and post-success cleanup; fails_when=bytes/mode/count or trailer cleanup changes; no_claim=linked worktree integration
  const root = await repo();
  const hook = path.join(root, ".git", "hooks", "commit-msg");
  await fs.writeFile(hook, "#!/bin/sh\nprintf '%s\\n' \"$0|$1|$PWD|$TEST_COMPOSE\" >> \"$PWD/invocation\"\nprintf '%s\\n' \"$2\"\nprintf 'hook-stderr\\n' >&2\nprintf 'Co-Authored-By: Claude Hook <noreply@anthropic.com>\\n' >> \"$1\"\n", { mode: 0o755 });
  const original = await fs.readFile(hook);
  const mode = (await fs.stat(hook)).mode & 0o7777;
  await installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") });
  const backup = await fs.readFile(path.join(root, ".git", "hooks", "commit-msg.repo-pattern-original"));
  assert.deepEqual(backup.subarray(0, original.length), original, contract);
  assert.equal((await fs.stat(path.join(root, ".git", "hooks", "commit-msg.repo-pattern-original"))).mode & 0o7777, mode, contract);
  const message = path.join(root, "message with spaces");
  await fs.writeFile(message, "Subject\n");
  const result = spawnSync(path.join(root, ".git", "hooks", "commit-msg"), [message, "extra arg with spaces"], { cwd: root, env: { ...process.env, TEST_COMPOSE: "yes" }, encoding: "utf8" });
  assert.equal(result.status, 0, contract);
  const invocation = await fs.readFile(path.join(root, "invocation"), "utf8");
  assert.equal(invocation.trimEnd().split("\n").length, 1, contract);
  assert.ok(invocation.endsWith(`|${message}|${root}|yes\n`), contract);
  assert.equal(result.stdout, "extra arg with spaces\n", contract);
  assert.equal(result.stderr, "hook-stderr\n", contract);
  assert.doesNotMatch(await fs.readFile(message, "utf8"), /Co-Authored-By: Claude Hook/, contract);
});

test("preserves rejection status and skips cleanup", async () => {
  // protects=existing-hook rejection precedence; fails_when=cleanup runs or status changes; no_claim=Git commit validation
  const root = await repo();
  const hook = path.join(root, ".git", "hooks", "commit-msg");
  await fs.writeFile(hook, "#!/bin/sh\nprintf 'Co-Authored-By: Claude Rejected <noreply@anthropic.com>\\n' >> \"$1\"\nexit 37\n", { mode: 0o755 });
  await installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") });
  const message = path.join(root, "message");
  await fs.writeFile(message, "Subject\n");
  const result = spawnSync(path.join(root, ".git", "hooks", "commit-msg"), [message], { cwd: root, stdio: "inherit" });
  assert.equal(result.status, 37, contract);
  assert.match(await fs.readFile(message, "utf8"), /Co-Authored-By: Claude Rejected/, contract);
});

test("invokes a real git commit hook with spaced arguments and preserves status", async () => {
  // protects=real Git commit composition, argv/env/cwd forwarding, and cleanup ordering; fails_when=Git bypasses the hook or launcher changes the hook contract; no_claim=server-side enforcement
  const root = await repo();
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: root });
  const hook = path.join(root, ".git", "hooks", "commit-msg");
  await fs.writeFile(hook, "#!/bin/sh\nprintf '%s|%s|%s|%s' \"$0\" \"$1\" \"$PWD\" \"$TEST_COMPOSE\" > \"$PWD/hook-observed\"\nprintf 'hook-stdout\\n'\nprintf 'hook-stderr\\n' >&2\nprintf 'Co-Authored-By: Claude Hook <noreply@anthropic.com>\\n' >> \"$1\"\n", { mode: 0o755 });
  await installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") });
  await fs.writeFile(path.join(root, "tracked file"), "content\n");
  execFileSync("git", ["add", "tracked file"] , { cwd: root });
  execFileSync("git", ["commit", "-m", "message with spaces"], { cwd: root, env: { ...process.env, TEST_COMPOSE: "yes" }, stdio: "pipe" });
  assert.match(await fs.readFile(path.join(root, "hook-observed"), "utf8"), /.commit-msg\.repo-pattern-original\.repo-pattern-run-\d+\|\.git\/COMMIT_EDITMSG\|.*\|yes/);
  assert.doesNotMatch(await fs.readFile(path.join(root, ".git", "COMMIT_EDITMSG"), "utf8"), /Co-Authored-By: Claude Hook/);
});

test("real commits clean across package types and relative spaced hooks paths", async () => {
  // protects=real Git execution independent of package type and relative spaced hooks paths; fails_when=commit fails or saved trailer survives; no_claim=other Node versions or platforms
  for (const type of ["module", "commonjs", null]) {
    const root = await repo();
    if (type) await fs.writeFile(path.join(root, "package.json"), JSON.stringify({ type }));
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
    execFileSync("git", ["config", "user.name", "Test User"], { cwd: root });
    execFileSync("git", ["config", "core.hooksPath", "hooks with spaces"], { cwd: root });
    await installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") });
    execFileSync("git", ["commit", "--allow-empty", "-qm", "Subject\nCo-Authored-By: Claude <noreply@anthropic.com>"], { cwd: root });
    const saved = execFileSync("git", ["log", "-1", "--format=%B"], { cwd: root, encoding: "utf8" });
    assert.match(saved, /Subject/, contract);
    assert.doesNotMatch(saved, /Co-Authored-By: Claude/, contract);
  }
});

test("rejecting original hook aborts a real commit without cleaning", async () => {
  // protects=real Git rejection and cleanup ordering; fails_when=commit succeeds or rejected message is cleaned; no_claim=Git preserving numeric hook exit status
  const root = await repo();
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: root });
  await fs.writeFile(path.join(root, ".git", "hooks", "commit-msg"), "#!/bin/sh\nprintf 'Co-Authored-By: Claude Rejected <noreply@anthropic.com>\\n' >> \"$1\"\nexit 37\n", { mode: 0o755 });
  await installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") });
  const result = spawnSync("git", ["commit", "--allow-empty", "-qm", "Subject"], { cwd: root, encoding: "utf8" });
  assert.notEqual(result.status, 0, contract);
  assert.equal(result.error, undefined, contract);
  assert.match(await fs.readFile(path.join(root, ".git", "COMMIT_EDITMSG"), "utf8"), /Co-Authored-By: Claude Rejected/, contract);
  assert.notEqual(spawnSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: root }).status, 0, contract);
});

test("direct launcher returns the wrapped hook status", async () => {
  // protects=launcher status propagation; fails_when=nonzero hook status is swallowed or cleanup runs first; no_claim=Git numeric status portability
  const root = await repo();
  const hook = path.join(root, ".git", "hooks", "commit-msg");
  await fs.writeFile(hook, "#!/bin/sh\nexit 37\n", { mode: 0o755 });
  await installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") });
  const message = path.join(root, "message with spaces");
  await fs.writeFile(message, "Subject\n");
  const result = spawnSync(hook, [message], { cwd: root, stdio: "pipe" });
  assert.equal(result.status, 37, contract);
});

test("upgraded v1 composes original hooks during real ESM commits", async () => {
  // protects=upgraded hook execution, cleanup order and rejection; fails_when=original runs twice, commit fails or rejection is lost; no_claim=other released v1 templates
  for (const status of [0, 37]) {
    const root = await repo();
    await fs.writeFile(path.join(root, "package.json"), '{"type":"module"}');
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
    execFileSync("git", ["config", "user.name", "Test User"], { cwd: root });
    const hooks = path.join(root, ".git", "hooks");
    const original = `#!/bin/sh\nprintf 'once\\n' >> "$PWD/invocation"\nprintf 'Co-Authored-By: Claude Hook <noreply@anthropic.com>\\n' >> "$1"\nexit ${status}\n`;
    const template = await fs.readFile(new URL("../fixtures/commit-msg-v1.txt", import.meta.url), "utf8");
    await fs.writeFile(path.join(hooks, "commit-msg"), template.replaceAll("__REPO_PATTERN_ORIGINAL_SHA256__", createHash("sha256").update(original).digest("hex")), { mode: 0o755 });
    await fs.writeFile(path.join(hooks, "commit-msg.repo-pattern-original"), `${original}\n# repo-pattern: original commit-msg v1\n`, { mode: 0o755 });
    assert.equal((await installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") })).status, "installed");
    const result = spawnSync("git", ["commit", "--allow-empty", "-qm", "Subject"], { cwd: root, encoding: "utf8" });
    assert.equal(result.error, undefined);
    assert.equal(await fs.readFile(path.join(root, "invocation"), "utf8"), "once\n");
    const message = await fs.readFile(path.join(root, ".git", "COMMIT_EDITMSG"), "utf8");
    if (status === 0) {
      assert.equal(result.status, 0, result.stderr);
      assert.doesNotMatch(execFileSync("git", ["log", "-1", "--format=%B"], { cwd: root, encoding: "utf8" }), /Co-Authored-By: Claude/);
    } else {
      assert.notEqual(result.status, 0);
      assert.match(message, /Co-Authored-By: Claude/);
      assert.equal(spawnSync(path.join(hooks, "commit-msg"), [path.join(root, ".git", "COMMIT_EDITMSG")], { cwd: root }).status, 37);
    }
  }
});

test("payload module preserves exports and handles argv boundaries", async () => {
  // protects=ES module payload API and missing-argv no-op behavior; fails_when=import changes exports or creates files without a message path; no_claim=installer publication
  const root = await repo();
  const message = path.join(root, "message");
  await fs.writeFile(message, "Subject\nCo-Authored-By: Claude <noreply@anthropic.com>\n");
  const payload = path.resolve(".claude.example/hooks/clean-commit-attribution.mjs");
  const before = await fs.readFile(message);
  const run = (argv) => spawnSync(process.execPath, ["--input-type=module", "-e", `process.argv = ${JSON.stringify(argv)}; const payload = await import(${JSON.stringify(payload)}); if (Object.keys(payload).sort().join(",") !== "cleanMessageFile,readManagedMode,removeClaudeCoAuthorLines,run") process.exit(2);`], { cwd: root, stdio: "pipe" });
  assert.equal(run(["node", message]).status, 0, contract);
  assert.equal(run(["node"]).status, 0, contract);
  assert.deepEqual(await fs.readFile(message), before, contract);
});

test("shared linked-worktree hook reads each worktree mode", async () => {
  // protects=worktree-local mode lookup through a shared hook; fails_when=one worktree uses another mode or cleanup is skipped; no_claim=all linked-worktree Git configurations
  const main = await repo();
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: main });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: main });
  await fs.writeFile(path.join(main, "tracked"), "tracked\n");
  execFileSync("git", ["add", "tracked"], { cwd: main });
  execFileSync("git", ["commit", "-qm", "initial"], { cwd: main });
  const linked = `${main} linked worktree`;
  execFileSync("git", ["worktree", "add", "-q", "-b", "linked-mode", linked], { cwd: main });
  const sharedHooks = path.join(main, ".git", "shared hooks");
  await fs.mkdir(sharedHooks);
  execFileSync("git", ["config", "core.hooksPath", sharedHooks], { cwd: main });
  await fs.rm(path.join(main, ".claude"), { recursive: true, force: true });
  await fs.mkdir(path.join(main, ".claude"));
  await fs.writeFile(path.join(main, ".claude", "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ _repo_pattern_source: "generated-attribution-removal", _repo_pattern_attribution_mode: "off" }] } }));
  await fs.rm(path.join(linked, ".claude"), { recursive: true, force: true });
  await fs.mkdir(path.join(linked, ".claude"));
  await fs.writeFile(path.join(linked, ".claude", "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ _repo_pattern_source: "generated-attribution-removal", _repo_pattern_attribution_mode: "on" }] } }));
  await installCommitMsgHook({ target: main, sourceRoot: path.resolve(".") });
  const hook = path.join(sharedHooks, "commit-msg");
  for (const [cwd, expected] of [[main, "Subject\n"], [linked, "Subject\nCo-Authored-By: Claude <noreply@anthropic.com>\n"]]) {
    const message = path.join(cwd, "message");
    await fs.writeFile(message, "Subject\nCo-Authored-By: Claude <noreply@anthropic.com>\n");
    const result = spawnSync(hook, [message], { cwd, stdio: "inherit" });
    assert.equal(result.status, 0, contract);
    assert.equal(await fs.readFile(message, "utf8"), expected, contract);
  }
});
