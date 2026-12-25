# Repo Pattern Setup Guide

## Setup

Run interactive setup when you want to choose workflow, rules, MCP servers, optional skills, provider settings, effort, permissions, and attribution in one terminal wizard. On Claude Code v2.1.257+, enabling bypass permissions requires explicit confirmation. If you select **Yes**, setup sets `permissions.defaultMode` to `bypassPermissions` in `~/.claude/settings.json`, creating the file if necessary and preserving other settings. This applies to every project, not only the target. Setup leaves the file untouched if it cannot read or parse it, bypass is explicitly disabled, or it detects a concurrent edit:

```bash
node bin/repo-pattern.mjs setup --target /path/to/project
```

For a fresh interactive setup without `--mcp`, the MCP page starts with `context7` and `hindsight` selected. Deselect `hindsight` to skip project memory setup. The page groups choices as:

- **Core / Must have:** `context7`, `hindsight`
- **Search tools:** `tavily`
- **Development tools:** `gitnexus`, `chrome-devtools`, `playwright`
- **UI / shadcn:** `shadcn`, `shadcn-studio`

Group headings are labels, not selectable choices. Use `↑`/`↓` to move, `Space` to toggle servers or rules, `Enter` to continue, `←` to go back, and `Esc` or `Ctrl+C` to cancel. An empty MCP selection is valid.

### Language servers

After ECC rule selection and before MCP selection, choose **Install language servers (LSP)**. Python, TypeScript/JavaScript, and Rust are optional. Detected languages are marked but not selected automatically. After confirmation, setup checks for the selected binaries, installs missing ones with npm global or rustup, and enables the corresponding official plugins locally in the target repository. Setup never uses `sudo`. Skipping this page does not remove existing tools or plugins. `--dry-run` previews the LSP actions without running them.

For scripted setup, pass repeatable flags such as `--yes --with-lsp typescript --with-lsp rust`. Without `--with-lsp`, scripted setup does not install language servers. After installation, start a new Claude Code session or run `/reload-plugins`.

## Scripted setup

`setup --yes` is non-interactive. Without any `--mcp` flags, it uses `context7`, `tavily`, and `gitnexus`:

```bash
node bin/repo-pattern.mjs setup --target /path/to/project --yes
```

Use repeatable `--mcp` to select exact servers. Repeated names are deduplicated in first-occurrence order.

```bash
node bin/repo-pattern.mjs setup --target /path/to/project \
  --mcp context7 \
  --mcp playwright \
  --mcp shadcn-studio \
  --setup-pipeline ecc \
  --yes
```

Available setup pipelines:

- `ecc` (default): project-scoped ECC.
- `gstack`: project-local gstack at `.claude/skills/gstack`.
- `both`: ECC plus project-local gstack.
- `none`: base workspace without ECC or gstack.

### Default comment review

Every pipeline installs the project rule `.claude/rules/comment-review.md` and the read-only `.claude/agents/comment-sicko.md` reviewer. During the project's code review step, the rule asks Claude to delegate a separate pass over the same diff. It does not replace `/code-review` or register a hook.

The reviewer reports redundant narration, misleading workaround explanations, and constraints that code or tests could enforce. It works across languages and keeps useful API contracts, safety documentation, legal notices, and external constraints. It reports findings without editing files. Setup preserves existing local variants and reports conflicts instead of overwriting them.

Matt Pocock's Skills is an independent workflow checkbox and CLI boolean. The four combinations below keep the existing pipeline unchanged:

```bash
node bin/repo-pattern.mjs setup --setup-pipeline none --with-matt-pocock-skills --yes
node bin/repo-pattern.mjs setup --setup-pipeline ecc --with-matt-pocock-skills --yes
node bin/repo-pattern.mjs setup --setup-pipeline gstack --with-matt-pocock-skills --yes
node bin/repo-pattern.mjs setup --setup-pipeline both --with-matt-pocock-skills --yes
```

This writes project-local `enabledPlugins["mattpocock-skills@mattpocock"]` and the `mattpocock` Git marketplace entry. It configures the plugin; it does not install or download it, copy skill files, or run a skill. Open a new Claude Code session and run `/mattpocock-skills:setup-matt-pocock-skills` manually. Deselecting Matt on a later setup removes only those two managed entries and preserves unrelated settings, caches, global installs, and user-scope configuration. `--dry-run` reports planned configuration only and writes nothing.

`gstack` requires Git and Bun v1.4.2+ on `PATH`. repo-pattern never downloads Bun or provisions, discovers, or launches a browser. Setup invokes the pinned upstream checkout's `setup --local --no-browser` from the target project, preserving upstream skill publication, renders, and links instead of rewriting copies. Upstream local mode is deprecated but remains the selected project-local installation mode. The installer uses project-local state and an isolated home/configuration; team mode, harness autodetection, OS font installation, and the upstream aside probe are disabled. The previous checkout and installation artifacts are retained for rollback while the installer runs against stable final paths. Setup persists only the non-browser project-local gstack runtime environment and the upstream per-install render path in `.claude/settings.json` so later hooks use the same installation identity. Supplied `GSTACK_CHROMIUM_PATH` and custom `PLAYWRIGHT_BROWSERS_PATH` values are preserved; repo-pattern does not generate them, persist them as runtime overrides, or create directories from them. Only conflicting non-browser runtime values block setup; the two exact legacy `PLAYWRIGHT_BROWSERS_PATH` overrides described below are removed.

Browser provisioning is unmanaged. `GSTACK_SKIP_PLAYWRIGHT` is accepted for legacy compatibility but its absence, `0`, or `1` never enables provisioning. Setup and summaries report `browserStatus: "unmanaged"`; existing `browserSkipped` state remains readable but does not select behavior. On repeated setup, repo-pattern removes `PLAYWRIGHT_BROWSERS_PATH` only when it exactly matches a legacy repo-pattern override at `<target>/.repo-pattern-runtime/chromium` or `<target>/.claude/skills/gstack/.repo-pattern-runtime/chromium`. A custom value is preserved and reported as a warning. Browser caches, executables, and profiles are never deleted. An already-running Claude Code session retains inherited environment values, so start a fresh session after migration. Browser workflows require a separately provisioned and configured browser; repo-pattern does not provision or automatically select one for applications or gstack.

On Linux, non-browser runtime failures still require administrator remediation when applicable; setup never runs `sudo` or installs OS packages. A failed preparation preserves the previously installed checkout and upstream-published skills. Legacy synthetic-wrapper installations are unsupported and are not migrated automatically. `--dry-run` previews the opt-out command without running the installer or writing files.

For exact pinned upstream static contract evidence, obtain the pinned setup file from `https://raw.githubusercontent.com/garrytan/gstack/237371474bda407ccd2344f696b9508c55006c2d/setup` and run `node scripts/check-gstack-browser-contract.mjs /path/to/pinned/setup`. This read-only check is not part of normal offline setup tests and does not verify live setup or browser readiness.

## Hindsight project memory

Hindsight is off by default. Select `hindsight` under **Other servers** in the setup wizard, or run:

```bash
node bin/repo-pattern.mjs setup --target /path/to/project --mcp hindsight --yes
```

Add other `--mcp` flags for any servers you want to keep; the list replaces the default selection. Setup reuses an existing staged Hindsight runtime, or installs `@vectorize-io/hindsight-coding-agents@0.9.1` in daemon mode through `npx`. Hindsight setup requires Linux, macOS, or WSL and uses `npx` from your `PATH` and the configured npm registry. The daemon needs `uv` on `PATH`. `--dry-run` does not install anything or change your home configuration.

Setup adds the MCP server and three lifecycle hooks to the target project and removes matching Hindsight hooks and the installer’s `hindsight` MCP registration from Claude Code user scope. This stops that global wiring from running in other projects. The runtime and its preset in `~/.hindsight/coding-agent.json` remain shared across projects. The preset enables session retention, Git commit-message ingestion, and codebase surveys. Automatic reflect runs on the first prompt; Hindsight ignores `autoInjectEveryTurns` in reflect mode.

Setup uses Git from `PATH` to make one temporary shallow clone of the [upstream Hindsight `main` branch](https://github.com/hindsightai/hindsight/tree/main/hindsight-integrations/coding-agents/skill). It reads `hindsight-coding-agent` and `hindsight-coding-agent-setup` from the same commit, validates both `SKILL.md` files, and installs them in the target project's `.claude/skills/`. If Git cannot clone the repository, setup rolls back instead of falling back to raw HTTP. Only after both project copies are in place does setup remove matching installer-owned copies from `~/.claude/skills/`. If a same-named user skill cannot be verified or an existing project skill differs from upstream, setup stops without overwriting it. Move the conflicting skill before retrying. Review the installed `SKILL.md` files before invoking the skills.

Open a new Claude Code session in the target and check `/mcp`, `/hooks`, and `/skills`. To remove the managed project wiring, rerun `setup` without selecting Hindsight. This leaves project skills and the shared runtime in place and does not restore user-scope wiring. The standalone `mcp` command only generates MCP configuration; use `setup` to install or migrate Hindsight.

## GitNexus project agents, skills, and hook

When `setup` selects GitNexus (including the default selection), it copies the [upstream GitNexus `main` branch’s `.claude/agents/` and `.claude/skills/`](https://github.com/abhigyanpatwari/GitNexus/tree/main/.claude) into the project's `.claude/`. Setup does not overwrite existing project files that differ from upstream. Review the downloaded files before invoking them; setup does not execute them.

After the project copies are in place, setup removes direct entries named `gitnexus-*` from the Claude user `skills/` directory (`~/.claude/skills/`, or `$CLAUDE_CONFIG_DIR/skills/` when set). This affects availability in other projects. Back up any customized user skills with that prefix before running setup. Other user skills and user agents remain in place. `--dry-run` does not download or remove anything, and the standalone `mcp` command only generates MCP configuration.

Setup also installs the GitNexus `PreToolUse` hook for `Grep|Glob|Bash` in `.claude/settings.json`, with its launcher and helpers in `.claude/hooks/gitnexus/`. After successful setup it removes the matching legacy registration from Claude user `settings.json`, leaving other hooks and the old launcher files intact. Other projects no longer inherit that registration. Dry runs and setup runs without GitNexus do not migrate the hook.

The upstream PR swarm skill and reviewer agents refer to `pr-swarm-review/` at the upstream repository root. Setup does not copy that directory; the swarm workflow needs those reference files separately.

## Regenerate MCP configuration

`mcp` regenerates `.mcp.json` and `.claude/settings.json` MCP approvals from only the listed servers:

```bash
node bin/repo-pattern.mjs mcp --target /path/to/project \
  --mcp context7 --mcp tavily --mcp gitnexus --yes
```

`mcp --yes` without `--mcp` uses the same Core defaults. An invalid name reports all supported server names.

## Credentials

Interactive setup prompts only for placeholders in the selected MCP definitions. `CONTEXT7_API_KEY` and `TAVILY_API_KEY` are stored only as server environment values in gitignored `.mcp.json`; later setup and MCP runs reuse them.

`ANTHROPIC_AUTH_TOKEN` stays in gitignored `.claude/settings.local.json`. It is never substituted into `.mcp.json`, setup retry state, or repo-pattern locks.

## Agent input sanitization

Full `setup` installs a project-local Node.js `PreToolUse` hook for the `Agent` tool in every setup pipeline. The `^Agent$` matcher limits it to Agent calls. Before execution, it removes only the Agent input's own top-level `effort` and `isolation` fields; all other values, including nested fields, remain unchanged. This means per-Agent effort and isolation selection is unavailable after setup for all providers.

Node.js 20 or newer is already required by repo-pattern and is the only runtime prerequisite for this hook; `jq` is not required. Rerun `setup` to install or repair the hook in an existing project. Setup removes only the exact legacy jq hook and entries marked `_repo_pattern_source: "agent-input-sanitization"` when reconciling the managed entry.

This hook applies only to the `Agent` tool input. It is not a general worktree-prevention mechanism and does not block worktree creation through Bash, Git, another tool, or provider-specific behavior. The hook does not guarantee that every Claude Code version or provider applies updated input identically.

## Generated workspace

`setup`:

1. Audits the target.
2. Preserves an existing root `CLAUDE.md` or creates an empty one.
3. Creates `.claude/` from `.claude.example/`.
4. Generates `.mcp.json` and synchronizes `enabledMcpjsonServers`.
5. Writes `.repo-pattern/.repo-pattern.json` and `.repo-pattern/.repo-pattern.lock.json` without credential values.
6. Applies the selected ECC/gstack pipeline, rules, and optional skills.
7. Runs `doctor` after successful setup.

### Shared Git ignore rules

Setup maintains one managed agent/runtime block and ensures `/.gstack/tmp/` is present in the checkout's root `.gitignore`, regardless of the selected integrations. Reruns update that block without duplicating it. Existing rules outside the block and all rules in `.git/info/exclude` are preserved. Cleanup retains the block. Setup in a linked worktree writes to that worktree's checkout, not to shared Git metadata.

All managed patterns are anchored at the **Git repository root**, even when `--target` points to a subdirectory. For example, setup targeting `packages/app` ignores root `/AGENTS.md`, not `/packages/app/AGENTS.md`. Check nested generated configuration with `git status --untracked-files=all` before committing.

Ignore rules do not hide changes to tracked files; setup warns without changing tracking. Outside Git, setup writes the rules to `--target`'s `.gitignore` without initializing a repository. An unusable `.gitignore` stops setup before agent configuration is created. On provisioning failure, rollback restores the previous `.gitignore` or its prior absence unless the file was edited during setup.

### Commit-message attribution protection

Setup installs a local, bypassable `commit-msg` hook when the target is a Git worktree. It requires Node.js 20 or newer on `PATH` and reads the managed mode from `.claude/settings.json`:

- `off` removes exact Claude co-author trailers from the message before commit.
- `on` preserves trailers.
- `custom` preserves trailers and keeps the configured custom attribution behavior.

Fresh installations use three files in the effective directory reported by `git rev-parse --git-path hooks`: an executable POSIX shell launcher `commit-msg`, its Node.js ESM payload `commit-msg.repo-pattern.mjs`, and the preserved original-hook backup `commit-msg.repo-pattern-original`. The launcher uses Node.js 20 or newer from `PATH`, independently of the project's package module type. Rerunning setup validates the complete managed set without rewriting an intact installation.

Rerunning setup automatically upgrades intact released repo-pattern v1 hooks to v2 without a legacy warning. Setup verifies the complete v1 script and its original-hook fingerprint, preserves `commit-msg.repo-pattern-original` bytes and permissions, publishes the ESM payload, then replaces the launcher last. Failures before launcher replacement leave the v1 hook and backup unchanged. Modified, incomplete, or unverifiable v1 installations still produce a conflict warning and are not overwritten. This is not a multi-file atomic transaction or protection against arbitrary concurrent external edits.

An existing executable `commit-msg` hook runs once before cleanup. Its arguments, environment, working directory, output, and rejection status are preserved. Unknown, modified, non-regular, symlinked, or unavailable effective hook paths are refused rather than overwritten; setup reports a warning with recovery guidance. Linked worktrees use the committing worktree's settings while sharing the effective hook when Git does so.

The hook is local-only. Git does not enforce it on a server, and `git commit --no-verify` bypasses it. To recover a refused installation, inspect the effective path from `git rev-parse --git-path hooks`, restore or remove the conflicting hook through its owner, then rerun setup. Do not delete an unknown backup or wrapper as part of recovery.

Generated local files are gitignored:

```text
.claude/settings.json
.claude/settings.local.json
.mcp.json
.repo-pattern/.repo-pattern.lock.json
```

## Migration and validation

Inspect an existing project before taking over old Claude runtime surfaces:

```bash
node bin/repo-pattern.mjs audit --target /path/to/project
node bin/repo-pattern.mjs setup --target /path/to/project \
  --mcp context7 --mcp tavily --mcp gitnexus --migrate --yes
node bin/repo-pattern.mjs doctor --target /path/to/project
```

Legacy retry or lock state from earlier releases is rejected before setup writes anything. Rerun setup and choose MCP servers explicitly.

## Optional skills

Interactive setup groups optional skills by design/frontend, project patterns, documentation, and terminal workflow. Select them with the wizard or use scriptable flags:

```bash
node bin/repo-pattern.mjs setup --target /path/to/project \
  --with-skills taste,nextjs-pattern,herdr --yes
```

Locally copied optional skills fetch the latest commit only on a fresh install or replacement. Rust, Next.js, FastAPI, and `document-specialist` use upstream `main`; `huashu-design` and the Herdr skill use `master`. Setup records the installed commit in project metadata and does not contact upstream for retained installations. Repairing an incomplete project pattern replaces the bundle from one commit; setup reports conflicts rather than overwriting modified or unmanaged destinations. Marketplace plugins and the bundled Herdr hook are unaffected.

Project patterns are opt-in and include their own project rules even with `--setup-pipeline none`:

| Selection | Under `.claude/skills/` | Under `.claude/rules/` |
| --- | --- | --- |
| `rust-web-service-pattern` | `rust-web-service-pattern/` | `rust-web-service/` |
| `nextjs-pattern` | `nextjs-pattern/`, `shadcn/` | `nextjs-pattern/`, `shadcn/` |
| `fastapi-pattern` | `fastapi-pattern/` | `fastapi-pattern/` |

The Rust, Next.js, and FastAPI skills require `references/`, `scripts/`, and `template/` alongside `SKILL.md`. If a selected bundle is missing one of these directories, setup replaces it from one upstream commit when the existing destinations still match their recorded fingerprints. For this repair, modified or unmanaged destinations are preserved and reported as conflicts.

FastAPI keeps a second copy of its rules inside the skill so upstream review links still work. To migrate an older standalone FastAPI installation, rerun setup with `fastapi-pattern` selected. Setup verifies the entire old skill against the upstream commit recorded when it was installed. Edited or unverifiable installations and unmanaged project rules are left untouched and reported as conflicts. `--dry-run` previews the conditional migration without fetching or verifying the old commit.

To upgrade a previously managed Next.js skill, rerun the wizard with `nextjs-pattern` selected, or run `repo-pattern setup --with-skill nextjs-pattern --yes` in the target project. With `--yes`, also pass your usual pipeline and any other optional skills you want to keep. Setup backs up and replaces the managed legacy Next.js directory, even if edited. It preserves other conflicting destinations and reports their paths. On deselection it removes only unchanged managed destinations. Add `--dry-run` to preview the changes.

Use `repo-pattern help` for the complete option list.
