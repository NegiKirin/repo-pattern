import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkEccCoverage, summarizeEccCoverage, v8Fixture } from "../../scripts/check-coverage.mjs";
import { checkModuleLimits } from "../../scripts/check-module-limits.mjs";

let fixtureFunctionId = 0;

function functionRange(startOffset, endOffset, count, blocks = []) {
  return { functionName: `fixture-${fixtureFunctionId++}`, isBlockCoverage: blocks.length > 0, ranges: [{ startOffset, endOffset, count }, ...blocks] };
}

async function coverageFixture(name, functions, { spaced = false, extraScoped = false } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-coverage-"));
  const lib = path.join(root, "src", "ecc");
  const bin = path.join(root, "bin");
  const coverage = path.join(root, "coverage");
  const file = path.join(lib, spaced ? "ecc-fixture space.mjs" : "ecc-fixture.mjs");
  await Promise.all([fs.mkdir(lib, { recursive: true }), fs.mkdir(bin), fs.mkdir(coverage, { recursive: true })]);
  await fs.writeFile(file, "one\ntwo\nthree\nfour\nfive\n", "utf8");
  if (extraScoped) await fs.writeFile(path.join(lib, "ecc-unreported.mjs"), "unreported\n", "utf8");
  await fs.writeFile(path.join(coverage, "coverage.json"), v8Fixture(file, functions), "utf8");
  return { root, coverage, file };
}

async function rejectsCoverage(name, functions, error) {
  const fixture = await coverageFixture(name, functions);
  try {
    await assert.rejects(() => checkEccCoverage({ coverageDirectory: fixture.coverage, projectRoot: fixture.root, report: false }), error);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
}

async function runQualityGateChecks() {
  await checkModuleLimits();
  const passing = await coverageFixture("passing", [
    functionRange(0, 3, 1), functionRange(4, 7, 1), functionRange(8, 13, 1), functionRange(14, 18, 1),
    functionRange(19, 23, 0, [{ startOffset: 19, endOffset: 22, count: 1, isBlockCoverage: true }])
  ]);
  try {
    await checkEccCoverage({ coverageDirectory: passing.coverage, projectRoot: passing.root, report: false });
  } finally {
    await fs.rm(passing.root, { recursive: true, force: true });
  }
  await rejectsCoverage("function", [
    functionRange(0, 3, 1), functionRange(4, 7, 1), functionRange(8, 13, 0), functionRange(14, 18, 0), functionRange(19, 23, 0)
  ], /function/);
  await rejectsCoverage("branch", [
    functionRange(0, 23, 1, [
      { startOffset: 0, endOffset: 3, count: 1, isBlockCoverage: true },
      { startOffset: 4, endOffset: 7, count: 1, isBlockCoverage: true },
      { startOffset: 8, endOffset: 13, count: 1, isBlockCoverage: true },
      { startOffset: 14, endOffset: 18, count: 0, isBlockCoverage: true }
    ])
  ], /branch/);
  const missing = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-coverage-missing-"));
  try {
    await assert.rejects(() => checkEccCoverage({ coverageDirectory: missing, projectRoot: missing }), /no scoped V8 report/);
  } finally {
    await fs.rm(missing, { recursive: true, force: true });
  }
  const unreported = await coverageFixture("unreported", [functionRange(0, 23, 1)], { extraScoped: true });
  try {
    await assert.rejects(() => checkEccCoverage({ coverageDirectory: unreported.coverage, projectRoot: unreported.root, report: false }), /missing V8 report/);
  } finally {
    await fs.rm(unreported.root, { recursive: true, force: true });
  }
  const spaced = await coverageFixture("spaces", [functionRange(0, 23, 1)], { spaced: true });
  try {
    await checkEccCoverage({ coverageDirectory: spaced.coverage, projectRoot: spaced.root, report: false });
  } finally {
    await fs.rm(spaced.root, { recursive: true, force: true });
  }
}

test("quality gates checks", async () => {
  // protects=module limits and ECC line, function, branch, missing-report, scope, and path handling; fails_when=quality gate accepts invalid coverage or leaves fixtures; no_claim=live coverage generation.
  await runQualityGateChecks();
});

test("merges differently partitioned process ranges without retaining false uncovered blocks", async () => {
  const fixture = await coverageFixture("partitioned-reports", [{
    functionName: "fixture", isBlockCoverage: true,
    ranges: [{ startOffset: 0, endOffset: 23, count: 1 }, { startOffset: 4, endOffset: 7, count: 0 }, { startOffset: 19, endOffset: 22, count: 0 }]
  }]);
  try {
    await fs.writeFile(path.join(fixture.coverage, "second.json"), v8Fixture(fixture.file, [{
      functionName: "fixture", isBlockCoverage: true,
      ranges: [{ startOffset: 0, endOffset: 23, count: 1 }, { startOffset: 8, endOffset: 13, count: 0 }, { startOffset: 19, endOffset: 22, count: 0 }]
    }]));
    const summary = await summarizeEccCoverage({ coverageDirectory: fixture.coverage, projectRoot: fixture.root });
    assert.deepEqual(summary.aggregate.function, { covered: 1, total: 1 });
    assert.deepEqual(summary.aggregate.branch, { covered: 2, total: 3 });
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("prefers precise block coverage over function-only reports", async () => {
  const fixture = await coverageFixture("mixed-granularity", [{ functionName: "fixture", isBlockCoverage: false, ranges: [{ startOffset: 0, endOffset: 23, count: 0 }] }]);
  try {
    await fs.writeFile(path.join(fixture.coverage, "block.json"), v8Fixture(fixture.file, [{
      functionName: "fixture", isBlockCoverage: true,
      ranges: [{ startOffset: 0, endOffset: 23, count: 1 }, { startOffset: 4, endOffset: 7, count: 0 }]
    }]));
    const summary = await summarizeEccCoverage({ coverageDirectory: fixture.coverage, projectRoot: fixture.root });
    assert.deepEqual(summary.aggregate.function, { covered: 1, total: 1 });
    assert.deepEqual(summary.aggregate.branch, { covered: 0, total: 1 });
    await assert.rejects(() => checkEccCoverage({ coverageDirectory: fixture.coverage, projectRoot: fixture.root, report: false }), /branch below 80%/);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("summarizes duplicate reports without inflating function and block totals", async () => {
  const fixture = await coverageFixture("duplicate-reports", [
    functionRange(0, 3, 1, [{ startOffset: 0, endOffset: 1, count: 0, isBlockCoverage: true }]),
    functionRange(4, 7, 1, [{ startOffset: 4, endOffset: 5, count: 1, isBlockCoverage: true }])
  ]);
  try {
    await fs.writeFile(path.join(fixture.coverage, "coverage-duplicate.json"), v8Fixture(fixture.file, [
      functionRange(0, 3, 2, [{ startOffset: 0, endOffset: 1, count: 2, isBlockCoverage: true }]),
      functionRange(4, 7, 3, [{ startOffset: 4, endOffset: 5, count: 0, isBlockCoverage: true }])
    ]), "utf8");

    const summary = await summarizeEccCoverage({ coverageDirectory: fixture.coverage, projectRoot: fixture.root });

    assert.deepEqual(summary.files, [{
      file: "src/ecc/ecc-fixture.mjs",
      line: { covered: 2, total: 2 },
      function: { covered: 2, total: 2 },
      branch: { covered: 2, total: 2 }
    }]);
    assert.deepEqual(summary.aggregate, {
      line: { covered: 2, total: 2 },
      function: { covered: 2, total: 2 },
      branch: { covered: 2, total: 2 }
    });
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});
