# Product

Rigshelf is a local library of every AI asset a developer uses, kept current and installed per project. Browse by purpose, review what changed, update in one click, ask the Assistant, and set projects up from kits.

## Promise

- The Library can be large; a project's kit stays small. Keeping something in the Library never loads it into every agent session.
- No hosted registry, accounts, telemetry or required cloud service. Application code and your private data live in separate places.
- Existing projects and agent configuration survive setup and updates. Every write goes through a reviewed plan that can be rolled back.

## Concepts

- **Source:** where Skills, MCP definitions or Plugins come from (a repository, a listing, a local folder).
- **Skill, MCP, Plugin:** capabilities, stored as immutable Snapshots with their supporting files.
- **Preset:** a reusable starting kit for a stack, with inheritance (for example Essentials → Mobile → Expo).
- **Directive:** reusable guidance that becomes part of a project's agent instructions.
- **Kit:** the small selection activated for one project.
- **Harness:** an agent such as Claude Code, Codex, Kiro, OpenCode, Antigravity or Grok. A model Provider such as Ollama is separate from the Harness that uses it.

## Interaction

The sidebar leads with Inbox, Library, Kits, Projects and Assistant; Set up a project, Directives, Sources and Activity follow; Settings sits at the bottom. On phones the five main pages move to a labelled tab bar at the bottom of the screen. Inbox shows new and changed assets, agent reports and available updates. Library groups every asset kind by purpose. Kits are the Presets, grouped the same way. Project setup still reviews the file plan in a separate dialog before anything is written. Trust labels describe evidence, not quality. Backup is available but never leads the experience. See [the redesign plan](REDESIGN.md).

## Architecture boundaries

- One domain engine serves the CLI, the web API and MCP.
- The private catalog lives in the OS data directory, outside every agent's discovery folders.
- Canonical records are independent of provider paths; adapters own output formats and report what they cannot express.
- Skills are installed as files for the agent's own progressive discovery, not appended to directives.
- Detection and recommendations are deterministic. AI proposes edits and new assets through a provider you choose; nothing is saved until you confirm.
- Install recipes are data. Importing an item never runs its recipe.
- Backup and machine sync are user-controlled. Hosted collaboration and a public marketplace are out of scope.

## Limits

Provider formats and upstream install commands change, so only documented mappings ship as supported. Agents may need a new session before they pick up newly written files.
