# Maintain sources and integrations

Library storage, upstream availability, content revision and project activation are separate states. A reachable URL, directory listing or clean static scan is not a safety approval.

## Check an upstream Skill

In the workbench: **Library → open a Skill → Fetch latest snapshot** imports a revision without changing installed projects. In the project's kit, items with multiple saved revisions show which one is in use; **Choose another** opens **Snapshot for …**. Choose the exact revision, then **Review setup** to inspect file differences and **Apply** deliberately. Other choices from the same source/name remain available, including the prior pin; a newer saved date is not an upstream safety or freshness claim. Existing project selections never silently move to another revision when Library refreshes.

```sh
bun run rigshelf sources
bun run rigshelf check-source <source-id>
bun run rigshelf source-skills <source-id>
bun run rigshelf import-skill <source-id> skills/example/SKILL.md
```

`check-source` records a dated check and, for supported GitHub sources, an immutable commit. `source-skills` discovers actual repository paths. `import-skill` snapshots the selected path and supporting files from one immutable tree without executing them. Size, path and sensitive-resource limits still apply; review excluded files and findings before use.

Identical bytes reuse the existing Snapshot and add provenance; changed bytes create another Snapshot. Existing pins, authored tags on existing entries, historical receipts, installation relationships and automation approvals are preserved. A newer source commit can have unchanged Skill bytes. Review the new content and prepare a separate project setup to choose a newer revision. Never rewrite an old Snapshot to make it appear current.

If a source is renamed, retargeted or removed while research is in flight, the result must not resurrect it or attribute old-repository content to its replacement. Checks merge evidence into the current record without replacing authored notes, names or recipes. Retry after an identity conflict.

## Interpret incomplete evidence

| Content | What a check can establish | What remains separate |
| --- | --- | --- |
| GitHub Skill with a proven repository path | Available commit, exact selected bundle and content digest | Author review, code execution safety and project upgrade approval |
| Local/custom Skill | Captured bytes, digest and local provenance | A latest upstream version unless its source/path can be established |
| Native Plugin | Recorded version, manifest/components and installed/configured/cache/catalog evidence | Whether that version is the publisher's latest release; native update and activation |
| MCP definition | Captured transport, executable/endpoint and declared environment references | Current package/server version, authentication readiness and runtime behavior |
| Documentation, social or listing link | Dated availability where a supported public host permits checking | Publisher identity, content correctness and executable compatibility |

A package command such as `bunx package@latest` is not an immutable release pin. A cached Plugin is not necessarily installed or enabled. A remote MCP endpoint can change without its URL changing. Report these as unresolved version evidence rather than “up to date”. Do not execute an installer, Hook, package or MCP server to discover a version during a library source check.

A source path can move or disappear. Keep the historical Snapshot and report the missing path. A matching name alone is not enough to attribute different upstream content to it. The source editor supports correcting relationships after review.

## Check a package version

Open the Overview of an MCP definition using a direct `npx` or `bunx` npm package, or an npm-backed OpenCode Plugin. **Check … on npm** sends the displayed package name to the public npm registry. The result shows the saved definition's requested version and the version currently tagged `latest`. This lookup runs on demand for unversioned packages, exact versions and the `latest` tag. A remote MCP endpoint, a local command or a private registry needs its own version evidence. See the [npm registry API](https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md).

## Review and undo a Skill update

Open **Inbox → Updates**. Each item with a newer version names its source, the installed and newer revision, and the clients and projects that would change. Expand it for **What changes** (affected files and the `SKILL.md` diff) and **Copies on this machine**, grouped by what happens to them: will update, edited here and kept, not confirmed and kept, or already up to date. Expand a folder count to inspect paths and links. On a closed Skill item, **Review update** opens **What changes** first; **Update** or **Update N copies** then applies the saved source revision to the unchanged older copies only. **Compare** lets you inspect an edited or unconfirmed copy, select a particular folder and decide whether to replace it. Copies that differ from their source without an available update are listed under **Differs from its source, never updated automatically**. Open **Update settings** on the source to enable automatic updates for matching revisions. When the last check could not reach a source or no longer found a Skill upstream, **Some items could not be checked (N)** above the list names each source, the Skills it could not find and the error.

Before replacing files, Rigshelf compares the installed bundle with its scanned Snapshot, including executable flags. If it changed since the scan, scan again and review the local edits. The file list in the diff includes removals. Undo checks the installation, updated files and project lock before restoring a receipt. A conflicting later edit stops undo and preserves the working copy.

## Preserve your catalog

Before broad maintenance, stop all workbenches and copy the `library` folder. Keep the backup private and outside public source. Portable library exports intentionally omit project state and rollback preimages; see [data ownership](DATA.md).

Work on a separate catalog when researching large source sets. Adopt only verified evidence and immutable Snapshots through domain operations. Do not replace the live library with a working copy: other windows may have saved newer definitions, ownership or approvals in the meantime. Existing project installations are read-only inputs to this process.

## Keep Rigshelf's own integrations current

The maintained artifacts are the catalog MCP server, forwarding bridge, the Claude Code and Codex plugin with its integration Skill, and six project-file adapters.

1. Compare actual CLI/MCP schemas and adapters with [agent contracts](AGENT-CONTRACTS.md). Distinguish local CLI, IDE and hosted surfaces.
2. Preserve documented environment, invocation and tool-filter semantics. Refuse unsupported execution/authentication behavior instead of silently converting it to a local or anonymous server.
3. Update the [MCP guide](MCP.md), [compatibility matrix](COMPATIBILITY.md) and integration Skill together when behavior changes.
4. Run formatting, TypeScript, protocol/integrity fixtures, `verify` and `lint`; run UI flows when visible behavior changes. Validate Skill metadata against the [Agent Skills specification](https://agentskills.io/specification).
5. Update [agent contracts](AGENT-CONTRACTS.md) with what changed.

For example, Codex supports local and remote `env_vars` sources. Rigshelf imports local references; remote executor selection, remote references and dynamic header helpers stay native and produce inventory diagnostics. OAuth tokens and account credential stores are never imported. See [the official MCP contract](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).
