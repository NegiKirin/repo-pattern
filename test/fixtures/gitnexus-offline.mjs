import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "repo-pattern-gitnexus-offline-"));
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));
for (const file of [".claude/agents/gitnexus-fixture.md", ".claude/skills/gitnexus-fixture/SKILL.md"]) {
  fs.mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), "GitNexus fixture\n");
}
for (const args of [["init", "-qb", "main"], ["add", "-f", ".claude"],
  ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture"]]) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}
const configIndex = Number(process.env.GIT_CONFIG_COUNT || 0);
Object.assign(process.env, {
  GIT_CONFIG_COUNT: String(configIndex + 1),
  [`GIT_CONFIG_KEY_${configIndex}`]: `url.file://${root}.insteadOf`,
  [`GIT_CONFIG_VALUE_${configIndex}`]: "https://github.com/abhigyanpatwari/GitNexus.git",
  CLAUDE_CONFIG_DIR: path.join(root, "user-config")
});
