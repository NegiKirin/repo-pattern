import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { installCommitMsgHook, resolveEffectiveHooks, COMMIT_MSG_MARKER, ORIGINAL_HOOK_MARKER } from "../../src/setup/commit-msg-hook.mjs";

const contract = "protects=effective Git hooks ownership and existing-hook preservation; fails_when=unsafe paths or unknown arrangements are overwritten; no_claim=all third-party hook-manager formats";

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-installer-"));
  await fs.mkdir(path.join(root, ".git", "hooks"), { recursive: true });
  await fs.writeFile(path.join(root, ".git", "config"), "[core]\n\trepositoryformatversion = 0\n\tbare = false\n");
  await import("node:child_process").then(({ execFileSync }) => execFileSync("git", ["init", "-q"], { cwd: root }));
  return root;
}

test("resolves standard, relative, and spaced hooks paths", async () => {
  // protects=Git-discovered effective hook path; fails_when=caller cwd or spaces select wrong path; no_claim=linked-worktree runtime composition
  const root = await fixture();
  const result = await resolveEffectiveHooks({ target: root });
  assert.equal(result.status, "ready", contract);
  assert.equal(path.basename(result.hooksDir), "hooks", contract);

  const relative = path.join(root, "hooks with spaces");
  await fs.mkdir(relative);
  const config = await fs.readFile(path.join(root, ".git", "config"), "utf8");
  await fs.writeFile(path.join(root, ".git", "config"), `${config}[core]\n\thooksPath = hooks with spaces\n`);
  const relativeResult = await resolveEffectiveHooks({ target: root });
  assert.equal(relativeResult.status, "ready", contract);
  assert.equal(relativeResult.hooksDir, relative, contract);
});

test("skips non-Git targets and refuses unproven hooks paths", async () => {
  // protects=non-Git skip and administrative boundary; fails_when=installer initializes or writes outside ownership; no_claim=global Git configuration
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-nongit-"));
  assert.deepEqual(await resolveEffectiveHooks({ target: root }), { status: "skipped", reason: "target is not a Git worktree" }, contract);
  const external = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-external-"));
  const fake = await fixture();
  const result = await resolveEffectiveHooks({ target: fake, gitRunner: (target, args) => {
    if (args[0] === "rev-parse" && args[1] === "--show-toplevel") return fake;
    if (args[1] === "--git-path") return external;
    if (args[1] === "--git-common-dir") return path.join(fake, ".git");
    return null;
  }});
  assert.equal(result.status, "conflict", contract);
});

test("dry-run does not create an absent hooks directory", async () => {
  // protects=dry-run side-effect freedom; fails_when=hooks directory or files are created; no_claim=setup transaction rollback
  const root = await fixture();
  const hooksDir = path.join(root, ".git", "new-hooks");
  await fs.writeFile(path.join(root, ".git", "config"), "[core]\n\thooksPath = new-hooks\n");
  const result = await installCommitMsgHook({ target: root, sourceRoot: path.resolve("."), dryRun: true });
  assert.equal(result.status, "dry-run", contract);
  await assert.rejects(() => fs.stat(hooksDir), { code: "ENOENT" }, contract);
});

test("installs and reruns without nesting managed pairs", async () => {
  // protects=marker ownership and idempotence; fails_when=backup duplicates or wrapper nesting occurs; no_claim=setup integration
  const root = await fixture();
  const sourceRoot = path.resolve(".");
  const first = await installCommitMsgHook({ target: root, sourceRoot });
  assert.equal(first.status, "installed", contract);
  const wrapper = await fs.readFile(path.join(root, ".git", "hooks", "commit-msg"), "utf8");
  assert.match(wrapper, new RegExp(COMMIT_MSG_MARKER), contract);
  const second = await installCommitMsgHook({ target: root, sourceRoot });
  assert.equal(second.status, "managed", contract);
  assert.equal((await fs.readdir(path.join(root, ".git", "hooks"))).filter((name) => name.includes("repo-pattern-original")).length, 1, contract);
  assert.equal(ORIGINAL_HOOK_MARKER.startsWith("# repo-pattern:"), true, contract);
});

test("preserves nonexecutable hooks and unknown backups", async () => {
  // protects=conflict preservation; fails_when=nonexecutable or unknown hook state is changed; no_claim=hook manager interoperability
  const root = await fixture();
  const hook = path.join(root, ".git", "hooks", "commit-msg");
  await fs.writeFile(hook, "#!/bin/sh\nexit 0\n", { mode: 0o644 });
  const sourceRoot = path.resolve(".");
  const result = await installCommitMsgHook({ target: root, sourceRoot });
  assert.equal(result.status, "conflict", contract);
  assert.equal((await fs.stat(hook)).mode & 0o111, 0, contract);
  await fs.writeFile(path.join(root, ".git", "hooks", "commit-msg.repo-pattern-original"), "unknown");
  assert.equal((await installCommitMsgHook({ target: root, sourceRoot })).status, "conflict", contract);
});

test("refuses mutated managed wrapper and backup", async () => {
  // protects=managed-pair ownership fingerprints; fails_when=marker-preserving mutation is accepted or overwritten; no_claim=recovery automation
  for (const file of ["commit-msg", "commit-msg.repo-pattern-original", "commit-msg.repo-pattern.mjs"]) {
    const root = await fixture();
    const sourceRoot = path.resolve(".");
    await installCommitMsgHook({ target: root, sourceRoot });
    const target = path.join(root, ".git", "hooks", file);
    const before = await fs.readFile(target);
    await fs.writeFile(target, Buffer.concat([before, Buffer.from("mutation")]))
    const result = await installCommitMsgHook({ target: root, sourceRoot });
    assert.equal(result.status, "conflict", contract);
    assert.deepEqual(await fs.readFile(target), Buffer.concat([before, Buffer.from("mutation")]), contract);
  }
});

test("rejects marker-only legacy lookalikes and missing-backup states", async () => {
  // protects=unverified legacy byte preservation; fails_when=marker-only files are migrated or reported managed; no_claim=verified released-v1 upgrade
  const root = await fixture();
  const hooks = path.join(root, ".git", "hooks");
  const legacyBackup = Buffer.from("#!/bin/sh\nexit 0\n\n# repo-pattern: original commit-msg v1\n");
  const legacyWrapper = Buffer.from("#!/bin/sh\n# repo-pattern: managed commit-msg v1\n");
  await fs.writeFile(path.join(hooks, "commit-msg.repo-pattern-original"), legacyBackup, { mode: 0o755 });
  await fs.writeFile(path.join(hooks, "commit-msg"), legacyWrapper, { mode: 0o755 });
  const result = await installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") });
  assert.equal(result.status, "conflict", contract);
  assert.deepEqual(await fs.readFile(path.join(hooks, "commit-msg.repo-pattern-original")), legacyBackup, contract);
  assert.deepEqual(await fs.readFile(path.join(hooks, "commit-msg")), legacyWrapper, contract);
  await fs.writeFile(path.join(hooks, "commit-msg"), Buffer.concat([legacyWrapper, Buffer.from("mutation")]), { mode: 0o755 });
  assert.equal((await installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") })).status, "conflict", contract);
  await fs.rm(path.join(hooks, "commit-msg.repo-pattern-original"));
  assert.equal((await installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") })).status, "conflict", contract);
});

test("does not claim collisions, symlinks, nonregular files, or orphaned state", async () => {
  // protects=publication collision and unsafe filesystem-state refusal; fails_when=existing paths or partial pairs are replaced; no_claim=repair of user state
  for (const state of ["payload", "backup", "orphan", "partial"]) {
    const root = await fixture();
    const hooks = path.join(root, ".git", "hooks");
    if (state === "payload") await fs.writeFile(path.join(hooks, "commit-msg.repo-pattern.mjs"), "collision", { mode: 0o644 });
    if (state === "backup") await fs.writeFile(path.join(hooks, "commit-msg.repo-pattern-original"), "collision", { mode: 0o755 });
    if (state === "orphan") await fs.writeFile(path.join(hooks, "commit-msg"), "# repo-pattern: managed commit-msg v2", { mode: 0o755 });
    if (state === "partial") await fs.writeFile(path.join(hooks, "commit-msg.repo-pattern-original"), "partial", { mode: 0o755 });
    const before = await Promise.all((await fs.readdir(hooks)).map(async (name) => [name, await fs.readFile(path.join(hooks, name))]));
    const result = await installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") });
    assert.equal(result.status, "conflict", contract);
    for (const [name, bytes] of before) assert.deepEqual(await fs.readFile(path.join(hooks, name)), bytes, contract);
  }
  const root = await fixture();
  const hooks = path.join(root, ".git", "hooks");
  await fs.symlink("/tmp", path.join(hooks, "commit-msg"));
  await assert.rejects(() => installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") }), /must not be a symlink/, contract);
  const payloadRoot = await fixture();
  const payloadHooks = path.join(payloadRoot, ".git", "hooks");
  await fs.symlink("/tmp", path.join(payloadHooks, "commit-msg.repo-pattern.mjs"));
  await assert.rejects(() => installCommitMsgHook({ target: payloadRoot, sourceRoot: path.resolve(".") }), /must not be a symlink/, contract);
  const directoryRoot = await fixture();
  const directoryHooks = path.join(directoryRoot, ".git", "hooks");
  await fs.mkdir(path.join(directoryHooks, "commit-msg.repo-pattern.mjs"));
  assert.equal((await installCommitMsgHook({ target: directoryRoot, sourceRoot: path.resolve(".") })).status, "conflict", contract);
});

test("rolls back each staging and publication failure while preserving an original hook", async () => {
  // protects=complete publication rollback and hooks-directory preservation; fails_when=any staged write/chmod/rename failure leaves files or changes bytes/modes; no_claim=crash recovery
  for (const original of [false, true]) for (const phase of ["writeFile-1", "writeFile-2", "writeFile-3", "chmod-1", "chmod-2", "chmod-3", "rename-1", "rename-2", "rename-3"]) {
    const root = await fixture();
    const hooks = path.join(root, ".git", "hooks");
    const existing = path.join(hooks, "commit-msg");
    if (original) await fs.writeFile(existing, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    await fs.writeFile(path.join(hooks, "unrelated"), "keep", { mode: 0o640 });
    const before = await Promise.all((await fs.readdir(hooks)).map(async (name) => [name, await fs.readFile(path.join(hooks, name)), (await fs.stat(path.join(hooks, name))).mode & 0o7777]));
    let writes = 0;
    let chmods = 0;
    let renames = 0;
    const fsOps = { ...fs, open: async (...args) => {
      const handle = await fs.open(...args);
      return {
        writeFile: async (...writeArgs) => { if (phase.startsWith("writeFile-") && ++writes === Number(phase.slice(-1))) throw new Error("injected writeFile failure"); return handle.writeFile(...writeArgs); },
        chmod: async (...chmodArgs) => { if (phase.startsWith("chmod-") && ++chmods === Number(phase.slice(-1))) throw new Error("injected chmod failure"); return handle.chmod(...chmodArgs); },
        close: handle.close.bind(handle)
      };
    }, rename: async (...args) => { if (phase.startsWith("rename-") && ++renames === Number(phase.slice(-1))) throw new Error("injected rename failure"); return fs.rename(...args); } };
    await assert.rejects(() => installCommitMsgHook({ target: root, sourceRoot: path.resolve("."), fsOps }), /Cannot install|injected/, contract);
    assert.deepEqual((await fs.readdir(hooks)).sort(), before.map(([name]) => name).sort(), contract);
    for (const [name, bytes, mode] of before) { assert.deepEqual(await fs.readFile(path.join(hooks, name)), bytes, contract); assert.equal((await fs.stat(path.join(hooks, name))).mode & 0o7777, mode, contract); }
  }
});

test("removes a newly created hooks directory after publication failure", async () => {
  // protects=missing-hooks-directory rollback; fails_when=failed setup leaves an empty directory or temporary files; no_claim=pre-existing directory cleanup
  const root = await fixture();
  const hooks = path.join(root, ".git", "new hooks");
  await fs.writeFile(path.join(root, ".git", "config"), "[core]\n\thooksPath = new hooks\n");
  const fsOps = { ...fs, rename: async () => { throw new Error("injected rename failure"); } };
  await assert.rejects(() => installCommitMsgHook({ target: root, sourceRoot: path.resolve("."), fsOps }), /Cannot install|injected/, contract);
  await assert.rejects(() => fs.stat(hooks), { code: "ENOENT" }, contract);
});

test("refuses a destination collision created during publication", async () => {
  // protects=exclusive destination claims; fails_when=publication overwrites a concurrent payload collision; no_claim=distributed locking
  const root = await fixture();
  const hooks = path.join(root, ".git", "hooks");
  let injected = false;
  const fsOps = { ...fs, open: async (...args) => {
    if (args[1] === "wx" && args[0].endsWith("commit-msg.repo-pattern.mjs") && !injected) {
      injected = true;
      await fs.writeFile(args[0], "collision", { mode: 0o644 });
    }
    return fs.open(...args);
  } };
  await assert.rejects(() => installCommitMsgHook({ target: root, sourceRoot: path.resolve("."), fsOps }), /Cannot install|EEXIST/, contract);
  assert.equal(await fs.readFile(path.join(hooks, "commit-msg.repo-pattern.mjs"), "utf8"), "collision", contract);
});

async function legacyFixture(original = "#!/bin/sh\nexit 0\n") {
  const root = await fixture();
  const hooks = path.join(root, ".git", "hooks");
  const template = await fs.readFile(new URL("../fixtures/commit-msg-v1.txt", import.meta.url), "utf8");
  assert.equal(createHash("sha256").update(template).digest("hex"), "6623faca9d5f1175456cd5cf9a6dcfa5cbd73ac5a0737e1c7b2283bbf7046840");
  const hash = createHash("sha256").update(original).digest("hex");
  await fs.writeFile(path.join(hooks, "commit-msg"), template.replaceAll("__REPO_PATTERN_ORIGINAL_SHA256__", hash), { mode: 0o755 });
  await fs.writeFile(path.join(hooks, "commit-msg.repo-pattern-original"), `${original}\n${ORIGINAL_HOOK_MARKER}\n`, { mode: 0o754 });
  return { root, hooks };
}

async function hookState(hooks) {
  return Promise.all((await fs.readdir(hooks)).sort().map(async (name) => [name, await fs.readFile(path.join(hooks, name)), (await fs.stat(path.join(hooks, name))).mode & 0o7777]));
}

test("upgrades exact released v1 without rewriting its original backup", async () => {
  // protects=verified upgrade, backup preservation, dry-run and rerun; fails_when=v1 warns or backup bytes/mode change; no_claim=unknown legacy releases
  for (const original of ["", "#!/bin/sh\nexit 0\n"]) {
    const { root, hooks } = await legacyFixture(original);
    const before = await hookState(hooks);
    assert.equal((await installCommitMsgHook({ target: root, sourceRoot: path.resolve("."), dryRun: true })).status, "dry-run");
    assert.deepEqual(await hookState(hooks), before);
    assert.equal((await installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") })).status, "installed");
    const after = await hookState(hooks);
    assert.deepEqual(after.find(([name]) => name === "commit-msg.repo-pattern-original"), before.find(([name]) => name === "commit-msg.repo-pattern-original"));
    assert.match((await fs.readFile(path.join(hooks, "commit-msg"), "utf8")), /managed commit-msg v2/);
    assert.equal((await installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") })).status, "managed");
    assert.deepEqual(await hookState(hooks), after);
  }
});

test("refuses altered or incomplete released-v1 installations unchanged", async () => {
  // protects=full-byte legacy ownership validation; fails_when=modified or colliding v1 files are replaced; no_claim=concurrent external edits
  for (const state of ["wrapper", "backup", "hash", "suffix", "missing", "payload", "nonexecutable"]) {
    const { root, hooks } = await legacyFixture();
    const wrapper = path.join(hooks, "commit-msg");
    const backup = path.join(hooks, "commit-msg.repo-pattern-original");
    if (state === "wrapper") await fs.appendFile(wrapper, "\n// changed\n");
    if (state === "backup") await fs.writeFile(backup, `changed\n${ORIGINAL_HOOK_MARKER}\n`);
    if (state === "hash") await fs.writeFile(wrapper, (await fs.readFile(wrapper, "utf8")).replace(/sha256: [a-f0-9]{64}/, `sha256: ${"0".repeat(64)}`));
    if (state === "suffix") await fs.appendFile(backup, "\n");
    if (state === "missing") await fs.rm(backup);
    if (state === "payload") await fs.writeFile(path.join(hooks, "commit-msg.repo-pattern.mjs"), "keep");
    if (state === "nonexecutable") await fs.chmod(wrapper, 0o644);
    const before = await hookState(hooks);
    assert.equal((await installCommitMsgHook({ target: root, sourceRoot: path.resolve(".") })).status, "conflict", state);
    assert.deepEqual(await hookState(hooks), before, state);
  }
});

test("rolls back every legacy upgrade staging and publication failure", async () => {
  // protects=v1 pair and unrelated files across upgrade failures; fails_when=write/chmod/claim/rename leaves payload or changes old files; no_claim=process crash recovery
  for (const phase of ["writeFile-1", "writeFile-2", "chmod-1", "chmod-2", "claim", "rename-1", "rename-2"]) {
    const { root, hooks } = await legacyFixture();
    const before = await hookState(hooks);
    let writes = 0, chmods = 0, renames = 0;
    const fsOps = { ...fs, open: async (...args) => {
      if (phase === "claim" && args[0] === path.join(hooks, "commit-msg.repo-pattern.mjs")) throw new Error("injected claim failure");
      const handle = await fs.open(...args);
      return {
        writeFile: async (...values) => { if (phase === `writeFile-${++writes}`) throw new Error("injected write failure"); return handle.writeFile(...values); },
        chmod: async (...values) => { if (phase === `chmod-${++chmods}`) throw new Error("injected chmod failure"); return handle.chmod(...values); },
        close: handle.close.bind(handle)
      };
    }, rename: async (...args) => { if (phase === `rename-${++renames}`) throw new Error("injected rename failure"); return fs.rename(...args); } };
    await assert.rejects(() => installCommitMsgHook({ target: root, sourceRoot: path.resolve("."), fsOps }), /injected/, phase);
    assert.deepEqual(await hookState(hooks), before, phase);
  }
});

test("publishes v2 files with stable modes and remains idempotent", async () => {
  // protects=v2 payload bytes, executable modes, and idempotence; fails_when=publication drifts or duplicates files; no_claim=third-party hook managers
  const root = await fixture();
  const sourceRoot = path.resolve(".");
  const first = await installCommitMsgHook({ target: root, sourceRoot });
  assert.equal(first.status, "installed", contract);
  const hooks = path.join(root, ".git", "hooks");
  const names = ["commit-msg", "commit-msg.repo-pattern-original", "commit-msg.repo-pattern.mjs"];
  const firstState = await Promise.all(names.map(async (name) => [name, await fs.readFile(path.join(hooks, name)), (await fs.stat(path.join(hooks, name))).mode & 0o7777]));
  assert.equal(firstState[0][2], 0o755, contract);
  assert.equal(firstState[1][2] & 0o111, 0o111, contract);
  assert.match(firstState[0][1].toString(), /repo-pattern: managed commit-msg v2/, contract);
  assert.match(firstState[1][1].toString(), /repo-pattern: original commit-msg v1/, contract);
  assert.match(firstState[2][1].toString(), /repo-pattern: managed commit-msg payload v2/, contract);
  const second = await installCommitMsgHook({ target: root, sourceRoot });
  assert.equal(second.status, "managed", contract);
  const secondState = await Promise.all(names.map(async (name) => [await fs.readFile(path.join(hooks, name)), (await fs.stat(path.join(hooks, name))).mode & 0o7777]));
  assert.deepEqual(secondState.map(([bytes]) => bytes), firstState.map(([, bytes]) => bytes), contract);
  assert.deepEqual(secondState.map(([, mode]) => mode), firstState.map(([, , mode]) => mode), contract);
});
