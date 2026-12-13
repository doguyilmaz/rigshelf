# Command line

The CLI shares the workbench's local Library. After [installation](DISTRIBUTION.md), run `rigshelf --help` to see all commands.

## Find installed tools

From a project in your configured scan roots, refresh that folder and search the Library.

```sh
rigshelf project-scan .
rigshelf catalog react
```

Use `rigshelf projects` to look up project IDs and `rigshelf project-files <project-id>` to list indexed files.

## Set up a project

From an Expo project, prepare a kit for Claude Code and Codex.

```sh
rigshelf setup . --preset expo --agents claude,codex
```

Use the returned plan ID to review changes. Replace the placeholder below with that ID.

```sh
rigshelf diff <plan-id>
```

When the plan looks right, run `rigshelf apply <plan-id>` and reopen your agent. To undo that setup, use `rigshelf rollback <plan-id>`. If a write was interrupted, check the plan and use `rigshelf recover <plan-id>`.

## Check for updates

```sh
rigshelf update-check
rigshelf updates
```

Use `rigshelf update-diff <installed-path>` to compare a Skill folder with the saved upstream version. To review several copies together, open [Inbox](MAINTENANCE.md).

For other machines, see [SSH sync](REMOTE.md). To work inside an agent session, see [MCP integration](MCP.md).
