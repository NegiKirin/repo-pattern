#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import packageJson from "../package.json" with { type: "json" };
import { listAvailableMcpServers } from "./mcp.mjs";
import { LSP_LANGUAGES } from "./setup/lsp.mjs";
import { readJson } from "./shared/fs-utils.mjs";
import { invalidOptionalSkills, OPTIONAL_SKILLS } from "./skills.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sourceRoot = path.resolve(__dirname, "..");
const optionalSkillNames = OPTIONAL_SKILLS.map((skill) => skill.value).join(", ");
const setupPipelineNames = ["ecc", "gstack", "both", "none"];
const DEFAULT_MCP_SERVERS = ["context7", "tavily", "gitnexus"];

function requiredOptionValue(rest, index, arg) {
  const value = rest[index + 1];
  if (!value || value.startsWith("--")) {
    console.error(`Missing value for ${arg}`);
    process.exit(2);
  }
  return value;
}

async function parseArgs(argv) {
  let [command, ...rest] = argv;
  if (command === "-h" || command === "--help") {
    command = "help";
    rest = [];
  } else if (command === "-V" || command === "--version") {
    command = "version";
    rest = [];
  }
  const options = {
    command: command || "help",
    target: ".",
    mcpServers: [],
    lspLanguages: [],
    setupPipeline: "ecc",
    mattPocockSkills: false,
    planTuneHooks: false,
    dryRun: false,
    force: false,
    migrate: false,
    applyRules: false,
    optionalSkills: [],
    yes: false,
    verbose: false
  };

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--target") options.target = requiredOptionValue(rest, i++, arg);
    else if (arg === "--mcp") options.mcpServers.push(requiredOptionValue(rest, i++, arg));
    else if (arg === "--with-lsp") options.lspLanguages.push(requiredOptionValue(rest, i++, arg));
    else if (arg === "--setup-pipeline") options.setupPipeline = requiredOptionValue(rest, i++, arg);
    else if (arg === "--with-matt-pocock-skills") options.mattPocockSkills = true;
    else if (arg === "--with-plan-tune-hooks") options.planTuneHooks = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--force") options.force = true;
    else if (arg === "--migrate") options.migrate = true;
    else if (arg === "--with-rules") options.applyRules = true;
    else if (arg === "--with-skill") options.optionalSkills.push(requiredOptionValue(rest, i++, arg));
    else if (arg === "--with-skills") options.optionalSkills.push(...requiredOptionValue(rest, i++, arg).split(",").map((value) => value.trim()).filter(Boolean));
    else if (arg === "--yes") options.yes = true;
    else if (arg === "--verbose") options.verbose = true;
    else if (arg === "-h" || arg === "--help") options.command = "help";
    else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }

  if (options.verbose && options.command !== "doctor") {
    console.error("--verbose is only supported by doctor.");
    process.exit(2);
  }

  if (options.force && options.migrate) {
    console.error("Use either --force or --migrate, not both.");
    process.exit(2);
  }

  if (!setupPipelineNames.includes(options.setupPipeline)) {
    console.error(`Unknown setup pipeline: ${options.setupPipeline}. Available: ${setupPipelineNames.join(", ")}`);
    process.exit(2);
  }

  options.mcpServers = [...new Set(options.mcpServers)];
  options.lspLanguages = [...new Set(options.lspLanguages)];
  if (options.lspLanguages.some((language) => !LSP_LANGUAGES.includes(language))) {
    console.error(`Unknown LSP language. Available: ${LSP_LANGUAGES.join(", ")}`);
    process.exit(2);
  }
  if (options.lspLanguages.length && !["setup", "help"].includes(options.command)) {
    console.error("--with-lsp is only supported by setup.");
    process.exit(2);
  }

  const invalidSkills = invalidOptionalSkills(options.optionalSkills);
  if (invalidSkills.length > 0) {
    console.error(`Unknown optional skill(s): ${invalidSkills.join(", ")}. Available: ${optionalSkillNames}`);
    process.exit(2);
  }

  if (options.planTuneHooks && !["gstack", "both"].includes(options.setupPipeline)) {
    console.error("--with-plan-tune-hooks requires --setup-pipeline gstack or both.");
    process.exit(2);
  }

  const availableMcpServers = await listAvailableMcpServers(sourceRoot);
  const invalidMcpServers = options.mcpServers.filter((name) => !availableMcpServers.includes(name));
  if (invalidMcpServers.length > 0) {
    console.error(`Unknown MCP server(s): ${invalidMcpServers.join(", ")}. Available: ${availableMcpServers.join(", ")}`);
    process.exit(2);
  }

  options.target = path.resolve(process.cwd(), options.target);
  return options;
}

function help() {
  console.log(`repo-pattern — minimal Claude Code setup

Usage:
  repo-pattern help
  repo-pattern version  # also: -V, --version
  repo-pattern setup
  repo-pattern setup --mcp context7 --mcp tavily --mcp gitnexus --setup-pipeline ecc --yes
  repo-pattern setup --mcp context7 --mcp tavily --setup-pipeline gstack --yes
  repo-pattern setup --mcp context7 --mcp tavily --setup-pipeline gstack --with-plan-tune-hooks --yes
  repo-pattern setup --mcp context7 --mcp tavily --setup-pipeline both --yes
  repo-pattern setup --mcp context7 --mcp tavily --setup-pipeline none --yes
  repo-pattern setup --mcp context7 --mcp tavily --setup-pipeline none --with-matt-pocock-skills --yes
  repo-pattern setup --mcp context7 --mcp tavily --setup-pipeline ecc --with-matt-pocock-skills --yes
  repo-pattern setup --mcp context7 --mcp tavily --setup-pipeline gstack --with-matt-pocock-skills --yes
  repo-pattern setup --mcp context7 --mcp tavily --setup-pipeline both --with-matt-pocock-skills --yes
  repo-pattern setup --mcp context7 --mcp tavily --migrate --yes
  repo-pattern setup --with-skill taste --yes
  repo-pattern setup --with-skill ui-ux-pro-max --yes  # requires Python 3.x
  repo-pattern setup --with-skill nextjs-pattern --yes  # install or upgrade Next.js and shadcn
  repo-pattern setup --with-skills nextjs-pattern,rust-web-service-pattern --yes

Project patterns (opt-in, independent of ECC):
  nextjs-pattern            Next.js and shadcn skills and project rules
  rust-web-service-pattern Rust web service skill and project rules

Advanced:
  repo-pattern mcp --mcp context7 --mcp tavily
  repo-pattern rules
  repo-pattern audit
  repo-pattern doctor [--target <path>] [--verbose]
  repo-pattern upgrade-gstack
  repo-pattern cleanup

Options:
  --target <path>                  Target project path. Default: .
  --mcp <name>                     Enable an MCP server. Repeat for multiple servers.
                                  Defaults to context7, tavily, gitnexus with --yes.
  --setup-pipeline <ecc|gstack|both|none>
                                  Setup pipeline. Default: ecc
                                  ecc: project-scoped ECC
                                  gstack: project-local at .claude/skills/gstack
                                  both: project-scoped ECC + project-local gstack
                                  none: base project metadata only
  --with-plan-tune-hooks          Add gstack PreToolUse/PostToolUse hooks to .claude/settings.json
                                  Requires --setup-pipeline gstack or both. Default: not installed
  --with-matt-pocock-skills       Configure Matt Pocock's Skills in project-local settings
                                  Does not install/download the plugin; run /mattpocock-skills:setup-matt-pocock-skills in a new session

Setup UI:
  setup uses ↑/↓ to move, Space to toggle MCP/rules choices, Enter to confirm, Esc/Ctrl+C to cancel
  --verbose                     Show successful doctor checks
  --dry-run      Print actions without writing
  --migrate      Take over legacy/local Claude runtime surfaces
  --force        Reapply setup over repo-pattern-managed state
  --with-rules               Install auto-detected project-local ECC rules on any pipeline
                             ECC/both install rules by default; gstack/none opt in with this flag
  --with-lsp <language>     Install optional LSP (${LSP_LANGUAGES.join(", ")}); repeatable
  --with-skill <name>        Opt in to external skills/plugins (${optionalSkillNames})
  --with-skills <a,b>        Comma-separated optional skills
  --yes                      Run setup non-interactively`);
}

async function main() {
  const options = await parseArgs(process.argv.slice(2));

  try {
    switch (options.command) {
      case "help":
        help();
        break;
      case "version":
        console.log(`repo-pattern ${packageJson.version}`);
        break;
      case "audit": {
        const { auditProject } = await import("./audit.mjs");
        const { printAudit } = await import("./ui/reports.mjs");
        const audit = await auditProject(options.target, { silent: true });
        printAudit(audit);
        break;
      }
      case "setup": {
        const { setupProject } = await import("./setup/setup.mjs");
        await setupProject({ sourceRoot, ...options });
        break;
      }
      case "upgrade-gstack": {
        const { GSTACK_UPSTREAM_COMMIT, setupGstack, validateProjectGstack } = await import("./gstack/gstack.mjs");
        const current = await validateProjectGstack(options.target);
        if (!current.checkoutValid || !current.stateValid) throw new Error("A repo-pattern-managed gstack installation is required before upgrading.");
        const settings = await readJson(path.join(options.target, ".claude", "settings.json"), {});
        const planTuneHooks = Object.values(settings.hooks || {}).some((entries) => entries.some((entry) => entry._gstack_source === "repo-pattern-plan-tune"));
        const result = await setupGstack({ target: options.target, upgrade: true, dryRun: options.dryRun, planTuneHooks, expectedCommit: GSTACK_UPSTREAM_COMMIT });
        if (result.status === "failed") throw new Error([result.error, ...(result.rollbackErrors || []), ...(result.recoverySnapshot ? [`Recovery snapshot retained at: ${result.recoverySnapshot}`] : [])].join("\n"));
        break;
      }
      case "cleanup": {
        const { cleanupProject } = await import("./cleanup.mjs");
        await cleanupProject({ sourceRoot, ...options });
        break;
      }
      case "mcp": {
        const { generateMcp, readGeneratedMcpValues } = await import("./mcp.mjs");
        const { printSummary } = await import("./ui/prompt.mjs");
        await generateMcp({ sourceRoot, target: options.target, mcpServers: options.mcpServers.length > 0 ? options.mcpServers : DEFAULT_MCP_SERVERS, mcpValues: await readGeneratedMcpValues(options.target), yes: options.yes, dryRun: options.dryRun, output: { summary: printSummary, warn: console.warn } });
        break;
      }
      case "rules": {
        const { applyEccRules } = await import("./ecc/rules.mjs");
        const { printSummary } = await import("./ui/prompt.mjs");
        await applyEccRules({ target: options.target, dryRun: options.dryRun, output: { summary: printSummary } });
        break;
      }
      case "doctor": {
        const { doctorProject } = await import("./doctor.mjs");
        const { printDoctor } = await import("./ui/reports.mjs");
        await doctorProject(options.target, { verbose: options.verbose, output: { doctor: printDoctor } });
        break;
      }
      default:
        console.error(`Unknown command: ${options.command}`);
        process.exit(2);
    }
  } catch (error) {
    console.error(`\nERROR: ${error.message}`);
    if (process.env.DEBUG) console.error(error.stack);
    process.exit(1);
  }
}

main();
