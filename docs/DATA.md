# Local data and recovery

Rigshelf stores your Library as JSON and Markdown under `~/.local/share/rigshelf/library`. Set `RIGSHELF_DATA_DIR` before starting Rigshelf to change the parent folder. Keep it private and separate from your projects.

## Choose what to keep

| What you need | What to save |
| --- | --- |
| A full copy of local Library state, including setup history | Stop all Rigshelf processes using the folder, then copy the entire `library` directory. |
| Reusable items for another machine | Export a portable library or [back it up](BACKUP-SYNC.md). |
| The index from before a scan | Download a checkpoint from **Settings → Discovery and data → Inventory history**. |
| Project files and global agent settings | Back up those folders separately or review [machine sync](REMOTE.md). |

A checkpoint records file locations and installation relationships. It can't restore the original files. Store API keys separately in the OS keychain or through environment references. Local Assistant conversations stay out of portable exports.

## Inside the Library

`entries` holds Snapshot metadata and Markdown bodies. `files` contains supporting resources. `records`, `installations`, `events.jsonl` and `manifest.json` track local state and history. If you upgrade from a version using `catalog.sqlite`, Rigshelf migrates the data and keeps the old file.

Each Snapshot includes file paths, contents and executable flags. Editing a custom Skill creates a new revision. Saved pins still identify their original Snapshot. A lock coordinates writers and a journal lets Rigshelf undo interrupted Library transactions.

## Portable library

A portable archive contains Skills and resources, MCP definitions, Plugin references, sources, Presets and directives. It uses gzip-compressed UTF-8 JSON (`rigshelf-library`, schema version 1) with base64 file contents.

Review the exclusion report. Exports leave out project inventories, local settings, credentials, approvals and rollback data. Rigshelf also excludes sensitive-looking items, but source notes and custom text can still be private.

Imports validate file paths, digests and links between records before saving. Existing local tags and relationships stay with matching Snapshots. Resolve conflicting records before importing. Review unfamiliar content before using it.

Archive limits are 128 MiB compressed, 512 MiB of JSON and 256 MiB of decoded resources. Each Skill can contain up to 2,000 files and 16 MiB of content.

## Project setup and undo

`.rigshelf/kit.json` describes the selected agents, requirements, pins and managed files. Copying it to another checkout does not transfer approval to change files. Rigshelf keeps the original file contents and ownership history in the private Library, tied to that project folder.

Open **Activity** to roll back a setup or recover an interrupted plan. Later edits can block rollback. Preserve those changes and review the conflict before trying again. Use the individual undo action for a direct Skill update or file edit.

A setup draft can survive a reload in the current tab. Continuing it inspects the folder again. It never restores a previous decision to replace files or apply a plan.

## Remote backup records and authority

A backup destination stores the repository or bucket details and credential variable names. Reviews expire after 30 minutes. A different Library or remote version requires another review.

If a sync stops halfway through, Rigshelf keeps the staged archive and receipt. Check remote status before retrying. A retry can send an older, reviewed Snapshot. For details see [backup and restore](BACKUP-SYNC.md).
