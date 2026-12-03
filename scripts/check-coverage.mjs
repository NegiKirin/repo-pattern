import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

// ponytail: reuse c8's merger; declare a direct dependency if c8 stops supplying it.
const { mergeScriptCovs } = createRequire(import.meta.resolve("c8"))("@bcoe/v8-coverage");
const DEFAULT_MINIMUM = 80;

function sourcePath(url) {
  return url.startsWith("file:") ? fileURLToPath(url) : null;
}

function isScopedFile(file, projectRoot) {
  const relative = path.relative(projectRoot, file).split(path.sep).join("/");
  return /^src\/.*\.m?js$/.test(relative) || /^bin\/.*\.m?js$/.test(relative);
}

function rangesFor(functions, select) {
  const ranges = new Map();
  for (const entry of functions) {
    for (const range of entry.ranges.filter((range, index) => select(range, entry, index))) {
      const key = `${range.startOffset}:${range.endOffset}`;
      ranges.set(key, Math.max(ranges.get(key) || 0, range.count));
    }
  }
  return [...ranges.values()];
}

function coveredTotal(counts) {
  return { covered: counts.filter((count) => count > 0).length, total: counts.length };
}

function percentage({ covered, total }) {
  return total === 0 ? 100 : (covered / total) * 100;
}

function lineCounts(source, functions) {
  const ranges = functions.flatMap((entry) => entry.ranges);
  const offsets = [];
  let offset = 0;
  for (const line of source.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) || []) {
    const content = line.replace(/[\r\n]+$/, "");
    offsets.push([offset, offset + content.length, content]);
    offset += line.length;
  }
  return coveredTotal(offsets.flatMap(([start, end, line]) => {
    if (!line.trim()) return [];
    const matching = ranges
      .filter((range) => range.startOffset < end && range.endOffset > start)
      .sort((left, right) => (left.endOffset - left.startOffset) - (right.endOffset - right.startOffset));
    if (matching.length === 0) return [];
    return [matching[0].count];
  }));
}

async function scopedFiles(projectRoot) {
  const files = [];
  async function visit(directory) {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile() && isScopedFile(file, projectRoot)) files.push(file);
    }
  }
  await Promise.all([visit(path.join(projectRoot, "src")), visit(path.join(projectRoot, "bin"))].map((visitDirectory) => visitDirectory.catch((error) => {
    if (error.code === "ENOENT") return;
    throw error;
  })));
  return files.sort();
}

export async function summarizeEccCoverage({ coverageDirectory, projectRoot }) {
  const reports = await fs.readdir(coverageDirectory).catch(() => []);
  const scripts = new Map();
  for (const report of reports) {
    const entries = JSON.parse(await fs.readFile(path.join(coverageDirectory, report), "utf8"));
    for (const script of entries.result || []) {
      const file = sourcePath(script.url);
      if (file && isScopedFile(file, projectRoot)) {
        const existing = scripts.get(file) || [];
        existing.push(script);
        scripts.set(file, existing);
      }
    }
  }
  if (scripts.size === 0) throw new Error("ECC coverage failed: no scoped V8 report found.");
  const missing = (await scopedFiles(projectRoot)).filter((file) => !scripts.has(file));
  if (missing.length) throw new Error(`ECC coverage failed: missing V8 report for ${missing.map((file) => path.relative(projectRoot, file)).join(", ")}.`);
  const files = [];
  for (const [file, reports] of scripts) {
    const { functions } = mergeScriptCovs(reports);
    const source = await fs.readFile(file, "utf8");
    files.push({
      file: path.relative(projectRoot, file).split(path.sep).join("/"),
      line: lineCounts(source, functions),
      function: coveredTotal(rangesFor(functions, (_range, _root, index) => index === 0)),
      branch: coveredTotal(rangesFor(functions, (_range, root, index) => index > 0 && root.isBlockCoverage === true))
    });
  }
  const aggregate = ["line", "function", "branch"].reduce((result, metric) => {
    result[metric] = files.reduce((total, file) => ({ covered: total.covered + file[metric].covered, total: total.total + file[metric].total }), { covered: 0, total: 0 });
    return result;
  }, {});
  return { files, aggregate };
}

function formatMetric(name, result) {
  return `${name} ${result.covered}/${result.total} (${percentage(result).toFixed(1)}%)`;
}

export async function checkEccCoverage({ coverageDirectory = process.env.NODE_V8_COVERAGE, projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url))), minimum = DEFAULT_MINIMUM, report = true } = {}) {
  if (!coverageDirectory) throw new Error("ECC coverage failed: NODE_V8_COVERAGE is not set.");
  const summary = await summarizeEccCoverage({ coverageDirectory, projectRoot });
  if (report) {
    for (const file of summary.files) console.log(`${file.file}: ${["function", "branch"].map((metric) => formatMetric(metric, file[metric])).join(", ")}`);
    console.log(`aggregate: ${["function", "branch"].map((metric) => formatMetric(metric, summary.aggregate[metric])).join(", ")}`);
  }
  const failed = ["function", "branch"].filter((metric) => percentage(summary.aggregate[metric]) < minimum);
  if (failed.length) throw new Error(`ECC coverage failed: ${failed.join(", ")} below ${minimum}%.`);
  return summary;
}

export function v8Fixture(url, functions) {
  return JSON.stringify({ result: [{ url: pathToFileURL(url).href, functions }] });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  checkEccCoverage().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
