# Back up your private library

Open **Settings → Backups**. Connect an existing private GitHub repository or S3-compatible bucket. Saving the connection sends no library data. There is no upload watcher or automatic commit loop.

1. **Connect a destination** (later ones: **Add destination**). Paste a GitHub repository URL, or choose R2/S3/MinIO and enter its endpoint, bucket and region. Advanced settings contain branch/prefix and credential variable names.
2. **Configure credentials in the server environment.** Restart Rigshelf after defining them. Missing variable names appear beside the connection. Secret values never go through the browser, portable definitions or operation receipts.
3. **Test connection.** GitHub tests private repository/branch reads; write permission is exercised during Sync. S3 tests conditional creation/replacement with one temporary object and deletes it. Cleanup failure blocks Sync and reports the temporary key. Neither test sends a library archive.
4. **Review changes before Sync.** Search changes, inspect bounded before/after content and review exclusions. The review binds the library, exact destination and remote version for 30 minutes.
5. **Sync reviewed Snapshot.** GitHub creates one commit and PR. Review merge separately, or merge on GitHub and Check remote status. S3 uploads immutable objects, then conditionally publishes the current pointer. A verified identical remote library is a no-op.

**Backup verified** means Rigshelf read and validated the complete published archive. **Waiting for PR merge** is unfinished. **Outcome needs confirmation** means a request may have completed despite a lost response; check status before retrying. Retry requires acknowledgment of the original frozen Snapshot, which can be older than your current library. Leaving this page does not cancel Sync. Server shutdown cancels and drains owned work.

## Credentials and destinations

Use your secret manager or shell environment to set the selected variables before starting Rigshelf. Never commit values. A separately launched MCP process needs its own selected environment.

| Destination | Default variables | Required access |
| --- | --- | --- |
| GitHub.com | `RIGSHELF_BACKUP_GITHUB_TOKEN` | Fine-grained token limited to the existing private repository; Contents and Pull requests read/write, metadata read. |
| S3 / R2 / MinIO | `RIGSHELF_BACKUP_S3_ACCESS_KEY_ID`, `RIGSHELF_BACKUP_S3_SECRET_ACCESS_KEY` | Object read/write/delete within the chosen bucket/prefix. Delete is only for the temporary probe. |
| Temporary S3 credentials | Explicit optional `RIGSHELF_BACKUP_*` session-token reference | Same object scope. Ambient AWS credentials/session tokens are not forwarded. |

GitHub needs an initialized target branch. Public or redirected repositories are refused. Archived private repositories remain readable for restore; Sync needs an active repository. GitHub Enterprise, OAuth browser login and SSH authentication are not implemented.

R2 typically uses `https://ACCOUNT_ID.r2.cloudflarestorage.com` and region `auto`. S3 needs the bucket's regional endpoint/region, for example `https://s3.us-east-1.amazonaws.com` / `us-east-1`. Local MinIO can use `http://127.0.0.1:9000`. Other endpoints require HTTPS. Endpoints are origins without credentials, paths, queries or fragments. Requests use path-style bucket addressing and refuse redirects; choose the correct region/endpoint directly.

Confirm private bucket/public-access settings in your storage console. This is an owner assertion, not an automated privacy proof. Rigshelf does not encrypt archives or manage encryption-key recovery. GitHub rules, required checks and merge conflicts still apply; Rigshelf never force-pushes or bypasses them.

## What the backup includes

The [portable library](DATA.md#portable-library) includes Skills, supporting files, MCP definitions, Plugin references, sources, Presets and directives. Read the exclusion report before uploading. Custom text, names and source notes can still contain private information.

Backups leave out project files, inventories, conversations, Settings, connections, credentials, approvals and rollback data. For a local export, use **Settings → Discovery and data → Review backup**.

## Restore and interruption

Choose **Backup history → Review restore**. Default restore adds missing library records and keeps existing and local-only records. An explicit option previews replacing existing Presets/directives. Conflicting immutable Snapshot IDs remain blockers. The archive and current library are rechecked before one transactional import. No project files or permissions are restored; nothing is activated.

If sync stops, check status before retrying. A retry uses the same staged Snapshot. For GitHub, close the unchanged pending PR to abandon it. Removing a connection leaves remote files and history in place.

GitHub archives are limited to 32 MiB. Other destinations accept up to 128 MiB compressed. See [local data and recovery](DATA.md) for import limits.

## CLI and MCP

```sh
rigshelf backup list
rigshelf backup save destination.json
rigshelf backup test <destination-id>
rigshelf backup review <destination-id>
rigshelf backup sync <review-id>
rigshelf backup status <operation-id>
rigshelf backup history <destination-id>
rigshelf backup restore-review <destination-id> <manifest-digest>
rigshelf backup restore <restore-review-id>
```

`rigshelf --help` includes checked edits, frozen retry, merge review/merge, PR closure and history continuation. Sync waits for its owned job; an unmerged PR returns pending. CLI output is JSON. Destination JSON contains configuration and variable names only; use the UI or `BackupDestinationSchema` in `src/core/backup-destinations.ts`. Existing edits require `--expect previous.json`.

The [MCP guide](MCP.md) covers read/plan reviews and explicitly writable execution. MCP cannot create or reroute destinations. Imported content never grants backup authority.
