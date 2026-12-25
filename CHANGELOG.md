# Changelog

## [1.3.12] - 2026-12-25

### Fixed

- Install both Hindsight companion skills from the same commit using one temporary shallow clone of upstream `main`, instead of two raw HTTP downloads. Setup validates both files before installation, preserves conflicting local skills, and rolls back if the clone fails. The Hindsight runtime and MCP configuration are unchanged. ([#171](https://github.com/NegiKirin/repo-pattern/pull/171))

## [1.3.11] - 2026-12-25

### Changed

- Install `fastapi-pattern` as a bundle: the skill resources and project rules come from one upstream commit, with a copy of the rules inside the skill to preserve relative links. Setup migrates standalone installs only when their contents match the recorded commit and the project rules destination does not conflict. Complete bundles are retained without fetching. ([#169](https://github.com/NegiKirin/repo-pattern/pull/169))

## [1.3.10] - 2026-12-15

### Fixed

- Install and validate `references/`, `scripts/`, and `template/` for the Rust and Next.js project-pattern skills. Repair unmodified, managed bundles that lack these directories by replacing the whole bundle from a single upstream commit. Complete bundles are retained without fetching, and locally modified or unmanaged bundles are not overwritten. ([#167](https://github.com/NegiKirin/repo-pattern/pull/167))

## [1.3.9] - 2026-12-15

### Fixed

- Install the optional Herdr skill from its new upstream directory, `skills/herdr/`, while keeping the installed path `.claude/skills/herdr/SKILL.md` unchanged. ([#165](https://github.com/NegiKirin/repo-pattern/pull/165))

## [1.3.8] - 2026-12-15

### Changed

- Fetch the latest commit from the configured upstream branch for the six directly downloaded optional skills, only when installing or replacing them. Record the installed SHA and keep existing installations without fetching on ordinary setup reruns. Marketplace plugins and the vendored Herdr hook are unchanged. ([#163](https://github.com/NegiKirin/repo-pattern/pull/163))

## [1.3.7] - 2026-12-15

### Changed

- Adapt the upstream Comment Sicko agent for read-only review. It verifies why comments and lint suppressions exist before recommending removal and flags workarounds for root-cause fixes.

## [1.3.6] - 2026-12-14

### Added

- Install a comment-review rule and the read-only `comment-sicko` agent by default in every setup pipeline. The agent independently reviews changed comments across languages and complements the existing code review. ([#160](https://github.com/NegiKirin/repo-pattern/pull/160))

## [1.3.5] - 2026-12-13

### Added

- Add opt-in setup for Python, TypeScript/JavaScript, and Rust language servers and their official Claude Code plugins. Choose LSPs after ECC rules and before MCP, or use repeatable `--with-lsp` flags in scripted setup. ([#158](https://github.com/NegiKirin/repo-pattern/pull/158))

## [1.3.4] - 2026-12-13

### Changed

- Remove the default confirmation rules for `rm`, `chmod`, and `chown` from newly generated settings. Existing settings are unchanged. ([#156](https://github.com/NegiKirin/repo-pattern/pull/156))

### Fixed

- Apply explicit setup consent for bypass mode to existing user settings without dropping unrelated keys. ([#155](https://github.com/NegiKirin/repo-pattern/pull/155))

## [1.3.3] - 2026-12-13

### Added

- Add Hindsight project memory setup and install its companion skills at project scope. ([#148](https://github.com/NegiKirin/repo-pattern/pull/148), [#149](https://github.com/NegiKirin/repo-pattern/pull/149))

### Changed

- Install GitNexus assets and hooks at project scope. ([#150](https://github.com/NegiKirin/repo-pattern/pull/150), [#151](https://github.com/NegiKirin/repo-pattern/pull/151))
- Write setup-managed ignore rules, including `/.gstack/tmp/`, to the checkout's root `.gitignore` instead of `.git/info/exclude`. Existing local rules are left untouched. ([#152](https://github.com/NegiKirin/repo-pattern/pull/152))
- Group Tavily under Search tools and GitNexus under Development tools. Fresh interactive setup preselects Context7 and Hindsight; scripted defaults are unchanged. ([#153](https://github.com/NegiKirin/repo-pattern/pull/153))

## [1.3.2] - 2026-12-09

### Fixed

- Prevent duplicate React key warnings in the setup wizard when the Project patterns summary spans multiple rows. ([#146](https://github.com/NegiKirin/repo-pattern/pull/146))

## [1.3.1] - 2026-12-09

### Added

- Add the opt-in `rust-web-service-pattern` skill and its project rules. Expand `nextjs-pattern` to install both Next.js and shadcn skills and rule sets. Both bundles work without ECC, including with `--setup-pipeline none`. ([#144](https://github.com/NegiKirin/repo-pattern/pull/144))
- Show project-pattern install, replacement, and removal paths in `--dry-run` without writing files. Doctor reports missing managed bundle directories.

### Fixed

- Back up and replace repo-pattern-managed legacy Next.js installs, even when edited. Keep modified or unmanaged destinations outside that exception, preserve unrelated rules during migration, and roll back skills, rules, and setup metadata if bundle setup fails.
- Restore saved optional skill selections in the wizard. Noninteractive setup still uses only the selections passed on the current invocation.

## [1.3.0] - 2026-12-05

### Added

- Install repository-local Git excludes during setup without modifying shared `.gitignore` rules. Managed patterns are anchored at the Git repository root, including when setup targets a subdirectory.

### Changed

- Leave gstack browser provisioning unmanaged. Setup no longer downloads or discovers a browser, and doctor no longer checks browser readiness.
- Use the published `gitnexus` package for the GitNexus MCP server.
- Raise the default `autoCompactWindow` to `230000`.

### Fixed

- Remove only known legacy browser path overrides on setup reruns, preserving custom paths and existing browser files.
- Preserve single-line input in the interactive setup wizard.

## [1.2.10] - 2026-12-04

### Changed

- Speed up the test suite while preserving setup, CLI, and terminal UI coverage.
- Expose non-rendering doctor inspection reports with explicit diagnostic metadata while preserving existing command output and repair guidance.
- Represent audit warnings as structured findings with stable IDs while preserving classifications and legacy rendering.

### Fixed

- Correct V8 coverage aggregation across test processes.
- Keep doctor inspection read-only by using in-memory Chromium probe HTML, with regression coverage for filesystem safety.

## [1.2.9] - 2026-12-03

### Added

- Select Matt Pocock's Skills independently alongside ECC and gstack in the setup wizard, or opt in with `--with-matt-pocock-skills`.
- Configure the project-local Matt Pocock plugin and marketplace without downloading or installing the plugin, running its setup skill, or changing global configuration.
- Cover setup progress failure propagation, terminal-state preservation, and all eight ECC/gstack/Matt workflow combinations.

### Fixed

- Preserve Matt Pocock Skills selections across setup retries while allowing explicit CLI opt-in to override a saved disabled choice.
- Synchronize workflow keyboard tests with React render and input subscription effects instead of fixed delays, preserving selection assertions and renderer cleanup.

### Removed

- Remove obsolete commit-message hook and Agent input sanitization planning documents.

## [1.2.8] - 2026-12-01

### Fixed

- Run managed commit-message hooks correctly in ESM projects using a shell launcher and an explicit `.mjs` payload.
- Automatically upgrade intact, verified repo-pattern v1 hooks during setup without the legacy warning.
- Preserve original hook bytes, permissions, exit status, and safe failure handling; modified or unverified installations remain conflicts.

## [1.2.7] - 2026-11-26

### Added

- Strip unsupported Agent isolation and effort settings during project setup while preserving unrelated inputs, hooks, and workspace state.

### Changed

- Reconcile the managed Agent hook across every setup pipeline, migrate only the exact legacy jq hook, and keep setup rollback and symlink protections intact.

## [1.2.6] - 2026-11-26

### Added

- Protect commit messages from unwanted Claude co-author attribution during setup while preserving existing commit hooks and linked-worktree behavior.

### Removed

- Remove obsolete interactive-setup planning documents.

## [1.2.5] - 2026-11-25

### Changed

- Streamline interactive setup by showing bypass-permission scope and overwrite behavior in the selection prompt, without asking for duplicate confirmation.
- Keep setup audits quiet during interactive provisioning while preserving their safety decisions.

## [1.2.4] - 2026-11-19

### Added

- Run the complete native test suite with migrated coverage, fixture-backed setup checks, and evaluation selection support.

### Changed

- Keep runtime modules focused by moving interactive presentation and migrated self-check behavior into dedicated test and UI modules.

### Fixed

- Pin gstack checkouts consistently during validation, preview, cloning, and upgrade operations, while preserving user changes on invalid replacements.

## [1.2.3] - 2026-10-07

### Added

- Group `repo-pattern doctor` results by workspace area and show actionable repair guidance, with `--verbose` available for successful checks.

### Changed

- Use the existing Ink and React terminal UI for interactive doctor output while keeping concise plain-text output for CI and non-TTY environments.

## [1.2.2] - 2026-10-05

### Fixed

- Complete project-local gstack setup with executable browse, design and PDF runtimes, project-managed Chromium, and readiness checks in `repo-pattern doctor`.
- Preserve browser-skip settings across sessions. This release's optional Chromium provisioning is retired; current setup leaves browser provisioning unmanaged regardless of `GSTACK_SKIP_PLAYWRIGHT`.
- Resolve generated skill sections and safety hooks correctly, including project paths with spaces and apostrophes.
- Preserve existing installations and project files when runtime preparation fails, and keep concurrent backup operations separate.

## [1.2.1] - 2026-10-04

### Fixed

- Remove standalone generated Claude Code attribution even when the robot prefix is absent, while preserving inline text and configured attribution modes.

## [1.2.0] - 2026-10-03

### Added

- Select Herdr during fresh setup to install its project-local session integration, without installing the Herdr binary or changing global Claude Code settings.
- Preview the Herdr script and hook registration with dry-run. The integration reports main Claude sessions only and safely skips execution outside Herdr or when its socket is unavailable.

### Fixed

- Preserve unrelated project settings when generating shared Claude Code settings, and deduplicate Herdr session hooks without removing other hooks.

## [1.1.0] - 2026-10-03

### Added

- Upgrade project-local gstack installations with `repo-pattern upgrade-gstack`, preserving the previous installation when validation fails.

### Fixed

- Keep careful, guard, and freeze hooks and their shared state project-local across setup, repair, and upgrade, including project paths with spaces and apostrophes.
- Reject missing or invalid safety dependencies before reporting setup or upgrade success, preserve foreign skills and unrelated hooks, and report incomplete rollback with a retained recovery snapshot.

## [1.0.1] - 2026-09-29

### Changed

- Generate a root `.gitignore` that covers common operating-system files, environment secrets, coding-agent state, local databases, and standard build artifacts across supported ecosystems.

## [1.0.0] - 2026-09-29

### Changed

- Choose MCP servers directly with repeatable `--mcp <name>` options. Scripted setup and MCP regeneration default to Context7, Tavily, and GitNexus when no server is named.
- Group interactive MCP choices while allowing an empty selection, and show newly added catalog servers under Other servers.

### Removed

- Remove MCP profiles and their configuration files. Existing profile-based retry or lock state now stops before writes and tells users to rerun setup with explicit server choices.

### Added

- Add the `shadcn-studio` MCP server definition.

## [0.2.22] - 2026-09-19

### Changed

- Keep the configured Haiku model for applicable ordinary Claude Code subagents, even when an agent declares a different model.
- Block Claude Code conversation-fork agents in generated project settings.

### Fixed

- Remove generated Claude attribution from PR, merge-request, and commit message files before they are submitted.

## [0.2.21] - 2026-09-19

### Changed

- Set conservative default limits for concurrent subagents, delegation depth, and tool calls in generated local settings.
- Explain in the setup wizard that Claude Code v2.1.257+ ignores project-configured bypass mode.
- Allow generated workspaces to use general-purpose Claude Code subagents.

## [0.2.20] - 2026-09-19

### Fixed

- Accept the valid final Ink `Setup complete` frame in interactive provisioning checks, avoiding CI-only timing failures.

## [0.2.19] - 2026-09-19

### Fixed

- Remove timing-dependent spinner-frame assertion so interactive provisioning checks pass in GitHub Actions.

## [0.2.18] - 2026-09-19

**Set up a project in one persistent Ink terminal wizard, from workflow choices through live provisioning.**
**Enter MCP and third-party provider credentials safely, keep in-progress edits while navigating, and reuse saved MCP secrets without exposing them.**

### Added

- Add grouped MCP-secret and provider/model input screens with visible field navigation, profile details, and MCP server descriptions.
- Show live `ink-spinner` setup progress inside the wizard after confirmation.

### Changed

- Keep setup choices in a single bordered Ink + React interface with a branded header, installed repo-pattern version, Claude Code version, and back navigation.
- Preserve typed grouped-field drafts when moving with arrow keys; saved secrets remain masked with length-matched bullets.

### Fixed

- Reject blank MCP secrets instead of writing display placeholders as credentials.
- Keep interactive completion focused on the wizard instead of printing separate status, target, and next-step rows.

## [0.2.17] - 2026-09-18

**Interactive setup now uses a persistent Ink + React wizard.**
**MCP profiles and every available MCP server are documented in the README.**

### Added

- Add a single-screen interactive setup wizard with back navigation, retry and migration choices, secret masking, and mounted interaction coverage.
- Show repo-pattern and installed Claude Code versions in the wizard header.
- Add an MCP profile matrix and descriptions of Chrome DevTools, Context7, GitNexus, Playwright, shadcn, and Tavily.

### Changed

- Order setup as workflow, optional ECC rules, MCP selection and values, optional skills, local provider settings, effort, permissions, and attribution.
- Enable gstack plan-tune hooks automatically and keep ECC rules available independently of the ECC workflow.

## [0.2.16] - 2026-09-18

**Web and full MCP profiles can now generate the shadcn MCP server.**

### Added

- Add shadcn to the web and full MCP profiles, with custom setup selection through the existing server catalog.

### Changed

- Document shadcn profile output and verify its generated configuration and server ordering.

## [0.2.15] - 2026-08-29

**Setup now lets you choose Claude Code's effort level before provisioning.**
**The chosen level survives retries and never leaks into provider environment settings.**

`repo-pattern setup` now presents a terminal-native picker for `low`, `medium`, `high`, `xhigh`, `max`, and `ultracode`. It starts at `medium`, works with arrow keys and Enter, and uses a compact one-line display in narrow terminals. Scripted, redirected, and `--yes` runs stay non-interactive and use `medium` without printing a picker.

### The setup numbers that matter

These checks come from `npm test` and `npm run test:coverage`.

| Metric | Before | After | Δ |
| --- | ---: | ---: | ---: |
| Available effort choices | 0 | 6 | +6 |
| Default effort for new and scripted setup | implicit high | medium | changed |
| Settings locations for effort | 0 | 1 top-level field | +1 |
| Self-check aggregate line coverage | 100% | 100% | 0 |

The selection is stored only as `settings.local.json.effortLevel`, so provider variables, plugins, and workflow configuration keep their existing meaning.

### What this means for repo-pattern users

Run `repo-pattern setup`, choose the effort level that fits the work, and continue as usual. A retry keeps the prior choice. Existing scripts require no changes and receive the `medium` default.

### Itemized changes

### Added

- Add a cross-platform raw-terminal effort picker to interactive setup.
- Persist the selected effort level through setup retries and local settings generation.

### Changed

- Default new local settings and non-interactive setup to `medium`.
- Preserve unrelated local settings and `env` values while writing top-level effort.

## [0.2.14] - 2026-08-28

**Setup removes generated attribution lines before Bash commands run.**
**Existing hooks stay in place while repo-pattern maintains its own entry.**

Every project initialized or updated with `repo-pattern` now receives a managed Bash hook that removes whole `🤖 Generated with` lines from commands before Claude Code executes them. It handles both normal newlines and literal `\n` separators, without changing indented or inline text. Re-running setup or changing attribution repairs the hook and preserves gstack and third-party hooks.

### The setup numbers that matter

These checks come from `npm test` and `npm run pack:dry`.

| Metric | Before | After | Δ |
| --- | ---: | ---: | ---: |
| Managed attribution hooks after setup | 0 | 1 | +1 |
| Supported logical-line separators | 0 | 2 | +2 |
| Unrelated hook events preserved | 0 | 2 tested | +2 |

You can turn commit attribution off, on, or custom and still get the same Bash cleanup. Run `repo-pattern setup` or update commit attribution in an initialized project to install or repair it.

### Itemized changes

### Added

- Install a managed Bash `PreToolUse` hook that removes standalone generated-attribution lines.
- Repair the owned hook and its settings entry during setup and attribution updates.

### Changed

- Preserve gstack and third-party hooks across setup, attribution updates, audit, and Doctor validation.
- Include the hook template in the published npm package.

## [0.2.13] - 2026-08-05

**Release checks now simulate interactive terminals without inheriting GitHub Actions CI mode.**

### Fixed

- Keep interactive setup tests deterministic under `CI=true` while retaining durable non-interactive output for CI runs.
- Treat `CI` as non-interactive even when both standard streams report TTY support.

## [0.2.12] - 2026-08-05

**Synchronize the package and GitHub release stream after the prior `v0.2.11` release.**

### Fixed

- Align the published package version with the next unreleased patch slot, `0.2.12`.

## [0.2.10] - 2026-08-05

**MCP setup now starts with the profile that fits the project.**
**Legacy filesystem and sequential-thinking servers are gone.**

New setup runs choose `web` for frontend, full-stack, and Node projects, while backend and unmatched projects use `backend`. The supported profiles now contain only Context7, Tavily, Playwright, Chrome DevTools, and GitNexus in their intended order. Existing generated workspaces are cleaned when MCP is regenerated: obsolete server entries and enabled-server state are replaced, while Context7 and Tavily credentials stay intact. Retrying an older interrupted setup that named `minimal` now continues with `backend`.

### The MCP numbers that matter

These checks come from `npm test`, including the migrated MCP profile and CLI contract tests under `test/`.

| Metric | Before | After | Δ |
| --- | ---: | ---: | ---: |
| Supported MCP profiles | 5 named profiles | 4 named profiles | -1 |
| Legacy MCP definitions | 2 | 0 | -2 |
| Default custom MCP servers | Context7, filesystem | Context7, Tavily | updated |
| Regenerated legacy server entries | retained | removed | fixed |

The setup command now makes a useful default choice without retaining removed configurations. Use `repo-pattern mcp --profile web` when you want an explicit standalone MCP regeneration.

### What this means for repo-pattern users

Run `repo-pattern setup` for the project-appropriate default, or name one of `web`, `backend`, `research`, `full`, or `custom`. Replace scripts that pass `--profile minimal` with `--profile backend` before upgrading.

### Itemized changes

### Changed

- Select `web` for detected frontend, full-stack, and Node projects when `setup` has no profile argument; default other projects and direct `setupProject()` calls to `backend`.
- Update the approved MCP profile server lists and their generated order.
- Make custom MCP selection start with Context7 and Tavily.
- Preserve Context7 and Tavily credentials when regenerating MCP configuration.

### Removed

- Remove the `minimal` MCP profile.
- Remove the legacy `filesystem` and `sequential-thinking` server definitions.

### Fixed

- Migrate interrupted setup locks that reference the removed `minimal` profile to `backend` without losing custom server selections.
- Replace stale legacy MCP configuration and enabled-server state during regeneration.

## [0.2.9] - 2026-08-03

**Interactive setup now shows three concise group spinners, then one clear result.**
**Dry runs preview the same plan without touching the target project.**

After confirming an interactive setup, users now see three group spinners—ECC & gstack, Extended skills, and Setup—followed by a compact completion panel. Setup still creates the same workspace, validates it with Doctor, preserves backups and rollback, and keeps verbose output for `--yes`, noninteractive, and redirected runs. Interactive failures stop the affected group before showing the cause, rollback result, backup path when available, and recovery steps.

### The setup numbers that matter

These checks come from the reproducible `npm test` self-check suite, including `scripts/self-check/interactive-provision.mjs` and `scripts/self-check/progress.mjs`.

| Metric | Before | After | Δ |
| --- | ---: | ---: | ---: |
| Interactive progress groups after confirmation | multiple durable outputs | 3 | grouped |
| Completion-panel fields | expanded setup details | 3 required, 1 optional warning | compact |
| Interactive dry-run filesystem writes | 0 | 0 | 0 |
| Terminal streams required for ANSI output | 1 | 2 | +1 |

The setup screen now stays focused while preserving the diagnostics needed to recover from a failed run. A dry run follows the full setup plan and labels each operation as a preview.

### What this means for repo-pattern users

Interactive setup is easier to follow, especially for ECC, optional skills, and gstack pipelines that used to produce several status panels. Use `repo-pattern setup` normally. Use `--dry-run` to inspect the complete plan without creating files.

### Itemized changes

### Changed

- Show confirmed interactive setup as three Clack group spinners—`ECC & gstack`, `Extended skills`, and `Setup`—followed by a compact `Setup complete` panel.
- Keep verbose setup, MCP, ECC, gstack, backup, and Doctor output for `--yes`, CI, noninteractive, and redirected execution.
- Require both standard input and standard output to be TTYs before emitting ANSI control sequences.

### Fixed

- Preserve full interactive dry-run progress while preventing filesystem writes and false backup-created messages.
- Stop group spinners before failure diagnostics, rollback results, backup locations, and recovery guidance.
- Persist successful setup status before rendering the visible success panel.
- Reject destination symlinks during recursive copies so setup cannot write outside the target workspace.
- Avoid duplicate durable `100%` progress lines when file copies finish.

## [0.2.8] - 2026-08-01

**New workspaces start without an arbitrary subagent session ceiling.**

Fresh `repo-pattern setup` runs no longer write a default `CLAUDE_CODE_MAX_SUBAGENTS_PER_SESSION` value. Claude Code can use its own session behavior unless the user chooses an explicit limit. Existing generated settings are not migrated, and setup still preserves user-provided values.

### The setup numbers that matter

These figures come from `.claude.example/settings.local.example.json` and the reproducible `npm test` self-check suite.

| Metric | Before | After | Δ |
| --- | ---: | ---: | ---: |
| Default subagent session limit | 4 | unset | removed |
| Explicit override scenarios preserved | 3 | 3 | 0 |
| Test line coverage | 100% | 100% | 0 |

The template drops one default without removing the supported setting. Users who need a fixed cap can still configure one explicitly.

### What this means for repo-pattern users

New projects no longer inherit a four-subagent session ceiling from repo-pattern. Run `repo-pattern setup` normally, or set `CLAUDE_CODE_MAX_SUBAGENTS_PER_SESSION` yourself when your workflow needs a specific limit.

### Itemized changes

### Changed

- Removed the default `CLAUDE_CODE_MAX_SUBAGENTS_PER_SESSION` value from new local settings templates.
- Preserved explicit user-provided session limits during setup and retries.

## [0.2.7] - 2026-08-01

**Interactive setup progress now stays ordered and readable from start to finish.**

### Changed

- Predeclare setup operations in plan order so every progress row remains stable while work runs concurrently.
- Keep completed, failed, and skipped operations visible in one multiline live region, with Setup as the final row.
- Preserve durable milestone output, weighted aggregate progress, rollback behavior, and existing setup APIs.

### Tests

- Added regression coverage for ordered rows, terminal states, live-region redraw and flush behavior, throttling, weighted progress, and late updates.

## [0.2.6] - 2026-07-31

**Interactive provider defaults are easier to replace without accidental edits.**

### Changed

- Show Anthropic URL and model defaults as placeholders in fresh interactive setup, so users can type replacements directly or press Enter to accept the defaults.
- Preserve valid provider values as editable inputs on reruns while falling back to placeholders for empty or invalid values.
- Keep `ANTHROPIC_AUTH_TOKEN` masked and preserve non-interactive `setup --yes` behavior.

### Tests

- Added self-check coverage for fresh placeholders, valid rerun values, invalid persisted values, and empty-input fallback resolution.
- Corrected the package version to npm-compatible SemVer for release publication.

## [0.2.5] - 2026-07-31

**Setup output now stays readable when progress meets diagnostics.**
**Interactive progress bars close cleanly before ordinary terminal output.**

The setup command now terminates an active ANSI progress line before backups, warnings, summaries, cleanup messages, and other regular output. This keeps diagnostics and progress visually separate in interactive terminals without changing non-interactive output, dry-run behavior, rollback, or credential handling.

### The setup numbers that matter

These figures come from the reproducible `npm test` self-check suite on this branch.

| Metric | Before | After | Δ |
| --- | ---: | ---: | ---: |
| ANSI output boundary regressions covered | 0 | 2 | +2 |
| Runtime dependencies | 1 | 1 | 0 |

The progress bar no longer runs directly into the next log message. Run `npm test` to verify the boundary checks.

### What this means for repo-pattern users

Interactive setup logs remain readable when progress updates are followed by warnings or summaries. No configuration change is required. Run `repo-pattern setup` as usual.

### Itemized changes

### Fixed

- Closed active ANSI progress output before unrelated terminal messages and summaries.
- Added regression coverage for interleaved output and aggregate completion rendering.

## [0.2.4] - 2026-07-31

**Setup progress is now visible from start to finish.**  
**Resource-heavy setup work reports real progress instead of waiting silently.**

Setup now shows weighted progress for workspace generation, MCP configuration, ECC, gstack, local skills, and migration backups. Interactive terminals get updating progress bars, while logs and CI receive durable milestone lines. Git downloads expose their current phase without claiming completion before the process exits. Rollback, dry-run output, diagnostics, and credential isolation remain unchanged.

### The setup numbers that matter

These figures come from the reproducible `npm test` self-check suite on this branch.

| Metric | Before | After | Δ |
| --- | ---: | ---: | ---: |
| Setup progress stages | 0 | 5 | +5 |
| Durable progress milestones | 0 | 5 | +5 |
| Runtime dependencies | 1 | 1 | 0 |

The setup command now tells you whether it is preparing, copying, downloading, or finalizing. It also keeps dry runs free of dynamic progress output.

### What this means for repo-pattern users

Long setup operations are observable in terminals, CI logs, and redirected output. Failures still report diagnostics and preserve transactional rollback. Run `repo-pattern setup` to see the progress reporting.

### Itemized changes

### Added

- Added shared percentage progress reporting with interactive ANSI bars and durable non-TTY milestones.
- Added streaming Git progress parsing for clone, fetch, and pull operations.
- Added progress-aware file scans, copies, and migration backups.

### Changed

- Added weighted setup progress across workspace and MCP generation, ECC, gstack, local skills, and backups.
- Kept plugin-only skills and resource-free operations free of fake progress bars.

### Fixed

- Preserved rollback, dry-run behavior, redacted diagnostics, security boundaries, and credential isolation while resource operations report progress.
