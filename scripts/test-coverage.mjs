import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

async function run(phase, command, args, environment) {
  const started = performance.now();
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(command, args, { stdio: "inherit", env: environment });
      child.on("error", reject);
      child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`${command} ${args.join(" ")} exited ${code}`)));
    });
  } finally {
    console.error(`[coverage] ${phase}: ${Math.round(performance.now() - started)} ms`);
  }
}

const coverageDirectory = await mkdtemp(path.join(os.tmpdir(), "repo-pattern-v8-"));
try {
  const testArgs = ["--test", "--test-concurrency=4", process.env.RUNNER_TEST_PATH || "test/*/*.test.mjs"];
  if (!process.env.RUNNER_TEST_PATH) testArgs.unshift("--import", "./test/fixtures/gitnexus-offline.mjs");
  await run("test", process.execPath, testArgs, { ...process.env, NODE_V8_COVERAGE: coverageDirectory });
  await run("aggregate", process.execPath, ["scripts/check-coverage.mjs"], { ...process.env, NODE_V8_COVERAGE: coverageDirectory, RUNNER_LANE: "check-coverage.mjs" });
  await run("diff", process.execPath, ["scripts/check-diff-coverage.mjs", process.argv[2] || "HEAD"], { ...process.env, NODE_V8_COVERAGE: coverageDirectory, RUNNER_LANE: "check-diff-coverage.mjs" });
} finally {
  await rm(coverageDirectory, { recursive: true, force: true });
}
