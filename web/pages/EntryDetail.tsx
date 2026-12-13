import { useMutation } from '@tanstack/react-query';
import {
  Check,
  Copy,
  Download,
  FileText,
  FolderOpen,
  RefreshCw,
  Save,
  Shapes,
  Trash2,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Entry } from '../../src/core/model';
import type { NpmReference } from '../../src/core/npm-release';
import { pluginEvidenceLabels } from '../../src/core/plugin-evidence';
import { isClassificationTag } from '../../src/core/taxonomy';
import { AiAssist } from '../AiAssist';
import { formatBytes, formatDate, shortPath } from '../api';
import { call } from '../app/client';
import { ClassificationEditor } from '../ClassificationEditor';
import { ClientMark } from '../ClientMark';
import { clientLabel } from '../client-label';
import {
  Badge,
  Button,
  CopyButton,
  Empty,
  ExternalLink,
  focusOnMount,
  Modal,
  Notice,
  SearchBox,
  Spinner,
} from '../components';
import { useDraftGuard } from '../drafts';
import { type FilePane, FileScrollArea, FileWorkspace } from '../FileWorkspace';
import { copiesText, PAGE_SIZE } from '../format';
import { t } from '../i18n';
import { McpTest } from '../McpTest';
import type { PageProps } from '../main';
import { Select } from '../Select';
import { kindNames } from './AssetRow';

interface Detail {
  npm?: NpmReference;
  entry: Entry;
  files: { path: string; bytes: number; executable: boolean }[];
}
function PackageVersion({ id, reference }: { id: string; reference: NpmReference }): ReactNode {
  const check = useMutation({
    mutationFn: () =>
      call('POST /api/v2/entries/:id/npm-version', { name: reference.name }, { params: { id } }),
  });
  return (
    <div>
      <Button variant="secondary" onClick={() => check.mutate()} disabled={check.isPending}>
        {check.isPending ? <Spinner /> : <RefreshCw size={14} />}
        {t('Check {{name}} on npm', { name: reference.name })}
      </Button>
      {check.data && (
        <p role="status">
          {t('Definition requests {{requested}}. npm latest is {{latest}}.', {
            requested: reference.requested,
            latest: check.data.latest,
          })}
        </p>
      )}
      {check.isError && <p role="alert">{check.error.message}</p>}
    </div>
  );
}

interface FileContent {
  path: string;
  text: string;
  bytes: number;
  executable: boolean;
  binary: boolean;
  redacted: boolean;
  truncated: boolean;
}
type Props = PageProps & {
  id: string;
  onClose: () => void;
  /** Opens the install dialog for the Snapshot on screen. */
  onInstall?: (entryId: string, flagged: boolean) => void;
  /** Opens the kit picker for the Snapshot on screen. */
  onAddToKit?: (entryId: string) => void;
};
const COPIES_PREVIEW = 4;
const tabNames = {
  overview: 'Overview',
  content: 'Content',
  files: 'Files',
  locations: 'Copies',
  details: 'Details',
} as const;

/** Pinning in the root Preset adds this exact Snapshot to every project kit, which machine sync then carries per project. */
function EveryProjectAction({
  state,
  refresh,
  notify,
  entryId,
  revisionIds,
}: Props & { entryId: string; revisionIds: string[] }): ReactNode {
  const [busy, setBusy] = useState(false);
  const base = state.presets.find((preset) => preset.id === 'base');
  const entry = state.entries.find((value) => value.id === entryId);
  if (!base || !entry)
    return (
      <div className="entry-kit-action">
        <small>{t('Restore the base Preset to use a Snapshot in every project.')}</small>
      </div>
    );
  const pinned = base.entryIds.includes(entryId);
  const otherRevision = !pinned && revisionIds.some((id) => base.entryIds.includes(id));
  const excludedBy = state.presets.filter((preset) => preset.excludedIds.includes(entryId));
  const gated = entry.findings.some(
    (finding) => finding.level === 'block' || finding.level === 'review',
  );
  async function toggle(): Promise<void> {
    if (!base) return;
    setBusy(true);
    try {
      const entryIds = pinned
        ? base.entryIds.filter((id) => id !== entryId)
        : [...base.entryIds.filter((id) => !revisionIds.includes(id)), entryId];
      await call(
        'PATCH /api/v2/presets/:id',
        { value: { ...base, entryIds }, expected: base },
        { params: { id: base.id } },
      );
      notify(
        t(
          pinned
            ? 'Removed from every project. Existing projects keep it until their next setup.'
            : 'Added to every project. New setups and the next setup of each project include it.',
        ),
      );
    } catch (error) {
      notify((error as Error).message, true);
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  return (
    <div className="entry-kit-action">
      <div>
        <strong>{t('Use in every project')}</strong>
        <small>{t('Every project you set up gets its own copy of this version.')}</small>
        {otherRevision && (
          <small>
            {t('Another version is already used in every project; adding this one replaces it.')}
          </small>
        )}
        {excludedBy.length > 0 && (
          <small>
            {t('Left out by these Presets and those built on them: {{names}}', {
              names: excludedBy.map((preset) => preset.name).join(', '),
            })}
          </small>
        )}
        {gated && (
          <small>
            {t('This version has review findings, so setups leave it out until it is reviewed.')}
          </small>
        )}
      </div>
      <Button variant="secondary" disabled={busy} onClick={() => void toggle()}>
        {t(pinned ? 'Remove from every project' : 'Add to every project')}
      </Button>
    </div>
  );
}

export function EntryDetail(props: Props): ReactNode {
  const [selected, setSelected] = useState(props.id);
  const [dirty, setDirty] = useState(false);
  const guard = useDraftGuard(dirty, t('Skill snapshot'));
  const metadata = props.state.entries.find((entry) => entry.id === selected);
  if (!metadata) return null;
  const versions = props.state.entries
    .filter(
      (entry) =>
        entry.kind === metadata.kind &&
        entry.sourceId === metadata.sourceId &&
        entry.name === metadata.name,
    )
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const source = props.state.sources.find((value) => value.id === metadata.sourceId);
  const kind = t(kindNames[metadata.kind]);
  const usable = ['skill', 'mcp'].includes(metadata.kind);
  return (
    <Modal
      title={metadata.name}
      subtitle={
        source && source.type !== 'local'
          ? t('{{kind}} from {{source}}', { kind, source: source.name })
          : t('{{kind}} found on this machine', { kind })
      }
      onClose={() => guard(props.onClose)}
      wide
    >
      {props.currentProject && props.addToKit && usable && (
        <div className="entry-kit-action">
          <div>
            <strong>{t('Use in {{project}}', { project: props.currentProject.name })}</strong>
            <small>
              {t('Adds this version to the kit. You review the changes before applying.')}
            </small>
          </div>
          <Button
            disabled={props.currentProject.entryIds.includes(selected)}
            onClick={() => props.addToKit?.(selected)}
          >
            {t(
              props.currentProject.entryIds.includes(selected)
                ? 'Selected for the kit'
                : 'Add to project kit',
            )}
          </Button>
        </div>
      )}
      {versions.length > 1 && (
        <label className="version-picker" htmlFor="snapshot-version">
          {t('Version')}
          <Select
            label={t('Version')}
            id="snapshot-version"
            value={selected}
            onValueChange={(value) => {
              guard(() => setSelected(value));
            }}
            options={versions.map((version, index) => ({
              value: version.id,
              label: [
                ...(index === 0 ? [t('Newest')] : []),
                formatDate(version.updatedAt),
                version.digest.slice(0, 10),
                ...(version.archived ? [t('Archived')] : []),
              ].join(' · '),
            }))}
          />
        </label>
      )}
      <EntryInspector
        key={selected}
        {...props}
        id={selected}
        onRevision={setSelected}
        onDirtyChange={setDirty}
        guard={guard}
        actions={
          usable && (
            <>
              {(props.onInstall || props.onAddToKit) && (
                <div className="button-row entry-actions">
                  {props.onInstall && metadata.kind === 'skill' && (
                    <Button
                      onClick={() =>
                        guard(() =>
                          props.onInstall?.(
                            selected,
                            metadata.findings.some((finding) => finding.level !== 'info'),
                          ),
                        )
                      }
                    >
                      <Download size={14} />
                      {t('Install in a project…')}
                    </Button>
                  )}
                  {props.onAddToKit && (
                    <Button
                      variant="secondary"
                      onClick={() => guard(() => props.onAddToKit?.(selected))}
                    >
                      <Shapes size={14} />
                      {t('Add to a kit…')}
                    </Button>
                  )}
                </div>
              )}
              <EveryProjectAction
                {...props}
                entryId={selected}
                revisionIds={versions.map((version) => version.id).filter((id) => id !== selected)}
              />
            </>
          )
        }
      />
    </Modal>
  );
}

function EntryInspector({
  state,
  refresh,
  notify,
  id,
  onClose,
  onRevision,
  onDirtyChange,
  guard,
  actions,
}: Props & {
  onRevision: (id: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  guard: (action: () => void) => void;
  actions: ReactNode;
}): ReactNode {
  const entry = state.entries.find((value) => value.id === id)!;
  const [detail, setDetail] = useState<Detail>();
  const [error, setError] = useState('');
  const [tab, setTab] = useState<keyof typeof tabNames>('overview');
  const [tags, setTags] = useState(entry.tags.join(', '));
  const [source, setSource] = useState(entry.sourceId);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const returnFocus = useRef(false);
  const focusAfterCancel = (node: HTMLButtonElement | null) => {
    if (!node || !returnFocus.current) return;
    returnFocus.current = false;
    node.focus();
  };
  const cancelConfirm = () => {
    returnFocus.current = true;
    setConfirm(false);
  };
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [name, setName] = useState(entry.custom ? entry.name : `${entry.name.slice(0, 56)}-custom`);
  const [description, setDescription] = useState(entry.description);
  const [fileDirty, setFileDirty] = useState(false);
  const [aiDirty, setAiDirty] = useState(false);
  useEffect(() => {
    onDirtyChange(
      editing ||
        aiDirty ||
        fileDirty ||
        tags !== entry.tags.join(', ') ||
        source !== entry.sourceId,
    );
    return () => onDirtyChange(false);
  }, [editing, aiDirty, fileDirty, tags, source, entry.tags, entry.sourceId, onDirtyChange]);
  const family = new Set(
    entry.plugin
      ? state.entries
          .filter(
            (value) =>
              value.kind === 'plugin' &&
              value.name === entry.name &&
              value.sourceId === entry.sourceId,
          )
          .map((value) => value.id)
      : [id],
  );
  const locations = state.installations.filter((location) => family.has(location.entryId));
  const trusted = state.trust?.some((value) => value.id === id && value.digest === entry.digest);
  useEffect(() => {
    let live = true;
    void call('GET /api/v2/entries/:id', undefined, { params: { id } })
      .then((value) => {
        if (live) setDetail(value);
      })
      .catch((failure) => {
        if (live) setError(failure.message);
      });
    return () => {
      live = false;
    };
  }, [id]);
  async function act(work: () => Promise<unknown>, message: string): Promise<void> {
    setBusy(true);
    try {
      await work();
      await refresh();
      notify(message);
    } catch (failure) {
      notify((failure as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  async function revision(): Promise<void> {
    await act(async () => {
      const next =
        entry.kind === 'mcp'
          ? await call('POST /api/v2/mcp', {
              name,
              mcp: JSON.parse(draft),
              tags: tagValues,
            })
          : await call('POST /api/v2/fork', {
              fromId: id,
              name,
              ...(editing ? { body: draft, description, tags: tagValues } : {}),
            });
      await refresh();
      onRevision(next.id);
    }, t('New snapshot saved. Supporting files and existing project pins are preserved.'));
  }
  const tagValues = tags
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const reviewable = entry.findings.filter((finding) => finding.level !== 'info');
  const findings = entry.findings.map((finding) => (
    <div className={`finding ${finding.level}`} key={`${finding.code}:${finding.file}`}>
      <Badge
        tone={finding.level === 'block' ? 'red' : finding.level === 'review' ? 'amber' : 'neutral'}
      >
        {finding.level}
      </Badge>
      <p>{finding.message}</p>
      <small>{finding.file}</small>
    </div>
  ));
  return (
    <>
      <div className="detail-badges">
        {entry.custom && <Badge tone="green">{t('Custom')}</Badge>}
        {entry.archived && <Badge tone="amber">{t('Archived')}</Badge>}
        <span className="muted">{t('Saved {{date}}', { date: formatDate(entry.updatedAt) })}</span>
      </div>
      <div className="tabs compact">
        {(['overview', 'content', 'files', 'locations', 'details'] as const).map((value) => (
          <button
            type="button"
            key={value}
            aria-pressed={tab === value}
            className={tab === value ? 'active' : ''}
            onClick={() => (fileDirty || aiDirty ? guard(() => setTab(value)) : setTab(value))}
          >
            {t(tabNames[value])}
            {value === 'files' && detail && ` (${detail.files.length})`}
            {value === 'locations' && ` (${locations.length})`}
          </button>
        ))}
      </div>
      {error && (
        <div role="alert">
          <Notice tone="warning">{error}</Notice>
        </div>
      )}
      {tab === 'overview' && (
        <div className="entry-about">
          {entry.description && entry.description !== entry.name && (
            <p className="entry-summary">{entry.description}</p>
          )}
          {actions}
          {reviewable.length > 0 && (
            <div className="entry-flags">
              <Notice tone="warning">
                {t(
                  'Read these review findings before you use this. They are heuristic flags, not a security verdict.',
                )}
              </Notice>
              {findings}
            </div>
          )}
          <section className="entry-where" aria-labelledby="entry-where-title">
            <h3 id="entry-where-title">{t('Where it is installed')}</h3>
            {locations.length ? (
              <>
                <ul>
                  {locations.slice(0, COPIES_PREVIEW).map((location) => (
                    <li key={location.path + location.provider}>
                      <ClientMark id={location.provider} size={16} />
                      <strong translate="no">
                        {state.projects.find((project) => project.id === location.projectId)
                          ?.name ?? t('Global')}
                      </strong>
                      <span>{clientLabel(location.provider)}</span>
                    </li>
                  ))}
                </ul>
                {locations.length > COPIES_PREVIEW && (
                  <button
                    type="button"
                    className="inline-button"
                    onClick={() => setTab('locations')}
                  >
                    {t('See all: {{copies}}', { copies: copiesText(locations.length) })}
                  </button>
                )}
              </>
            ) : (
              <p className="muted">
                {t('Not installed yet. It stays in your Library until you add it to a project.')}
              </p>
            )}
          </section>
        </div>
      )}
      {tab === 'details' && (
        <div className="detail-overview">
          <div className="editor-form">
            {detail?.npm && <PackageVersion key={id} id={id} reference={detail.npm} />}
            {entry.plugin && (
              <Notice>
                {t(
                  'Native Plugin reference. Installation records, configuration, local packages, cache and catalogs are separate observations. Hooks and modules are never executed by discovery.',
                )}
              </Notice>
            )}
            <label>
              {t('Tags')}
              <input
                autoComplete="off"
                value={tags
                  .split(',')
                  .map((value) => value.trim())
                  .filter((value) => !isClassificationTag(value))
                  .join(', ')}
                onChange={(event) =>
                  setTags(
                    [
                      ...event.target.value.split(',').map((value) => value.trim()),
                      ...tagValues.filter(isClassificationTag),
                    ].join(', '),
                  )
                }
              />
            </label>
            <ClassificationEditor
              entry={entry}
              tags={tagValues}
              onChange={(values) => setTags(values.join(', '))}
            />
            <label htmlFor="entry-source">
              {t('Source')}
              <Select
                label={t('Source')}
                id="entry-source"
                value={source}
                onValueChange={setSource}
                searchable
                options={state.sources.map((value) => ({ value: value.id, label: value.name }))}
              />
            </label>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void act(
                  () =>
                    call(
                      'PATCH /api/v2/entries/:id',
                      { tags: tagValues, sourceId: source },
                      { params: { id } },
                    ),
                  'Tags and source saved.',
                )
              }
            >
              {t('Save tags and source')}
            </Button>
            {entry.derivedFrom && (
              <p className="muted">
                {t('Derived from snapshot ')}
                <code>{entry.derivedFrom}</code>
              </p>
            )}
            {entry.origins?.length ? (
              <div>
                <p className="eyebrow">{t('Where it came from')}</p>
                {entry.origins.map((origin) => (
                  <div
                    className="provenance-receipt"
                    key={`${origin.sourceId}:${origin.url}:${origin.path}:${origin.ref}`}
                  >
                    <ExternalLink href={origin.url || ''}>
                      {origin.url || origin.sourceId}
                    </ExternalLink>
                    {origin.ref && <code>{origin.ref.slice(0, 12)}</code>}
                    {origin.path && <small>{shortPath(origin.path)}</small>}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
          <div>
            <p className="eyebrow">{t('Content review')}</p>
            {entry.findings.length ? (
              findings
            ) : (
              <Notice>{t('No heuristic flags. This is not a security guarantee.')}</Notice>
            )}
            <p className="muted entry-snapshot">
              {t('Snapshot')} <code>{entry.digest.slice(0, 10)}</code>
            </p>
            <p className="muted">
              {t('Approving lets automatic setup add this exact version to projects you approved.')}
            </p>
            <div className="button-row detail-actions">
              <Button
                variant="secondary"
                disabled={
                  busy ||
                  !['skill', 'mcp'].includes(entry.kind) ||
                  (!trusted &&
                    (entry.archived || entry.findings.some((finding) => finding.level !== 'info')))
                }
                onClick={() =>
                  void act(
                    () =>
                      trusted
                        ? call('DELETE /api/v2/trust/:id', undefined, { params: { id } })
                        : call('POST /api/v2/trust/:id', undefined, { params: { id } }),
                    trusted
                      ? 'Snapshot approval revoked.'
                      : 'This exact snapshot is approved for trusted automation.',
                  )
                }
              >
                <Check size={14} />
                {trusted ? t('Revoke automation approval') : t('Approve snapshot for automation')}
              </Button>
              {entry.upstreamPath !== undefined && (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      const origin = entry.origins?.findLast(
                        (origin) =>
                          origin.ref === entry.upstreamRef &&
                          origin.path === entry.upstreamPath &&
                          origin.url?.startsWith('https://github.com/'),
                      );
                      let sourceId = entry.sourceId;
                      if (origin?.url) {
                        const known = state.sources.find((source) => source.url === origin.url);
                        sourceId =
                          known?.id ||
                          (
                            await call('POST /api/v2/sources', {
                              url: origin.url,
                              research: false,
                            })
                          ).id;
                      }
                      const next = await call(
                        'POST /api/v2/sources/:id/import',
                        { path: `${entry.upstreamPath ? `${entry.upstreamPath}/` : ''}SKILL.md` },
                        { params: { id: sourceId } },
                      );
                      await refresh();
                      onRevision(next.id);
                    }, 'Latest snapshot fetched. Installed projects keep their pinned versions.')
                  }
                >
                  <RefreshCw size={14} />
                  {t('Fetch latest snapshot')}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
      {tab === 'content' &&
        (detail ? (
          <>
            <div className="code-toolbar">
              <span>
                {entry.kind === 'mcp'
                  ? t('Canonical definition · JSON')
                  : entry.kind === 'plugin'
                    ? entry.plugin
                      ? t('Native Plugin reference · JSON')
                      : t('Native plugin installation recipe')
                    : 'SKILL.md'}
              </span>
              <CopyButton text={detail.entry.body} />
            </div>
            {editing ? (
              <div className="editor-form">
                <AiAssist
                  onDirtyChange={setAiDirty}
                  settings={state.settings}
                  task={entry.kind === 'mcp' ? 'mcp' : 'skill'}
                  label={t('Improve or format with AI')}
                  current={JSON.stringify({
                    name,
                    description,
                    body: draft,
                    tags: tags
                      .split(',')
                      .map((tag) => tag.trim())
                      .filter(Boolean),
                  })}
                  onUse={(proposal) => {
                    if (proposal.kind === 'skill') {
                      setName(proposal.name);
                      setDescription(proposal.description);
                      setDraft(proposal.body);
                      setTags(proposal.tags.join(', '));
                    }
                    if (proposal.kind === 'mcp') {
                      setName(proposal.name);
                      setDraft(JSON.stringify(proposal.mcp, null, 2));
                      setTags(proposal.tags.join(', '));
                    }
                  }}
                />
                <label>
                  {entry.kind === 'skill' ? t('Skill name') : t('Name')}
                  <input
                    autoComplete="off"
                    value={name}
                    maxLength={64}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                {entry.kind === 'skill' && (
                  <label>
                    {t('Description')}
                    <textarea
                      rows={3}
                      value={description}
                      maxLength={1024}
                      onChange={(event) => setDescription(event.target.value)}
                    />
                  </label>
                )}
                <label>
                  {entry.kind === 'mcp'
                    ? t('MCP definition')
                    : t('Instructions · frontmatter and resources are retained')}
                  <textarea
                    className="code-editor"
                    rows={18}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    spellCheck={false}
                  />
                </label>
              </div>
            ) : (
              <pre className="content-preview">{detail.entry.body}</pre>
            )}
            {['skill', 'mcp'].includes(entry.kind) && (
              <div className="button-row">
                {editing ? (
                  <>
                    <Button disabled={busy || !draft.trim()} onClick={() => void revision()}>
                      <Save size={14} />
                      {t('Save new snapshot')}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() =>
                        guard(() => {
                          setEditing(false);
                          setName(entry.custom ? entry.name : `${entry.name.slice(0, 56)}-custom`);
                          setDescription(entry.description);
                          setTags(entry.tags.join(', '));
                        })
                      }
                    >
                      {t('Cancel editing')}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setDraft(
                          entry.kind === 'mcp'
                            ? detail.entry.body
                            : detail.entry.body
                                .replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
                                .replace(/^\s*\n/, ''),
                        );
                        setEditing(true);
                      }}
                    >
                      {entry.custom ? t('Edit content') : t('Edit a custom fork')}
                    </Button>
                    {!entry.custom && entry.kind === 'skill' && (
                      <Button variant="secondary" disabled={busy} onClick={() => void revision()}>
                        <Copy size={14} />
                        {t('Fork with supporting files')}
                      </Button>
                    )}
                  </>
                )}
              </div>
            )}
            {entry.kind === 'mcp' && !editing && <McpTest id={detail.entry.id} />}
          </>
        ) : (
          <Spinner text={t('Loading content…')} />
        ))}
      {tab === 'files' &&
        (detail ? (
          <SnapshotFiles
            {...{ detail, refresh, notify, onRevision, guard }}
            onDirtyChange={setFileDirty}
          />
        ) : (
          <Spinner text={t('Loading files…')} />
        ))}
      {tab === 'locations' && (
        <div className="location-list">
          {entry.plugin && (
            <Notice>
              {t(
                'Evidence across all snapshots of this Plugin. This does not confirm that it is loaded in the current session.',
              )}
            </Notice>
          )}
          {locations.length ? (
            locations.map((location) => (
              <div key={location.path + location.provider}>
                <FolderOpen size={17} />
                <div>
                  <code>
                    {shortPath(
                      location.plugin ? location.path.split('#plugin:')[0]! : location.path,
                    )}
                  </code>
                  <span>
                    {clientLabel(location.provider)} ·{' '}
                    {location.plugin
                      ? t(pluginEvidenceLabels[location.plugin.evidence])
                      : location.storage || location.scope}
                    {location.plugin?.declaredScope && ` · ${location.plugin.declaredScope}`}
                    {location.plugin?.version && ` · ${location.plugin.version}`}
                    {location.plugin?.enabled !== undefined &&
                      ` · ${t(location.plugin.enabled ? 'Enabled in configuration' : 'Disabled in configuration')}`}
                    {t(' · observed')} {formatDate(location.lastSeen)}
                  </span>
                </div>
                <Badge>{location.scope}</Badge>
              </div>
            ))
          ) : (
            <Empty
              title={t('Kept in your library')}
              text={t('This snapshot has no observed project installation yet.')}
            />
          )}
        </div>
      )}
      {tab === 'details' && (
        <div className="detail-danger">
          {entry.archived ? (
            <>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void act(
                    () =>
                      call(
                        'PATCH /api/v2/entries/:id',
                        { tags: entry.tags, archived: false },
                        { params: { id } },
                      ),
                    'Snapshot restored to the library.',
                  )
                }
              >
                {t('Restore snapshot')}
              </Button>
              {confirm ? (
                <>
                  <span>
                    {t('Permanently delete this snapshot? Referenced snapshots are protected.')}
                  </span>
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await call('DELETE /api/v2/entries/:id/purge', undefined, {
                          params: { id },
                        });
                        onClose();
                      }, 'Unreferenced snapshot deleted.')
                    }
                  >
                    {t('Delete permanently')}
                  </Button>
                  <Button ref={focusOnMount} variant="ghost" onClick={cancelConfirm}>
                    {t('Cancel')}
                  </Button>
                </>
              ) : (
                <button
                  ref={focusAfterCancel}
                  type="button"
                  className="inline-button muted"
                  onClick={() => setConfirm(true)}
                >
                  <Trash2 size={13} />
                  {t('Delete permanently…')}
                </button>
              )}
            </>
          ) : confirm ? (
            <>
              <span>{t('Archive this snapshot? Project pins and files stay available.')}</span>
              <Button
                variant="danger"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await call('DELETE /api/v2/entries/:id', undefined, { params: { id } });
                    onClose();
                  }, 'Snapshot archived.')
                }
              >
                {t('Archive snapshot')}
              </Button>
              <Button ref={focusOnMount} variant="ghost" onClick={cancelConfirm}>
                {t('Cancel')}
              </Button>
            </>
          ) : (
            <button
              ref={focusAfterCancel}
              type="button"
              className="inline-button muted"
              onClick={() => setConfirm(true)}
            >
              <Trash2 size={13} />
              {t('Archive snapshot')}
            </button>
          )}
        </div>
      )}
    </>
  );
}

function SnapshotFiles({
  detail,
  refresh,
  notify,
  onRevision,
  onDirtyChange,
  guard,
}: Pick<Props, 'refresh' | 'notify'> & {
  detail: Detail;
  onRevision: (id: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  guard: (action: () => void) => void;
}): ReactNode {
  const [fileRequest, setFileRequest] = useState<{ index: number }>();
  const selected = fileRequest?.index;
  const [file, setFile] = useState<FileContent>();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newPath, setNewPath] = useState('references/notes.md');
  const [newText, setNewText] = useState('');
  const [executable, setExecutable] = useState(false);
  const [removing, setRemoving] = useState(false);
  const keepFocus = useRef(false);
  const focusAfterKeep = (node: HTMLButtonElement | null) => {
    if (!node || !keepFocus.current) return;
    keepFocus.current = false;
    node.focus();
  };
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [pane, setPane] = useState<FilePane>('files');
  const [error, setError] = useState('');
  useEffect(() => {
    onDirtyChange(adding || Boolean(file && draft !== file.text));
    return () => onDirtyChange(false);
  }, [adding, file, draft, onDirtyChange]);
  useEffect(() => {
    if (!fileRequest || adding) return;
    const controller = new AbortController();
    setFile(undefined);
    setError('');
    void call('GET /api/v2/entries/:id/files/:index', undefined, {
      params: { id: detail.entry.id, index: String(fileRequest.index) },
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted) {
          setFile(value);
          setDraft(value.text);
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setError(failure instanceof Error ? failure.message : t('Could not read this file.'));
      });
    return () => controller.abort();
  }, [fileRequest, detail.entry.id, adding]);
  async function save(remove = false): Promise<void> {
    if (!adding && !file) return;
    setBusy(true);
    try {
      const params = { params: { id: detail.entry.id } };
      const entry = remove
        ? await call('POST /api/v2/entries/:id/files/remove', { path: file!.path }, params)
        : await call(
            'POST /api/v2/entries/:id/files',
            {
              path: adding ? newPath : file!.path,
              text: adding ? newText : draft,
              executable: adding ? executable : file!.executable,
            },
            params,
          );
      await refresh();
      onRevision(entry.id);
      notify(
        remove
          ? t('Supporting file removed in a new snapshot.')
          : t('Supporting file saved as a new snapshot.'),
      );
    } catch (error) {
      notify((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  if (!detail.files.length) return <Notice>{t('No supporting files for this entry type.')}</Notice>;
  const matches = detail.files
    .map((value, index) => ({ ...value, index }))
    .filter((value) => value.path.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const editable = file && detail.entry.custom && !file.binary && !file.redacted && !file.truncated;
  function choose(index: number): void {
    if (index === selected && !adding) {
      setPane('reader');
      return;
    }
    guard(() => {
      setFile(undefined);
      setError('');
      setFileRequest({ index });
      setAdding(false);
      setRemoving(false);
      setPane('reader');
    });
  }
  function toggleAdding(): void {
    guard(() => {
      setAdding(!adding);
      setRemoving(false);
      setNewText('');
      setPane(adding && selected === undefined ? 'files' : 'reader');
    });
  }
  return (
    <FileWorkspace
      pane={pane}
      onPaneChange={setPane}
      selectionKey={adding ? 'new-file' : selected}
      sidebar={
        <>
          <div className="file-sidebar-heading">
            <h3>{t('Files')}</h3>
            <span>{detail.files.length}</span>
          </div>
          <SearchBox
            label={t('Search supporting files')}
            placeholder={t('Search supporting files…')}
            value={query}
            onChange={(value) => {
              setQuery(value);
              setVisibleCount(PAGE_SIZE);
            }}
          />
          <div className="file-list">
            {matches.slice(0, visibleCount).map((value) => (
              <button
                type="button"
                className={selected === value.index ? 'selected' : ''}
                aria-pressed={!adding && selected === value.index}
                aria-label={value.path}
                key={value.path}
                onClick={() => choose(value.index)}
              >
                <FileText size={15} />
                <span className="snapshot-file-name">
                  <code>{value.path}</code>
                  <small>
                    {formatBytes(value.bytes)}
                    {value.executable ? ` · ${t('Executable')}` : ''}
                  </small>
                </span>
              </button>
            ))}
            {!matches.length && <p className="field-help">{t('No files match this search.')}</p>}
            {matches.length > visibleCount && (
              <Button variant="ghost" onClick={() => setVisibleCount((value) => value + PAGE_SIZE)}>
                {t('Show more files')}
              </Button>
            )}
          </div>
          {detail.entry.custom && (
            <Button variant="secondary" onClick={toggleAdding}>
              {adding ? t('Cancel new file') : t('Add supporting file')}
            </Button>
          )}
        </>
      }
    >
      {adding || selected !== undefined ? (
        <>
          <div className="file-reader-header">
            <div>
              <h3 className="file-reader-heading" tabIndex={-1}>
                {adding ? t('New supporting file') : detail.files[selected!]?.path}
              </h3>
              {file && !adding && <small>{formatBytes(file.bytes)}</small>}
            </div>
            {file && !adding && !file.binary && <CopyButton text={file.text} />}
          </div>
          <FileScrollArea className="file-reader-scroll" label={t('File reading area')}>
            {adding ? (
              <div className="editor-form">
                <label>
                  {t('Relative file path')}
                  <input
                    autoComplete="off"
                    value={newPath}
                    onChange={(event) => setNewPath(event.target.value)}
                  />
                </label>
                <label>
                  {t('New file content')}
                  <textarea
                    className="code-editor"
                    rows={12}
                    value={newText}
                    onChange={(event) => setNewText(event.target.value)}
                    spellCheck={false}
                  />
                </label>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={executable}
                    onChange={(event) => setExecutable(event.target.checked)}
                  />
                  {t('Executable resource')}
                </label>
              </div>
            ) : file ? (
              file.binary ? (
                <Notice>{t('Binary resource. Kept intact in its snapshot.')}</Notice>
              ) : (
                <>
                  {(file.redacted || file.truncated) && (
                    <Notice tone="warning">
                      {file.redacted ? t('Sensitive-looking text is masked. ') : ''}
                      {file.truncated ? t('Preview is truncated. ') : ''}
                      {t('Editing is disabled to protect the original bytes.')}
                    </Notice>
                  )}
                  {editable ? (
                    <label className="editor-form">
                      {t('File content')}
                      <textarea
                        className="code-editor"
                        rows={16}
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        spellCheck={false}
                      />
                    </label>
                  ) : (
                    <pre className="content-preview">{file.text}</pre>
                  )}
                </>
              )
            ) : error ? (
              <div className="file-reader-error" role="alert">
                <p>{error}</p>
                <Button
                  variant="secondary"
                  onClick={() => setFileRequest((current) => (current ? { ...current } : current))}
                >
                  {t('Try again')}
                </Button>
              </div>
            ) : (
              <Spinner text={t('Loading file…')} />
            )}
          </FileScrollArea>
          {(adding || editable) && (
            <div className="file-reader-footer button-row">
              <Button
                disabled={busy || (adding ? !newPath.trim() : draft === file?.text)}
                onClick={() => void save()}
              >
                <Save size={14} />
                {adding ? t('Save new file') : t('Save file revision')}
              </Button>
              {!adding &&
                file?.path !== 'SKILL.md' &&
                (removing ? (
                  <>
                    <span>{t('Remove this file in a new snapshot?')}</span>
                    <Button variant="danger" disabled={busy} onClick={() => void save(true)}>
                      {t('Remove file')}
                    </Button>
                    <Button
                      ref={focusOnMount}
                      variant="ghost"
                      onClick={() => {
                        keepFocus.current = true;
                        setRemoving(false);
                      }}
                    >
                      {t('Keep file')}
                    </Button>
                  </>
                ) : (
                  <Button ref={focusAfterKeep} variant="ghost" onClick={() => setRemoving(true)}>
                    {t('Remove supporting file…')}
                  </Button>
                ))}
            </div>
          )}
        </>
      ) : (
        <div className="file-reader-empty">
          <FileText size={30} strokeWidth={1.2} />
          <h3>{t('Choose a file to read')}</h3>
          <p>{t('Search or browse the files on the left. Selected content opens here.')}</p>
        </div>
      )}
    </FileWorkspace>
  );
}
