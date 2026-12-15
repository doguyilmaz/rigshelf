# Agent compatibility

Rigshelf writes project kits in six native formats. [Scanning](AI-DISCOVERY.md) covers more tools, including Gemini CLI and Cursor. [Assistant Providers](AI-ASSISTANCE.md) have their own list.

| Harness | Skills | Guidance | MCP |
| --- | --- | --- | --- |
| Claude Code | `.claude/skills/<name>` | `CLAUDE.md` with shared `AGENTS.md` guidance when applicable | `.mcp.json` |
| Codex | `.agents/skills/<name>` | `AGENTS.md` | `.codex/config.toml` |
| Kiro | `.kiro/skills/<name>` | shared `AGENTS.md` | `.kiro/settings/mcp.json` |
| OpenCode | `.agents/skills/<name>` | `AGENTS.md` | `opencode.json` or existing `opencode.jsonc`, preserving unrelated comments/settings |
| Antigravity | `.agents/skills/<name>` | `AGENTS.md` | `.agents/mcp_config.json` |
| Grok CLI | `.grok/skills/<name>` | `AGENTS.md` | `.grok/config.toml` |

In an agent manager such as [T3 Code](https://t3.codes), the selected model is separate from the underlying harness. Choose the actual harness that runs the session. Ollama is a local model endpoint for explicit proposals, not a skill-discovery format.

## Existing files

For project guidance, `CLAUDE.md` or `AGENTS.md` may link directly to an existing regular `.md` file inside the project. A direct link between these two filenames can also create the missing sibling. The plan shows the target, writes a shared target once and leaves the links in place on rollback. Changing the destination invalidates the review. Hidden paths, parent traversal, chained links, hard links, nested Git repositories, `node_modules` and `SKILL.md` are excluded.

Setup keeps unrelated settings and authored guidance. Review the file diff before replacing an existing Skill. Rigshelf can adopt a matching copy, including copies recorded by `skills-lock.json`. If two agents share a Skill folder, choose a revision both can use.

Claude Code can import shared `AGENTS.md` guidance from `CLAUDE.md`. Codex may prefer `AGENTS.override.md` or truncate long guidance. Check the plan for warnings and reopen the agent after setup.

## Skills and Plugins

Skill resources retain relative paths and executable intent. Unsupported Claude-specific hooks, model, context and tool-approval metadata are omitted with compatibility notes. Manual-only invocation is retained only where its semantics are documented; incompatible targets are refused rather than made automatically callable. Harness-specific prose still needs author review. Native Plugins are retained as saved recipes or typed native references with scoped installation/configuration/cache/catalog evidence. Rigshelf does not install native Plugin packages or convert their Hooks/permissions into portable Skills. Discovery and activation are separate; see [AI discovery](AI-DISCOVERY.md#native-plugin-references-in-library).

## MCP servers

Native-only MCP execution/authentication fields are not silently converted. Codex local `env_vars` strings and `{name, source: "local"}` references are supported; remote environment references/executor selection, dynamic header helpers and first-party session authentication stay native with per-server inventory diagnostics. Other portable servers in that file remain discoverable. Custom OAuth/ADC configuration and unsupported transports such as native WebSocket remain native as well. Account OAuth tokens are not copied.

MCP definitions have canonical stdio/HTTP/SSE transport, arguments, environment references, headers, optional working directory and tool filters. Adapters use native support when documented. For gaps such as unsupported filters, SSE, composed environment values or working-directory semantics, a project-local canonical definition and `rigshelf mcp-proxy` bridge preserve the supported behavior. The `rigshelf` executable must be on `PATH` for a bridge. Missing required environment variables fail with the variable name, without exposing values.

The bridge forwards tool calls, resources and prompts supported by the upstream server, applies allow/deny filters to both listing and calls, and forwards declared environment references with a small runtime environment. It does not provide full fidelity for experimental MCP extensions, sampling or elicitation; it is not an execution sandbox. Reconnect after changing definitions. Native harness trust and MCP approval prompts still apply.

Relative bridge definitions are found in the working directory or its parents so harnesses can start inside a project subdirectory. An existing empty or invalid definition stops discovery with an error; it never falls through to an ancestor server. Absolute definition paths do not search parents.

Project-local aliases between the same skill location can share a canonical file. Links to global or external directories are protected; copy them into the project before a managed replacement. Distinct revisions with the same portable name cannot be selected together. Both OpenCode JSON and JSONC existing at once require choosing one active configuration.

See [MCP integration](MCP.md) for connection examples and [agent contracts](AGENT-CONTRACTS.md) for native formats. Compatibility depends on the installed agent version. Check discovery and approval prompts in the agent after applying a plan.
