import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "repo-pattern-gitnexus-offline-"));
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));
for (const file of [".claude/agents/gitnexus-fixture.md", ".claude/skills/gitnexus-fixture/SKILL.md",
  ...["gitnexus-hook.cjs", "hook-lock.cjs", "hook-db-lock-probe.cjs", "registry-query.cjs", "resolve-analyze-cmd.cjs", "win-rm-list-json.ps1"]
    .map((name) => `gitnexus/hooks/claude/${name}`)]) {
  fs.mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), "// GitNexus fixture\n");
}
for (const args of [["init", "-qb", "main"], ["add", "-f", ".claude", "gitnexus"],
  ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture"], ["tag", "v1.6.12"]]) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}
// Spoof only the revision read for a clone of this test's synthetic release.
// The real Git command handles every other operation, including other repos.
const hostGit = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim();
assert.ok(hostGit);
const bin = path.join(root, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh
if [ "$*" = 'rev-parse HEAD' ] && [ "\${PWD##*/}" = hook-release ] &&
  [ "$("$REPO_PATTERN_FIXTURE_GIT" config --get remote.origin.url)" = 'https://github.com/abhigyanpatwari/GitNexus.git' ] &&
  [ "$("$REPO_PATTERN_FIXTURE_GIT" rev-parse HEAD)" = "$REPO_PATTERN_FIXTURE_REVISION" ] &&
  [ -z "$REPO_PATTERN_TEST_WRONG_HOOK_REVISION" ]; then
  printf '%s\\n' c4ecf398de637cf779ab2238e69958cfd5d601ce
else
  exec "$REPO_PATTERN_FIXTURE_GIT" "$@"
fi
`, { mode: 0o755 });
const configIndex = Number(process.env.GIT_CONFIG_COUNT || 0);
Object.assign(process.env, {
  PATH: `${bin}${path.delimiter}${process.env.PATH}`,
  REPO_PATTERN_FIXTURE_GIT: hostGit,
  REPO_PATTERN_FIXTURE_REVISION: spawnSync(hostGit, ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim(),
  GIT_CONFIG_COUNT: String(configIndex + 1),
  [`GIT_CONFIG_KEY_${configIndex}`]: `url.file://${root}.insteadOf`,
  [`GIT_CONFIG_VALUE_${configIndex}`]: "https://github.com/abhigyanpatwari/GitNexus.git",
  CLAUDE_CONFIG_DIR: path.join(root, "user-config")
});
