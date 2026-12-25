import "../fixtures/offline-guard.mjs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { auditProject } from "../../src/audit.mjs";
import { inspectDoctorProject } from "../../src/doctor.mjs";
import { provisionProject } from "../../src/setup/provision.mjs";
import { setupProject } from "../../src/setup/setup.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { applyOptionalSkills, groupedOptionalSkillOptions, OPTIONAL_SKILLS } from "../../src/skills.mjs";

test("Project patterns offer Rust and Next.js without a separate shadcn choice", () => {
  const options = groupedOptionalSkillOptions(OPTIONAL_SKILLS);
  const start = options.findIndex((option) => option.label === "Project patterns");
  const end = options.findIndex((option, index) => index > start && option.group);
  assert.deepEqual(options.slice(start + 1, end).map(({ value }) => value), ["nextjs-pattern", "fastapi-pattern", "rust-web-service-pattern"]);
  assert.equal(options.some(({ value }) => value === "shadcn"), false);
});

test("locally downloaded optional skills track their upstream branches", () => {
  assert.deepEqual(Object.fromEntries(OPTIONAL_SKILLS.filter(({ plugin }) => !plugin).map(({ value, branch }) => [value, branch])), {
    "document-specialist": "main",
    "huashu-design": "master",
    "nextjs-pattern": "main",
    "rust-web-service-pattern": "main",
    "fastapi-pattern": "main",
    herdr: "master"
  });
});

test("project pattern bundles declare exactly the six required destinations", () => {
  const destinations = (value) => OPTIONAL_SKILLS.find((skill) => skill.value === value)?.bundle?.map(({ destination }) => destination);
  assert.deepEqual(destinations("rust-web-service-pattern"), [".claude/skills/rust-web-service-pattern", ".claude/rules/rust-web-service"]);
  assert.deepEqual(destinations("nextjs-pattern"), [".claude/skills/nextjs-pattern", ".claude/skills/shadcn", ".claude/rules/nextjs-pattern", ".claude/rules/shadcn"]);
});

test("Next.js preserves a conflicting shadcn rule and does not install any destination", async (t) => {
  const target = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-conflict-"));
  t.after(() => fs.rm(target, { recursive: true, force: true }));
  const conflict = path.join(target, ".claude/rules/shadcn");
  await fs.mkdir(conflict, { recursive: true });
  await fs.writeFile(path.join(conflict, "local.md"), "local rule\n");

  await assert.rejects(applyOptionalSkills({ target, skills: ["nextjs-pattern"], reconcile: true, dryRun: true, silent: true }), /conflict.*\.claude\/rules\/shadcn/i);
  assert.equal(await fs.readFile(path.join(conflict, "local.md"), "utf8"), "local rule\n");
  await assert.rejects(fs.access(path.join(target, ".claude/skills")), { code: "ENOENT" });
});

const sourceRoot = fileURLToPath(new URL("../../", import.meta.url));
const next = "nextjs-pattern";
const rust = "rust-web-service-pattern";
const fastapi = "fastapi-pattern";
const fastapiSkill = ".claude/skills/fastapi-pattern";
const fastapiRules = ".claude/rules/fastapi-pattern";
const fastapiRule = "rules/fastapi-pattern/architecture.md";
const fixtureFiles = {
  [fastapi]: ["SKILL.md", "references/review.md", "scripts/check.py", "template/README.md", fastapiRule, "docs/research.md"],
  [rust]: ["SKILL.md", "references/architecture.md", "scripts/fixture.md", "template/README.md", "rules/rust-web-service/architecture.md"],
  [next]: ["skills/nextjs-pattern/SKILL.md", "skills/nextjs-pattern/references/architecture.md", "skills/nextjs-pattern/scripts/fixture.md", "skills/nextjs-pattern/template/README.md", "skills/nextjs-pattern/rules/nextjs-pattern/architecture.md", "skills/shadcn/SKILL.md", "skills/shadcn/rules/shadcn/forms.md"]
};

function fixtureGit(cwd, ...args) {
  const result = spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

async function fixtureTarget(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "repo-pattern-patterns-"));
  const target = path.join(root, "project");
  const bin = path.join(root, "bin");
  const originalPath = process.env.PATH;
  t.after(async () => {
    process.env.PATH = originalPath;
    await fs.rm(root, { recursive: true, force: true });
  });
  await fs.mkdir(target);
  await fs.mkdir(bin);
  for (const [name, files] of Object.entries(fixtureFiles)) {
    const upstream = path.join(root, name);
    for (const file of files) {
      const full = path.join(upstream, file);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, `${file}\n`);
    }
    fixtureGit(upstream, "init", "-b", "main");
    fixtureGit(upstream, "add", ".");
    fixtureGit(upstream, "commit", "-m", "initial skill");
    fixtureGit(upstream, "checkout", "-b", "other");
  }
  await fs.writeFile(path.join(bin, "git"), `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const root = ${JSON.stringify(root)};
const names = ${JSON.stringify(Object.keys(fixtureFiles))};
if (['clone', 'fetch'].includes(args[0])) {
  const index = args.findIndex((arg) => names.some((name) => arg === 'https://github.com/NegiKirin/' + name + '.git'));
  if (index !== -1) {
    const name = path.basename(args[index], '.git');
    fs.appendFileSync(path.join(root, 'skill-git.log'), args[0] + ' ' + name + '\\n');
    args[index] = path.join(root, name);
  }
}
process.exit(require('node:child_process').spawnSync('git', args, { env: { ...process.env, PATH: ${JSON.stringify(originalPath)} }, stdio: 'inherit' }).status ?? 1);
`, { mode: 0o755 });
  process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
  return target;
}

function setup(target, optionalSkills, options = {}) {
  return provisionProject({ sourceRoot, target, optionalSkills, setupPipeline: "none", interactiveSetup: true, ...options });
}

const configPath = ".repo-pattern/.repo-pattern.json";
const lockPath = ".repo-pattern/.repo-pattern.lock.json";
const legacyDir = ".claude/skills/nextjs-pattern";
const legacyPin = "d5b1ac4ea33f6054841ed9d8005ac587ab2a9a5d";

async function seedLegacy(target) {
  await setup(target, []);
  const config = JSON.parse(await fs.readFile(path.join(target, configPath), "utf8"));
  const entry = { name: next, source: "https://github.com/NegiKirin/nextjs-pattern.git", revision: legacyPin, license: "MIT", installedDirs: [next] };
  await fs.writeFile(path.join(target, configPath), JSON.stringify({ ...config, runtime: { ...config.runtime, localSkills: true }, optionalSkills: [entry] }));
  await fs.mkdir(path.join(target, legacyDir), { recursive: true });
  await fs.writeFile(path.join(target, legacyDir, "SKILL.md"), "edited legacy skill\n");
  await fs.writeFile(path.join(target, legacyDir, "KEEP"), "stale legacy file\n");
}

async function seedStandaloneFastapi(target) {
  await setup(target, []);
  const { bundle, ...definition } = OPTIONAL_SKILLS.find(({ value }) => value === fastapi);
  await applyOptionalSkills({ target, skills: [fastapi], skillDefinitions: [{ ...definition, destName: fastapi }], silent: true });
}

async function assertFastapiBundle(target, ruleContents) {
  for (const file of fixtureFiles[fastapi].filter((file) => !file.startsWith("docs/") && file !== fastapiRule)) {
    assert.equal(await fs.readFile(path.join(target, fastapiSkill, file), "utf8"), `${file}\n`);
  }
  assert.equal(await fs.readFile(path.join(target, fastapiSkill, fastapiRule), "utf8"), ruleContents);
  assert.equal(await fs.readFile(path.join(target, fastapiRules, "architecture.md"), "utf8"), ruleContents);
  await assert.rejects(fs.access(path.join(target, fastapiSkill, "docs")), { code: "ENOENT" });
}

test("FastAPI installs skill resources and both rules copies", async (t) => {
  const target = await fixtureTarget(t);
  await setup(target, [fastapi]);
  await assertFastapiBundle(target, `${fastapiRule}\n`);
});

test("FastAPI verifies a standalone install at its recorded SHA before migrating to current main", async (t) => {
  const target = await fixtureTarget(t);
  const root = path.dirname(target);
  await seedStandaloneFastapi(target);
  const upstream = path.join(root, fastapi);
  fixtureGit(upstream, "checkout", "main");
  await fs.writeFile(path.join(upstream, fastapiRule), "new rules\n");
  fixtureGit(upstream, "commit", "-am", "update project rules");
  const revision = fixtureGit(upstream, "rev-parse", "HEAD");
  const log = path.join(root, "skill-git.log");
  const before = await fs.readFile(log, "utf8");
  await setup(target, [fastapi], { dryRun: true });
  assert.equal(await fs.readFile(log, "utf8"), before);
  await fs.access(path.join(target, fastapiSkill, "docs/research.md"));
  await setup(target, [fastapi]);
  await assertFastapiBundle(target, "new rules\n");
  const { optionalSkills: { appliedSkills: [entry] } } = JSON.parse(await fs.readFile(path.join(target, lockPath), "utf8"));
  assert.equal(entry.revision, revision);
  assert.deepEqual(Object.keys(entry.fingerprints).sort(), [fastapiRules, fastapiSkill]);
  const after = await fs.readFile(log, "utf8");
  await setup(target, [fastapi]);
  assert.equal(await fs.readFile(log, "utf8"), after);
});

test("FastAPI preserves legacy destinations on verification and rules conflicts", async (t) => {
  const target = await fixtureTarget(t);
  await seedStandaloneFastapi(target);
  const skillFile = path.join(target, fastapiSkill, "SKILL.md");
  const ruleDir = path.join(target, fastapiRules);
  const configBefore = await fs.readFile(path.join(target, configPath), "utf8");
  const lockBefore = await fs.readFile(path.join(target, lockPath), "utf8");
  const log = path.join(path.dirname(target), "skill-git.log");
  const before = await fs.readFile(log, "utf8");
  await fs.mkdir(ruleDir, { recursive: true });
  await fs.writeFile(path.join(ruleDir, "local.md"), "local rules");
  await assert.rejects(setup(target, [fastapi]), /conflict.*\.claude\/rules\/fastapi-pattern/i);
  assert.equal(await fs.readFile(log, "utf8"), before);
  assert.equal(await fs.readFile(path.join(ruleDir, "local.md"), "utf8"), "local rules");
  await fs.rm(ruleDir, { recursive: true });
  await fs.writeFile(skillFile, "local edit");
  await assert.rejects(applyOptionalSkills({ target, skills: [fastapi], silent: true }), /conflict.*\.claude\/skills\/fastapi-pattern/i);
  assert.equal(await fs.readFile(skillFile, "utf8"), "local edit");
  assert.equal(await fs.readFile(path.join(target, configPath), "utf8"), configBefore);
  assert.equal(await fs.readFile(path.join(target, lockPath), "utf8"), lockBefore);
  await setup(target, []);
  assert.equal(await fs.readFile(skillFile, "utf8"), "local edit");
});

test("FastAPI migration fails closed on tree changes and unavailable recorded revisions", async (t) => {
  const target = await fixtureTarget(t);
  await seedStandaloneFastapi(target);
  const skillDir = path.join(target, fastapiSkill);
  const skillFile = path.join(skillDir, "SKILL.md");
  const extra = path.join(skillDir, "extra.md");
  const conflict = /conflict.*\.claude\/skills\/fastapi-pattern/i;
  await fs.writeFile(extra, "extra");
  await assert.rejects(setup(target, [fastapi]), conflict);
  await fs.unlink(extra);
  await fs.chmod(skillFile, 0o755);
  await assert.rejects(setup(target, [fastapi]), conflict);
  await fs.chmod(skillFile, 0o644);
  await fs.unlink(skillFile);
  await assert.rejects(setup(target, [fastapi]), conflict);
  await fs.symlink("references/review.md", skillFile);
  await assert.rejects(setup(target, [fastapi]), conflict);
  assert.equal(await fs.readlink(skillFile), "references/review.md");
  await fs.unlink(skillFile);
  await fs.writeFile(skillFile, "SKILL.md\n");

  const [config, lock] = await Promise.all([configPath, lockPath].map(async (file) => JSON.parse(await fs.readFile(path.join(target, file), "utf8"))));
  lock.optionalSkills.appliedSkills[0].installedDirs = [];
  await fs.writeFile(path.join(target, lockPath), JSON.stringify(lock));
  const log = path.join(path.dirname(target), "skill-git.log");
  const before = await fs.readFile(log, "utf8");
  await assert.rejects(setup(target, [fastapi]), conflict);
  assert.equal(await fs.readFile(log, "utf8"), before);
  lock.optionalSkills.appliedSkills[0].installedDirs = [fastapi];
  config.optionalSkills[0].revision = lock.optionalSkills.appliedSkills[0].revision = "f".repeat(40);
  await fs.writeFile(path.join(target, configPath), JSON.stringify(config));
  await fs.writeFile(path.join(target, lockPath), JSON.stringify(lock));
  await assert.rejects(setup(target, [fastapi]), conflict);
  assert.equal(await fs.readFile(skillFile, "utf8"), "SKILL.md\n");
  await assert.rejects(fs.access(path.join(target, fastapiRules)), { code: "ENOENT" });
  assert.equal(await fs.readFile(path.join(target, configPath), "utf8"), JSON.stringify(config));
  assert.equal(await fs.readFile(path.join(target, lockPath), "utf8"), JSON.stringify(lock));
});

test("FastAPI preserves its standalone tree and metadata when staging or publication fails", async (t) => {
  const target = await fixtureTarget(t);
  await seedStandaloneFastapi(target);
  const upstream = path.join(path.dirname(target), fastapi);
  fixtureGit(upstream, "checkout", "main");
  fixtureGit(upstream, "rm", "template/README.md");
  fixtureGit(upstream, "commit", "-m", "remove required template");
  const configBefore = await fs.readFile(path.join(target, configPath), "utf8");
  const lockBefore = await fs.readFile(path.join(target, lockPath), "utf8");
  const assertPreserved = async () => {
    for (const file of fixtureFiles[fastapi]) {
      assert.equal(await fs.readFile(path.join(target, fastapiSkill, file), "utf8"), `${file}\n`);
    }
    assert.equal(await fs.readFile(path.join(target, configPath), "utf8"), configBefore);
    assert.equal(await fs.readFile(path.join(target, lockPath), "utf8"), lockBefore);
    await assert.rejects(fs.access(path.join(target, fastapiRules)), { code: "ENOENT" });
  };
  await assert.rejects(setup(target, [fastapi]), /source requires directory template/);
  await assertPreserved();
  fixtureGit(upstream, "revert", "--no-edit", "HEAD");
  await assert.rejects(setup(target, [fastapi], { testHooks: { onBundleWrite() { throw new Error("stop after write"); } } }), /stop after write/);
  await assertPreserved();
});

const rustDir = ".claude/skills/rust-web-service-pattern";
const rustDestinations = [`${rustDir}/SKILL.md`, `${rustDir}/references/architecture.md`, `${rustDir}/scripts/fixture.md`, `${rustDir}/template/README.md`, ".claude/rules/rust-web-service/architecture.md"];
const nextDestinations = [".claude/skills/nextjs-pattern/SKILL.md", ".claude/skills/nextjs-pattern/references/architecture.md", ".claude/skills/nextjs-pattern/scripts/fixture.md", ".claude/skills/nextjs-pattern/template/README.md", ".claude/skills/shadcn/SKILL.md", ".claude/rules/nextjs-pattern/architecture.md", ".claude/rules/shadcn/forms.md"];

test("setup repairs an unchanged older Next.js bundle and retains the complete result", async (t) => {
  const target = await fixtureTarget(t);
  const root = path.dirname(target);
  const upstream = path.join(root, next);
  const log = path.join(root, "skill-git.log");
  const template = "skills/nextjs-pattern/template/README.md";
  fixtureGit(upstream, "checkout", "main");
  fixtureGit(upstream, "rm", template);
  fixtureGit(upstream, "commit", "-m", "older Next.js without template");
  await setup(target, []);
  const skill = OPTIONAL_SKILLS.find(({ value }) => value === next);
  const [{ requiredDirs, ...oldResource }, ...siblings] = skill.bundle;
  const oldSkill = { ...skill, bundle: [oldResource, ...siblings] };
  await applyOptionalSkills({ target, skills: [next], skillDefinitions: [oldSkill], silent: true });
  const read = (file) => fs.readFile(path.join(target, file), "utf8");
  const before = await Promise.all([configPath, lockPath].map(read));
  await assert.rejects(setup(target, [next]), /source requires directory template/);
  assert.deepEqual(await Promise.all([configPath, lockPath].map(read)), before);
  await assert.rejects(fs.access(path.join(target, legacyDir, "template")), { code: "ENOENT" });

  await fs.mkdir(path.dirname(path.join(upstream, template)), { recursive: true });
  const extra = "skills/nextjs-pattern/extra.md";
  for (const file of [...fixtureFiles[next], extra]) await fs.writeFile(path.join(upstream, file), "new Next.js revision\n");
  fixtureGit(upstream, "add", ".");
  fixtureGit(upstream, "commit", "-m", "complete Next.js bundle");
  const revision = fixtureGit(upstream, "rev-parse", "HEAD");
  const repairLog = await fs.readFile(log, "utf8");
  await setup(target, [next]);
  for (const file of [...nextDestinations, `${legacyDir}/extra.md`]) assert.equal(await read(file), "new Next.js revision\n");
  assert.equal(JSON.parse(await read(configPath)).optionalSkills[0].revision, revision);
  assert.equal(JSON.parse(await read(lockPath)).optionalSkills.appliedSkills[0].revision, revision);
  await setup(target, [next]);
  assert.equal(await fs.readFile(log, "utf8"), `${repairLog}clone ${next}\n`);
});

async function seedOldRust(target) {
  await setup(target, []);
  const skill = OPTIONAL_SKILLS.find(({ value }) => value === rust);
  const [resource, rules] = skill.bundle;
  const { requiredDirs, ...oldResource } = resource;
  const oldSkill = { ...skill, bundle: [{ ...oldResource, include: ["SKILL.md", "references"] }, rules] };
  await applyOptionalSkills({ target, skills: [rust], skillDefinitions: [oldSkill], silent: true });
}

test("setup repairs an unchanged older Rust bundle from one new revision", async (t) => {
  const target = await fixtureTarget(t);
  await seedOldRust(target);
  const root = path.dirname(target);
  const upstream = path.join(root, rust);
  const log = path.join(root, "skill-git.log");
  const metadata = () => Promise.all([configPath, lockPath].map((file) => fs.readFile(path.join(target, file), "utf8")));
  const before = await metadata();
  const initialLog = await fs.readFile(log, "utf8");
  await assert.rejects(fs.access(path.join(target, rustDir, "scripts")), { code: "ENOENT" });
  const preview = spawnSync(process.execPath, [path.join(sourceRoot, "bin/repo-pattern.mjs"), "setup", "--target", target, "--setup-pipeline", "none", "--with-skill", rust, "--dry-run", "--yes"], { encoding: "utf8" });
  assert.equal(preview.status, 0, preview.stderr);
  assert.ok(preview.stdout.includes(`replace ${rustDir}`));
  assert.ok(preview.stdout.includes("replace .claude/rules/rust-web-service"));
  await assert.rejects(fs.access(path.join(target, rustDir, "scripts")), { code: "ENOENT" });
  assert.deepEqual(await metadata(), before);
  assert.equal(await fs.readFile(log, "utf8"), initialLog);

  fixtureGit(upstream, "checkout", "main");
  for (const file of fixtureFiles[rust]) await fs.writeFile(path.join(upstream, file), "repaired revision\n");
  fixtureGit(upstream, "commit", "-am", "update Rust bundle");
  const revision = fixtureGit(upstream, "rev-parse", "HEAD");
  fixtureGit(upstream, "checkout", "other");
  await setup(target, [rust]);
  for (const file of rustDestinations) assert.equal(await fs.readFile(path.join(target, file), "utf8"), "repaired revision\n");
  const [config, lock] = (await metadata()).map(JSON.parse);
  assert.equal(config.optionalSkills[0].revision, revision);
  assert.equal(lock.optionalSkills.appliedSkills[0].revision, revision);
  assert.equal(await fs.readFile(log, "utf8"), `${initialLog}clone ${rust}\n`);
  await setup(target, [rust]);
  assert.equal(await fs.readFile(log, "utf8"), `${initialLog}clone ${rust}\n`);
});

test("setup preserves an edited older Rust bundle without fetching", async (t) => {
  const target = await fixtureTarget(t);
  await seedOldRust(target);
  const log = path.join(path.dirname(target), "skill-git.log");
  const before = await fs.readFile(log, "utf8");
  const skill = path.join(target, rustDir, "SKILL.md");
  await fs.writeFile(skill, "local edit\n");
  await assert.rejects(setup(target, [rust]), /modified or unmanaged/);
  assert.equal(await fs.readFile(skill, "utf8"), "local edit\n");
  assert.equal(await fs.readFile(log, "utf8"), before);
});

test("setup preserves the old Rust bundle if upstream lacks a required directory", async (t) => {
  const target = await fixtureTarget(t);
  await seedOldRust(target);
  const upstream = path.join(path.dirname(target), rust);
  fixtureGit(upstream, "checkout", "main");
  fixtureGit(upstream, "rm", "template/README.md");
  fixtureGit(upstream, "commit", "-m", "remove template directory");
  const read = (file) => fs.readFile(path.join(target, file), "utf8");
  const before = await Promise.all([configPath, lockPath, rustDestinations[0]].map(read));
  await assert.rejects(setup(target, [rust]), /source requires directory template/);
  assert.deepEqual(await Promise.all([configPath, lockPath, rustDestinations[0]].map(read)), before);
  await assert.rejects(fs.access(path.join(target, rustDir, "scripts")), { code: "ENOENT" });
});

test("failed Rust repair restores the old bundle and metadata", async (t) => {
  const target = await fixtureTarget(t);
  await seedOldRust(target);
  const metadata = () => Promise.all([configPath, lockPath].map((file) => fs.readFile(path.join(target, file), "utf8")));
  const before = await metadata();
  await assert.rejects(setup(target, [rust], { testHooks: { async onBundleWrite(destination) {
    if (!destination.startsWith(".claude/rules/")) return;
    await fs.access(path.join(target, rustDir, "scripts", "fixture.md"));
    throw new Error("injected Rust repair failure");
  } } }), /injected Rust repair failure\nRollback: completed/);
  assert.deepEqual(await metadata(), before);
  assert.deepEqual((await fs.readdir(path.join(target, rustDir))).sort(), ["SKILL.md", "references"]);
});

for (const [label, selections, files] of [["Rust", [rust], rustDestinations], ["Next.js", [next], nextDestinations], ["both patterns", [rust, next], [...rustDestinations, ...nextDestinations]]]) {
  test(`setup installs ${label} under pipeline none and recognizes its managed inventory`, async (t) => {
    const target = await fixtureTarget(t);
    await setup(target, selections);
    for (const file of files) assert.match(await fs.readFile(path.join(target, file), "utf8"), /\.md\n$/);
    const audit = await auditProject(target);
    assert.equal(audit.hasOnlyManagedSkills, true);
    assert.equal(audit.hasOnlyManagedRules, true);
    const lock = JSON.parse(await fs.readFile(path.join(target, lockPath), "utf8"));
    assert.deepEqual(lock.optionalSkills.appliedSkills.map(({ name }) => name).sort(), [...selections].sort());
    assert.equal(lock.optionalSkills.appliedSkills.flatMap(({ fingerprints }) => Object.keys(fingerprints)).length, selections.length === 2 ? 6 : selections[0] === rust ? 2 : 4);
  });
}

test("setup fetches the configured branch only to install or replace an incomplete bundle", async (t) => {
  const target = await fixtureTarget(t);
  const root = path.dirname(target);
  const upstream = path.join(root, rust);
  const log = path.join(root, "skill-git.log");
  const installedRevision = async () => JSON.parse(await fs.readFile(path.join(target, lockPath), "utf8")).optionalSkills.appliedSkills[0].revision;
  const first = fixtureGit(upstream, "rev-parse", "main");
  await setup(target, [rust]);
  assert.equal(await installedRevision(), first);

  fixtureGit(upstream, "checkout", "main");
  for (const file of fixtureFiles[rust]) await fs.writeFile(path.join(upstream, file), "new revision\n");
  fixtureGit(upstream, "commit", "-am", "update main");
  const second = fixtureGit(upstream, "rev-parse", "main");
  fixtureGit(upstream, "checkout", "other");
  await setup(target, [rust]);
  assert.equal(await installedRevision(), first);
  assert.equal(await fs.readFile(log, "utf8"), `clone ${rust}\n`);

  await fs.rm(path.join(target, ".claude/rules/rust-web-service"), { recursive: true });
  await setup(target, [rust]);
  assert.equal(await installedRevision(), second);
  for (const file of rustDestinations) assert.equal(await fs.readFile(path.join(target, file), "utf8"), "new revision\n");
  assert.equal(await fs.readFile(log, "utf8"), `clone ${rust}\nclone ${rust}\n`);

  const cache = path.join(target, ".repo-pattern/cache/skills", rust);
  await fs.mkdir(path.dirname(cache), { recursive: true });
  fixtureGit(root, "clone", "--branch", "main", upstream, cache);
  fixtureGit(upstream, "branch", "-D", "main");
  await fs.rm(path.join(target, ".claude/rules/rust-web-service"), { recursive: true });
  const before = await fs.readFile(path.join(target, lockPath), "utf8");
  await assert.rejects(setup(target, [rust]), /fetch|remote ref/i);
  assert.equal(await fs.readFile(path.join(target, lockPath), "utf8"), before);
  assert.equal(await fs.readFile(path.join(target, rustDestinations[0]), "utf8"), "new revision\n");
});

test("a shadcn skill conflict prevents any legacy bundle replacement", async (t) => {
  const target = await fixtureTarget(t);
  await seedLegacy(target);
  const shadcn = path.join(target, ".claude/skills/shadcn");
  await fs.mkdir(shadcn);
  await fs.writeFile(path.join(shadcn, "SKILL.md"), "local skill\n");
  const before = await fs.readFile(path.join(target, lockPath), "utf8");
  await assert.rejects(setup(target, [next]), /Project pattern conflict: \.claude\/skills\/shadcn/);
  assert.equal(await fs.readFile(path.join(shadcn, "SKILL.md"), "utf8"), "local skill\n");
  assert.equal(await fs.readFile(path.join(target, legacyDir, "KEEP"), "utf8"), "stale legacy file\n");
  assert.equal(await fs.readFile(path.join(target, lockPath), "utf8"), before);
  assert.deepEqual(await fs.readdir(path.join(target, ".claude/rules")), ["comment-review.md"]);
});

test("CLI replaces edited managed legacy Next.js and retains its backup", async (t) => {
  const target = await fixtureTarget(t);
  await seedLegacy(target);
  const cli = spawnSync(process.execPath, [path.join(sourceRoot, "bin/repo-pattern.mjs"), "setup", "--target", target, "--setup-pipeline", "none", "--with-skill", next, "--yes"], { encoding: "utf8" });
  assert.equal(cli.status, 0, cli.stderr || cli.stdout);
  await assert.rejects(fs.access(path.join(target, legacyDir, "KEEP")), { code: "ENOENT" });
  assert.equal(await fs.readFile(path.join(target, legacyDir, "SKILL.md"), "utf8"), "skills/nextjs-pattern/SKILL.md\n");
  const backups = path.join(target, ".repo-pattern/backups");
  const backedUp = await Promise.all((await fs.readdir(backups)).map((dir) => fs.readFile(path.join(backups, dir, legacyDir, "KEEP"), "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  })));
  assert.ok(backedUp.includes("stale legacy file\n"));
});

test("CLI dry-run previews legacy replacement and deselection without writing", async (t) => {
  const target = await fixtureTarget(t);
  await seedLegacy(target);
  const args = [path.join(sourceRoot, "bin/repo-pattern.mjs"), "setup", "--target", target, "--setup-pipeline", "none", "--dry-run", "--yes"];
  const readMetadata = () => Promise.all([configPath, lockPath].map((file) => fs.readFile(path.join(target, file), "utf8")));
  const before = await readMetadata();
  const preview = spawnSync(process.execPath, [...args, "--with-skills", `${next},${rust}`], { encoding: "utf8" });
  assert.equal(preview.status, 0, preview.stderr);
  const nextDirs = [...new Set(nextDestinations.map((file) => file.split("/").slice(0, 3).join("/")))];
  const rustDirs = [...new Set(rustDestinations.map((file) => file.split("/").slice(0, 3).join("/")))];
  for (const dir of [...nextDirs, ...rustDirs]) {
    assert.ok(preview.stdout.includes(`${dir === legacyDir ? "replace" : "install"} ${dir}`), dir);
    if (dir !== legacyDir) await assert.rejects(fs.access(path.join(target, dir)), { code: "ENOENT" });
  }
  assert.equal(await fs.readFile(path.join(target, legacyDir, "KEEP"), "utf8"), "stale legacy file\n");
  assert.deepEqual(await readMetadata(), before);
  await setup(target, [next]);
  const installed = await readMetadata();
  const removal = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.equal(removal.status, 0, removal.stderr);
  for (const dir of nextDirs) assert.ok(removal.stdout.includes(`remove ${dir}`), dir);
  for (const file of nextDestinations) await fs.access(path.join(target, file));
  assert.deepEqual(await readMetadata(), installed);
});

test("wizard submission installs the selected Next.js bundle", async (t) => {
  const target = await fixtureTarget(t);
  const stdin = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  const stdout = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
  const ci = process.env.CI;
  t.after(() => {
    if (stdin) Object.defineProperty(process.stdin, "isTTY", stdin); else delete process.stdin.isTTY;
    if (stdout) Object.defineProperty(process.stdout, "isTTY", stdout); else delete process.stdout.isTTY;
    if (ci === undefined) delete process.env.CI; else process.env.CI = ci;
  });
  delete process.env.CI;
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
  Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
  const wizard = (expected) => setupProject({ sourceRoot, target, checkClaude: async () => "2.1.0", output: {}, progressAdapter: { create: () => null }, interactionRunner: async (initial) => {
    assert.deepEqual(initial.optionalSkills, expected);
    return { state: { ...initial, mcpServers: [], optionalSkills: [next] }, controller: { close() {}, renderProgress() {} } };
  } });
  await wizard([]);
  for (const file of nextDestinations) await fs.access(path.join(target, file));
  await wizard([next]);
});

test("setup rolls back a failed upgrade after publishing a rule", async (t) => {
  const target = await fixtureTarget(t);
  await seedLegacy(target);
  const prior = await Promise.all([configPath, lockPath].map((file) => fs.readFile(path.join(target, file), "utf8")));
  await assert.rejects(setup(target, [next], { testHooks: { async onBundleWrite(destination) {
    if (!destination.startsWith(".claude/rules/")) return;
    assert.equal(await fs.readFile(path.join(target, destination, "architecture.md"), "utf8"), "skills/nextjs-pattern/rules/nextjs-pattern/architecture.md\n");
    throw new Error("injected rule publish failure");
  } } }), /injected rule publish failure\nRollback: completed/);
  assert.equal(await fs.readFile(path.join(target, legacyDir, "KEEP"), "utf8"), "stale legacy file\n");
  await assert.rejects(fs.access(path.join(target, ".claude/skills/shadcn")), { code: "ENOENT" });
  assert.deepEqual(await fs.readdir(path.join(target, ".claude/rules")), ["comment-review.md"]);
  assert.deepEqual(await Promise.all([configPath, lockPath].map((file) => fs.readFile(path.join(target, file), "utf8"))), prior);
});

test("CLI-mode provisioning reports the write failure and rollback failure", async (t) => {
  const target = await fixtureTarget(t);
  await seedLegacy(target);
  let snapshot;
  t.after(async () => { if (snapshot) await fs.rm(snapshot, { recursive: true, force: true }); });
  await assert.rejects(setup(target, [next], { interactiveSetup: false, testHooks: { async onBundleWrite() {
    const lock = path.join(target, lockPath);
    await fs.unlink(lock);
    await fs.mkdir(lock);
    throw new Error("injected bundle write failure");
  } } }), (error) => {
    snapshot = error.message.match(/; snapshot: ([^\n]+)/)?.[1];
    assert.match(error.message, /injected bundle write failure\nRollback: failed/);
    assert.ok(snapshot);
    return true;
  });
  await fs.access(path.join(snapshot, "skills", next, "KEEP"));
});

test("a gstack failure after bundle publication restores prior project patterns and metadata", async (t) => {
  const target = await fixtureTarget(t);
  await seedLegacy(target);
  const metadata = [configPath, lockPath];
  const before = await Promise.all(metadata.map((file) => fs.readFile(path.join(target, file), "utf8")));
  let bundleWasPublished = false;
  await assert.rejects(setup(target, [next], { setupPipeline: "gstack", resolveGstackCheckout: async () => {
    bundleWasPublished = (await fs.readFile(path.join(target, ".claude/rules/shadcn/forms.md"), "utf8")).endsWith("forms.md\n");
    throw new Error("injected gstack checkout failure");
  } }), /gstack setup failed:.*Failed stage: checkout resolution.*Rollback: completed/s);
  assert.equal(bundleWasPublished, true);
  assert.equal(await fs.readFile(path.join(target, legacyDir, "KEEP"), "utf8"), "stale legacy file\n");
  assert.deepEqual(await fs.readdir(path.join(target, ".claude/rules")), ["comment-review.md"]);
  assert.deepEqual(await Promise.all(metadata.map((file) => fs.readFile(path.join(target, file), "utf8"))), before);
});

test("Doctor accepts pattern rule siblings but rejects unlisted ECC rule packs", async (t) => {
  const target = await fixtureTarget(t);
  await setup(target, [next]);
  const lockFile = path.join(target, lockPath);
  const lock = JSON.parse(await fs.readFile(lockFile, "utf8"));
  await fs.writeFile(lockFile, JSON.stringify({ ...lock, ecc: { ...lock.ecc, appliedRules: ["common"] } }));
  const ecc = path.join(target, ".claude/rules/ecc");
  await fs.mkdir(path.join(ecc, "common"), { recursive: true });
  const rulesOnly = async () => (await inspectDoctorProject(target)).checks.find(({ id }) => id === "ecc.rules-only").ok;
  assert.equal(await rulesOnly(), true);
  await fs.mkdir(path.join(ecc, "local"));
  assert.equal(await rulesOnly(), false);
  await fs.rm(ecc, { recursive: true });
  await fs.writeFile(ecc, "not a directory\n");
  assert.equal(await rulesOnly(), false);
});

test("Doctor identifies a missing managed pattern rule directory", async (t) => {
  const target = await fixtureTarget(t);
  await setup(target, [rust]);
  const destination = ".claude/rules/rust-web-service";
  await fs.rm(path.join(target, destination), { recursive: true });
  const { checks } = await inspectDoctorProject(target);
  assert.ok(checks.some(({ ok, label }) => !ok && label.includes(destination)));
});

test("legacy migration installs Rust without removing unrelated project rules", async (t) => {
  const target = await fixtureTarget(t);
  const local = path.join(target, ".claude/rules/local");
  await fs.mkdir(local, { recursive: true });
  await fs.writeFile(path.join(local, "local.md"), "local rule\n");
  await setup(target, [rust], { migrate: true });
  assert.equal(await fs.readFile(path.join(local, "local.md"), "utf8"), "local rule\n");
  for (const file of rustDestinations) await fs.access(path.join(target, file));
});

test("rollback preserves relative links in unrelated rules", async (t) => {
  const target = await fixtureTarget(t);
  const rules = path.join(target, ".claude/rules/local");
  await fs.mkdir(rules, { recursive: true });
  await fs.writeFile(path.join(rules, "local.md"), "local\n");
  const link = path.join(rules, "link.md");
  await fs.symlink("local.md", link);
  await assert.rejects(setup(target, [rust], { migrate: true, testHooks: { onBundleWrite() { throw new Error("stop after write"); } } }), /stop after write/);
  assert.equal(await fs.readlink(link), "local.md");
});

test("deselection removes unchanged destinations and reports modified destinations", async (t) => {
  const target = await fixtureTarget(t);
  await setup(target, [next]);
  await fs.writeFile(path.join(target, ".claude/skills/shadcn/SKILL.md"), "user edit\n");
  const summaries = [];
  await setup(target, [], { progressAdapter: { create: () => ({ complete: (result) => summaries.push(result.summary) }) } });
  assert.match(JSON.stringify(summaries), /preserve .claude\/skills\/shadcn/);
  assert.equal(await fs.readFile(path.join(target, ".claude/skills/shadcn/SKILL.md"), "utf8"), "user edit\n");
  await assert.rejects(fs.access(path.join(target, legacyDir)), { code: "ENOENT" });
  assert.deepEqual(await fs.readdir(path.join(target, ".claude/rules")), ["comment-review.md"]);
});
