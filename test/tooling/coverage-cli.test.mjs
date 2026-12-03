import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const repoRoot = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const node = process.execPath;
const cliSource = path.join(repoRoot, "scripts", "check-diff-coverage.mjs");
const runnerSource = path.join(repoRoot, "scripts", "test-coverage.mjs");

function run(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, encoding: "utf8", timeout: 20000 });
  if (result.error) throw result.error;
  return result;
}

function runGit(args, cwd) {
  const result = run("git", args, cwd);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
}

async function makeFixture(root, name) {
  const repo = path.join(root, name);
  const scripts = path.join(repo, "scripts");
  const src = path.join(repo, "src");
  await fs.mkdir(src, { recursive: true });
  await fs.mkdir(scripts, { recursive: true });
  await fs.copyFile(cliSource, path.join(scripts, "check-diff-coverage.mjs"));
  const fixture = path.join(src, "fixture.mjs");
  await fs.writeFile(fixture, "export const answer = 42;\n");
  runGit(["init", "-q"], repo);
  runGit(["add", "src/fixture.mjs", "scripts/check-diff-coverage.mjs"], repo);
  runGit(["-c", "user.name=Self Check", "-c", "user.email=self-check@example.invalid", "commit", "-qm", "baseline"], repo);
  await fs.writeFile(fixture, "export const answer = 43;\n");
  const untracked = path.join(src, "new-fixture.mjs");
  await fs.writeFile(untracked, "export const newAnswer = 44;\n");
  const coverage = path.join(root, `${name}-coverage`);
  await fs.mkdir(coverage);
  const result = [fixture, untracked].map((file) => ({ url: `file://${file}`, functions: [{ ranges: [{ startOffset: 0, endOffset: 1000, count: 1 }] }] }));
  await fs.writeFile(path.join(coverage, "report.json"), JSON.stringify({ result }));
  return { repo, coverage, fixture, untracked };
}

async function runCoverageCliChecks() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-coverage-cli-"));
  try {
    // protects=coverage CLI includes modified and untracked production files; fails_when=untracked file omitted or valid fixture coverage rejected; no_claim=coverage quality outside the changed-file CLI.
    const successFixture = await makeFixture(root, "success");
    const success = run(node, ["scripts/check-diff-coverage.mjs", "HEAD"], successFixture.repo, { ...process.env, NODE_V8_COVERAGE: successFixture.coverage });
    assert.equal(success.status, 0, success.stderr);
    assert.match(success.stdout, /src\/new-fixture\.mjs/);
    assert.match(success.stdout, /src\/fixture\.mjs/);

    // protects=coverage CLI rejects changed production files with no report; fails_when=missing report succeeds; no_claim=helper predicates replace command failure.
    const missingFixture = await makeFixture(root, "missing");
    await fs.rm(path.join(missingFixture.coverage, "report.json"));
    const missing = run(node, ["scripts/check-diff-coverage.mjs", "HEAD"], missingFixture.repo, { ...process.env, NODE_V8_COVERAGE: missingFixture.coverage });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /Missing V8 coverage report/);

    // protects=coverage CLI exits nonzero below threshold; fails_when=uncovered fixture exits zero; no_claim=threshold policy outside this CLI.
    const thresholdFixture = await makeFixture(root, "threshold");
    await fs.writeFile(path.join(thresholdFixture.coverage, "report.json"), JSON.stringify({ result: [thresholdFixture.fixture, thresholdFixture.untracked].map((file) => ({ url: `file://${file}`, functions: [{ ranges: [{ startOffset: 0, endOffset: 1, count: 0 }] }] })) }));
    const threshold = run(node, ["scripts/check-diff-coverage.mjs", "HEAD"], thresholdFixture.repo, { ...process.env, NODE_V8_COVERAGE: thresholdFixture.coverage });
    assert.equal(threshold.status, 1, threshold.stderr);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }

  const runnerRoot = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-coverage-runner-"));
  try {
    await fs.mkdir(path.join(runnerRoot, "scripts"));
    await fs.copyFile(runnerSource, path.join(runnerRoot, "scripts", "test-coverage.mjs"));
    assert.match(await fs.readFile(path.join(runnerRoot, "scripts", "test-coverage.mjs"), "utf8"), /"--test", "--test-concurrency=4"/);
    const events = path.join(runnerRoot, "events.jsonl");
    await fs.writeFile(path.join(runnerRoot, "scripts", "lane.mjs"), `import fs from 'node:fs/promises'; import path from 'node:path'; const event={lane:process.env.RUNNER_LANE || path.basename(process.argv[1]), coverage:process.env.NODE_V8_COVERAGE, args:process.argv.slice(2)}; await fs.appendFile(process.env.RUNNER_EVENTS, JSON.stringify(event)+'\\n'); if(event.lane===process.env.RUNNER_FAIL_ON) process.exit(7);`);
    await fs.writeFile(path.join(runnerRoot, "fixture.test.mjs"), "import './scripts/lane.mjs';\n");
    const laneNames = ["fixture.test.mjs", "check-coverage.mjs", "check-diff-coverage.mjs"];
    for (const name of laneNames.slice(1)) await fs.writeFile(path.join(runnerRoot, "scripts", name), "import './lane.mjs';\n");
    const { NODE_TEST_CONTEXT, RUNNER_LANE, ...environment } = process.env;
    const runnerEnv = { ...environment, RUNNER_EVENTS: events, RUNNER_TEST_PATH: "fixture.test.mjs" };
    const runLanes = (failure) => run(node, ["scripts/test-coverage.mjs", "HEAD"], runnerRoot, { ...runnerEnv, RUNNER_FAIL_ON: failure });
    const assertCleanup = async (eventFile, expectedLanes, status, expectedStatus = 0) => {
      assert.equal(status.status, expectedStatus, status.stderr);
      const eventsRead = (await fs.readFile(eventFile, "utf8")).trim().split("\n").map(JSON.parse);
      assert.deepEqual(eventsRead.map(({ lane }) => lane), expectedLanes);
      assert.equal(new Set(eventsRead.map(({ coverage }) => coverage)).size, 1);
      const phases = ["test", "aggregate", "diff"].slice(0, expectedLanes.length);
      assert.deepEqual([...status.stderr.matchAll(/\[coverage\] (test|aggregate|diff): \d+ ms/g)].map((match) => match[1]), phases);
      for (const { coverage } of eventsRead) {
        assert(coverage);
        await assert.rejects(fs.access(coverage), { code: "ENOENT" });
      }
    };
    // protects=runner executes lanes in order and removes generated coverage after success; fails_when=order wrong or directory remains; no_claim=individual lane correctness.
    const success = runLanes("");
    await assertCleanup(events, laneNames, success);
    await fs.writeFile(events, "");
    // protects=runner forwards explicit base and defaults to HEAD only when absent; fails_when=branch coverage silently compares HEAD; no_claim=lane order assertions omit argument forwarding.
    for (const args of [[], ["fixture-base"]]) {
      await fs.writeFile(events, "");
      const forwarded = run(node, ["scripts/test-coverage.mjs", ...args], runnerRoot, { ...runnerEnv, RUNNER_FAIL_ON: "" });
      await assertCleanup(events, laneNames, forwarded);
      const recorded = (await fs.readFile(events, "utf8")).trim().split("\n").map(JSON.parse);
      assert.deepEqual(recorded.map(({ args: laneArgs }) => laneArgs), [[], [], [args[0] || "HEAD"]]);
    }
    await fs.writeFile(events, "");
    // protects=runner stops on first failed lane and cleans coverage; fails_when=later lane runs or temp directory remains; no_claim=success-path orchestration.
    for (const [index, lane] of laneNames.entries()) {
      await fs.writeFile(events, "");
      const failed = runLanes(lane);
      await assertCleanup(events, laneNames.slice(0, index + 1), failed, 1);
      assert.notEqual(failed.status, 0, failed.stderr);
    }
  } finally {
    await fs.rm(runnerRoot, { recursive: true, force: true });
  }
}

test("coverage CLI and runner checks", async () => {
  // protects=coverage file discovery, missing reports, thresholds, lane order, base forwarding, and cleanup; fails_when=coverage or runner contracts regress; no_claim=coverage policy beyond these scripts.
  await runCoverageCliChecks();
});
