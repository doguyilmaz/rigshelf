# Scan this machine

In **Settings → Discovery and data**, review the project roots and global agent folders under **Where to look**. Save your preferences, then choose **Scan this machine** in Inbox. The scan includes untracked and gitignored agent files. It leaves the originals where they are.

To refresh one project from the CLI, use `rigshelf project-scan <path>`.

## Locations and scope

| Location | Indexed data | Display scope |
| --- | --- | --- |
| Project root and bounded nested source directories | Known instruction filenames, harness rules/steering, known memory directories, Skills and MCP configuration | Project files |
| Claude configuration `projects/<full-path-key>/memory` | Markdown memory index and topic-file metadata for that project | Project memory outside the repository |
| Known user harness roots | Root Markdown guidance, rules/steering, dedicated memory files, Skills, supported plugin caches and MCP configuration | Global guidance or global installations |
| `~/.t3/userdata/providers/codex/*/shadow`, `…/antigravity/*` and its `antigravity-cli` | T3 Code's per-profile Codex homes and Antigravity/Gemini profiles, with the same known sublocations | The underlying harness, origin “T3 Code” |
| `~/.aims/profiles/{claude,codex}/<profile>` | Only the same known AI sublocations; shared aliases retain provenance | The underlying harness and project/global scope |
| Explicit `CLAUDE_CONFIG_DIR` or `CODEX_HOME` | The corresponding known harness sublocations | The underlying harness and project/global scope |
| Saved custom AI configuration folders | Known native locations for the selected format, including Claude project memory where applicable | The same project/global scope rules; custom origin visible in Settings |
| `~/.kiro` and project `.kiro` directories | Direct `agents/*.json` files and `settings/cli.json` metadata | Global or project native files |
| `~/.grok/memory-v2/{global,workspaces/*}/MEMORY.md` and `~/.grok/bundled/{skills,agents}` | Memory metadata, Skills and Agent metadata | Global, including workspace memory |
| `~/.gemini/{antigravity-cli,antigravity-ide}` and `~/.gemini/antigravity/global_skills` | `skills` and `global_skills`, JSON settings metadata and `mcp_config.json` | Global |
| `~/Library/Application Support/Claude/claude_desktop_config.json` | MCP definitions under `mcpServers` | Global |
| `~/.config/{agents,crush,goose}/skills`, `~/.config/opencode/{skills,skill}`, `~/.opencode/skill` and `~/.{codebuddy,commandcode,kilocode,qwen,zencoder,copilot}/skills` | Skills with provider provenance | Global |
| `~/.copilot/mcp-config.json` and `~/Library/Application Support/Code/User/mcp.json` | MCP definitions under `mcpServers` and `servers`, respectively | Global |
| `~/.cursor/cli-config.json` | CLI config metadata | Global native files |

For another profile, open **Profiles and custom AI folders**. Add the folder containing the agent configuration and choose its native format. Enable global discovery and rescan. A wrapper such as T3 Code can use several agent profiles. For [project setup](COMPATIBILITY.md), choose the agent behind the profile.

## What appears in Library

Skills and supported MCP definitions enter the Library. The scan indexes locations for instructions, memories, rules, Agents, Commands, Hooks and settings. Open a file to read it. Only editable files offer a save action. Review any masked text before working with a copy.

The same item can appear in several agent folders. Open its row to compare the copies. Global files can affect several projects. A file appearing here doesn't tell you whether an agent has loaded it.

## Native Plugin references in Library

Library imports Plugin **references**, separately from the native-file index. Here’s what each location tells you.

| Native metadata | Observation |
| --- | --- |
| Claude `plugins/installed_plugins.json`, versions 1 and 2 | Installation record, retaining user/project/local scope and reported version |
| Claude `settings.json` / project `settings.local.json` → `enabledPlugins` | Configuration declaration, including `false` |
| Codex `config.toml` → `plugins.<id>.enabled` | Configuration declaration, including `false` |
| Claude/Codex `plugins/cache`, `plugins/marketplaces`, `plugins/bundled-marketplaces` and bounded local marketplace indexes | Cache/catalog package presence; never installation proof |
| `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`, recognized Agent Plugins `plugin.json` | Native package reference and component-presence summary |
| OpenCode `opencode.json` / `opencode.jsonc` → `plugin`, including project `.opencode` locations | npm or local-file declaration |
| OpenCode `plugins/` and legacy `plugin/` inside known configuration roots | Local JS/TS module presence; source is hashed, never executed or exported |

Use **Include files inside Plugins** in Library to see bundled files. Enable or update a Plugin through its own agent.

## Missing files

Check the scan notes for unreadable folders, invalid MCP definitions or a partial scan. Rigshelf skips dependency and build folders, account and session stores, and most caches. Very large trees can reach search limits. Try a narrower project root and scan again.

A partial scan retains earlier file metadata. **Inventory history** in Settings holds checkpoints of the previous index. For a copy of the files themselves, see [local data](DATA.md).
