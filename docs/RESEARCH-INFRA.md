# Updates, registries and AI layers

Research for the redesign (November 2026): what existing tools can track installed agent assets, and which library to use for AI calls. Re-check vendor docs before relying on a flag; CLIs change quickly.

## Version tracking

| Option | What it does | Used here |
| --- | --- | --- |
| [`skills` CLI](https://github.com/vercel-labs/skills) (`bunx skills add/find/check/update`) | Installs Skills from GitHub into project or global agent folders and writes `skills-lock.json` (source, commit, content hash; lock format v2→v3 adds folder hashes). `check`/`update` compare against the GitHub tree. | Rigshelf reads lock files as installation evidence, uses `bunx skills find` to resolve plain names, and suggests `bunx skills add` recipes. It keeps its own snapshots because the lock format is still moving and does not cover hand-installed or edited copies. |
| Claude Code / Codex plugin marketplaces | `installed_plugins.json` and marketplace catalogs; `claude plugin update`, `codex plugin marketplace update`. | Read-only evidence in the Plugin inventory; updating Plugins stays with the agent. |
| [MCP Registry](https://registry.modelcontextprotocol.io) | Public API with `server.json` metadata (remote URLs, npm packages, versions). | “Add from a link” searches it for names like `figma mcp` and builds a definition from the remote or package entry. |
| Smithery | Discovery and hosted connections. | Not used; the official registry covers discovery. |

Rigshelf's own tracking: every installation is compared by content digest with the newest upstream Snapshot of the same Skill. Matching bytes are current, bytes matching an older upstream revision are outdated, anything else is a local edit. Upstream checks fetch one GitHub tree per source and skip Skill folders whose blob hashes did not change. A GitHub token in the keychain raises the API limit; without one, checks fall back to public archives.

## AI layer

| Option | What it is | Decision |
| --- | --- | --- |
| Effect AI (`effect/ai`, `@effect/ai-anthropic`, `@effect/ai-openai`, `@effect/ai-openai-compat`) | Provider-agnostic `LanguageModel`, `EmbeddingModel`, tools and chat on Effect v4. | Used for API providers, because the backend services already run on Effect v4. Gemini, OpenRouter and Ollama go through the OpenAI-compatible client. |
| Vercel AI SDK | Broad model-calling layer with provider registry. | Not needed alongside Effect AI. It has no asset registry. |
| TanStack AI | Model calls, streaming and tool loops with framework bindings. | Not needed; also no asset registry. |
| Agent CLIs | `claude -p`, `codex exec`, `opencode run`, `agy -p`, `grok -p`, `kiro-cli chat --no-interactive`, `gemini -p`. | Used for CLI providers with your existing logins. Every runner starts in an empty private folder with tools denied: Claude `--tools ""`, Codex read-only sandbox, OpenCode with a deny-all `opencode.json` in the run folder, agy `toolPermission: strict` (headless runs auto-deny writes), Grok `--permission-mode dontAsk`, Kiro with no trusted tools. Asking each to create a file was verified to fail for Claude, Codex, OpenCode and agy; Grok and Kiro could not be exercised on the development machine, so their flags are documented behavior only. Prompts passed as arguments are capped at 60,000 characters. |

Keys use `Bun.secrets` (macOS Keychain, libsecret, Windows Credential Manager) with environment variables as a fallback. Embeddings (Ollama `embeddinggemma`/`nomic-embed-text`, OpenAI `text-embedding-3-small`) are on the roadmap for semantic search; lexical search covers the Library today.
