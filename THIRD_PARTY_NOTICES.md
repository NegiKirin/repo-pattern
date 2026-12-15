# Third-party notices

## ECC

repo-pattern integrates with ECC (Everything Claude Code) by referencing the official ECC plugin and, when explicitly requested by the user, syncing ECC rule packs and agent definitions from the upstream repository.

Source: https://github.com/affaan-m/ECC  
License: MIT  
Copyright (c) 2026 Affaan Mustafa

repo-pattern synchronizes only ECC rule packs and `agents/**` when rules are enabled. It does not vendor ECC skills, `.agents`, commands, hooks, or scripts.

## gstack

repo-pattern can provision a project-local gstack checkout when explicitly selected with `--setup-pipeline gstack`.

Source: https://github.com/garrytan/gstack
License: MIT

repo-pattern does not vendor gstack. It reuses or copies a valid checkout, or shallow-clones one into the target's `.claude/skills/gstack/`; runtime state is stored in `.repo-pattern/gstack/`. It never runs upstream `gstack/setup` or modifies global gstack state.

## pstack Comment Sicko

repo-pattern bundles the upstream Claude Code agent, adapted for read-only comment review. It does not bundle the pstack plugin or the `/no-comments` skill.

- Source: https://github.com/cursor/plugins/blob/67f6abcbeaa4b549c30f7fd7074424b3f747dcab/harness/pstack/claude-code/agents/comment-sicko.md
- License: MIT, Copyright (c) 2026 Lauren Tan
- The full notice is embedded in `.claude.example/agents/comment-sicko.md` and travels with the installed `.claude/agents/comment-sicko.md`.

## Karpathy-inspired guidelines

repo-pattern includes Claude Code behavioral guidelines from `multica-ai/andrej-karpathy-skills` in `.claude/CLAUDE.md`.

- Source: https://github.com/multica-ai/andrej-karpathy-skills
- License: MIT

## Optional external skills

Optional skills are not bundled with repo-pattern. When explicitly selected by the user, repo-pattern downloads them from their upstream repositories into the target project's `.claude/skills/` directory.

### taste-skill

- Source: https://github.com/Leonxlnx/taste-skill/
- License: MIT
- Copyright (c) 2026 Leonxlnx

### document-specialist-skill

- Source: https://github.com/SpillwaveSolutions/document-specialist-skill/
- License: NOASSERTION — no license was declared in the visible repository metadata during review on 2026-07-06. Use only when you accept that upstream source.

### ui-ux-pro-max

- Source: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/
- License: MIT
- Copyright (c) 2024 Next Level Builder

### impeccable

- Source: https://github.com/pbakaus/impeccable/
- License: Apache-2.0
- Copyright 2025 Paul Bakaus

### huashu-design

- Source: https://github.com/alchaincyf/huashu-design/
- License: MIT
- Copyright (c) 2026 alchaincyf (花叔 · 花生)

### nextjs-pattern

- Source: https://github.com/NegiKirin/nextjs-pattern/
- License: MIT

### fastapi-pattern

- Source: https://github.com/NegiKirin/fastapi-pattern/
- License: MIT

### Herdr

- Source: https://github.com/ogulcancelik/herdr/
- License: AGPL-3.0-or-later or commercial
- Copyright (c) 2025 Ogulcan Celik and contributors

Setup takes the optional skill from upstream `master` on install or replacement and records the installed commit. Separately,
repo-pattern vendors the unmodified Claude integration script (version 9) from
revision `c5051933f812a07e8014cd11dde2e2caac3af84c`, whose upstream license is
Apache-2.0:

- Script: https://github.com/ogulcancelik/herdr/blob/c5051933f812a07e8014cd11dde2e2caac3af84c/src/integration/assets/claude/herdr-agent-state.sh
- License: https://github.com/ogulcancelik/herdr/blob/c5051933f812a07e8014cd11dde2e2caac3af84c/LICENSE
- Repository-owned copies: `src/vendor/herdr/herdr-agent-state.sh` and `src/vendor/herdr/LICENSE`.
- Verified on 2026-10-03 against the authoritative upstream files; both copies are byte-identical. No root upstream `NOTICE` file exists at that revision.

Fresh setup selecting Herdr copies the script to `.claude/hooks/herdr-agent-state.sh`
and merges one `SessionStart` command into project `.claude/settings.json` using
`$CLAUDE_PROJECT_DIR`. It does not run Herdr's installer, install the binary,
modify user settings, or migrate existing projects. The runtime requires a POSIX
shell and `python3`; missing Python, execution outside Herdr, subagent events,
and unavailable sockets are harmless no-ops. The integration reports the main
session through `pane.report_agent_session` only when Herdr supplies its environment.
Dry-run previews the script copy and hook merge without writing either.
