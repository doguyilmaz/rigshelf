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
| Vercel AI SDK | See below. | Not used. |
| TanStack AI | See below. | Not used. |
| Agent CLIs | `claude -p`, `codex exec`, `opencode run`, `agy -p`, `grok -p`, `kiro-cli chat --no-interactive`, `gemini -p`. | Used for CLI providers with your existing logins. Every runner starts in an empty private folder with tools denied: Claude `--tools ""`, Codex read-only sandbox, OpenCode with a deny-all `opencode.json` in the run folder, agy `toolPermission: strict` (headless runs auto-deny writes), Grok `--permission-mode dontAsk`, Kiro with no trusted tools. Asking each to create a file was verified to fail for Claude, Codex, OpenCode and agy; Grok and Kiro could not be exercised on the development machine, so their flags are documented behavior only. Prompts passed as arguments are capped at 60,000 characters. When AIMS manages Claude or Codex (an `aims` binary and a profile under `~/.aims/profiles/<cli>`), Rigshelf starts them as `aims claude …` / `aims codex …`, so the active account is used, as in the owner's shell; an explicit `CLAUDE_CONFIG_DIR` or `CODEX_HOME` still pins a profile directly. |

### Vercel AI SDK and TanStack AI

Both are model-calling libraries, not asset registries: neither installs, versions or tracks Skills, MCP servers or Plugins, so they could only replace the provider layer, never the version tracking above.

- **[Vercel AI SDK](https://vercel.com/blog/ai-sdk-6)** (v6): `generateText`/`streamText` with one interface across providers, an `Agent` abstraction for tool loops, structured output combined with tool calls, and an MCP client (`@ai-sdk/mcp`, `createMCPClient`) whose `client.tools()` feeds a model call ([docs](https://vercel.com/docs/mcp/integrations/ai-sdk)). Its examples route through Vercel AI Gateway, but direct provider packages also exist. It would be the natural choice for a React chat front end with streaming hooks.
- **[TanStack AI](https://tanstack.com/ai/latest/docs/getting-started/overview)** (release candidate, 0.7x): provider-agnostic activities with one adapter package per provider (OpenAI, Anthropic, Gemini, Ollama, OpenRouter, Grok, Groq and about 20 more, per the [RC announcement](https://tanstack.com/blog/tanstack-ai-rc)), isomorphic tools defined once with `toolDefinition()` and run on the server or the client, tool approval flows, structured outputs, embeddings and MCP tooling. It fits TanStack Query/Router apps best.

Why Effect AI instead:

1. The backend already runs on Effect v4 services and layers. `LanguageModel` and `EmbeddingModel` are services too, so a provider is swapped with a layer, errors are typed, and cancellation reaches the HTTP request when the browser closes the stream. Wrapping either SDK would mean bridging promises back into Effect at every call.
2. The main path is agent CLIs (`claude -p`, `codex exec`, …) with the owner's own logins. No SDK covers those; Rigshelf runs them itself with tools denied.
3. One fewer dependency tree: Effect AI ships with Effect, which is already installed.

Where they would help later: if the Assistant ever needs client-side tools (acting in the browser) or approval prompts per tool call, TanStack AI's isomorphic tools and approval flow are the closest fit; for a hosted variant of Rigshelf, the AI SDK's gateway and MCP client would save work. Revisit when TanStack AI reaches 1.0.

Keys use `Bun.secrets` (macOS Keychain, libsecret, Windows Credential Manager) with environment variables as a fallback. Embeddings (Ollama `embeddinggemma`/`nomic-embed-text`, OpenAI `text-embedding-3-small`, Gemini, OpenRouter) power optional semantic search: Settings → AI providers builds the index, and the Assistant uses it to find related assets. Lexical search works without it.

## Stack notes checked against Rigshelf

| Idea | Decision |
| --- | --- |
| `@pierre/diffs` / `@pierre/trees` for review and compare | Measured: lazy-loaded only on review, it still grows `dist` from 1.7 MB / 41 files to 13 MB / 447 files (every Shiki grammar becomes a chunk) and loads about 520 KB gzipped on the first diff. The files Rigshelf compares are Markdown, JSON and TOML, so plan review and update diffs reuse Effect `TextDiff` hunks instead. Revisit if code-heavy diffs become common. |
| Legend List for long lists | Built for React Native first; Library lists are paged on the server, so no virtualizer is needed. |
| TanStack Start, SSR | Rigshelf is a local single-page workbench; Vite + TanStack Query cover it without a server renderer. |
| Drizzle / SQLite | Not used: the library is plain files by design (see DATA.md); an optional database stays on the roadmap. |
| Auth (Better Auth, basic auth) | Not needed locally: the workbench binds to 127.0.0.1 and requires the per-install access token; remote machines are reached through SSH tunnels. |
| Cron and background jobs | Effect fibers in the workbench: upstream checks hourly, agent reports and legacy catalog sync every 20 seconds. |
| `Bun.spawn` for MCP servers | Built: Library → MCP → Content → Test server shows the exact command or URL, runs only after confirmation, lists the tools and stops the server (20 s limit, empty working folder, `${NAME}` references read from the environment and never stored). Verified against Rigshelf's own MCP (21 tools) and Context7's remote endpoint (2 tools). |
| Self-updating review criteria from feedback | Owners can review and save AI-assisted directive edits. Generating a criteria change from feedback is a separate [roadmap proposal](REDESIGN.md#later-not-built-now) that requires explicit approval. |
