import { createHash } from 'node:crypto';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

import { LegacyPreviewStatus } from '../../../shared/uwork/constants';
import type {
  LegacyPreview, LegacyPreviewProject, LegacyPreviewReport, LegacyPreviewSession,
} from '../../../shared/uwork/types';
import { attachmentQuery, checkAttachments } from './attachments';
import { directoryStatus, networkPath, resolveLegacyPaths } from './paths';
import { PreviewError, PreviewReader } from './reader';

const LocalHost = 'local';
const RemotePrefix = 'remote:';
const LegacyProvider = 'glm';

interface Task {
  id: string;
  host: string;
  hostKind: string;
  project: string | null;
  workspace: string;
  key: string;
  identity: string | null;
  cwd: string;
  provider: string | null;
  created: number | null;
  title: string;
  archived: number;
  pinned: number;
}

interface SessionRow {
  directory: string;
  workspace_id: string | null;
  time_deleted: number | null;
  time_updated: number;
  title: string;
}

function readProjects(db: DatabaseSync) {
  const projects = new Map<string, LegacyPreviewProject>();
  const removed = new Set<string>();
  for (const row of db.prepare(`
    SELECT p.project_id, p.name, p.pinned, p.deleted
    FROM projects p JOIN hosts h USING(host_id)
    WHERE h.host_id=? AND h.kind=? ORDER BY p.pinned DESC, p.position, p.project_id
  `).iterate(LocalHost, LocalHost)) {
    const id = String(row.project_id);
    if (row.deleted) removed.add(id);
    else projects.set(id, { name: String(row.name), pinned: Boolean(row.pinned), roots: [], sessions: [] });
  }
  for (const row of db.prepare(`
    SELECT project_id, root_path, is_primary FROM project_roots ORDER BY position, root_path
  `).iterate()) {
    const directory = String(row.root_path);
    projects.get(String(row.project_id))?.roots.push({
      path: directory, primary: Boolean(row.is_primary), status: directoryStatus(directory),
    });
  }
  return { projects, removed };
}

function readTasks(db: DatabaseSync) {
  return db.prepare(`
    SELECT t.task_id AS id, t.host_id AS host, h.kind AS hostKind, t.project_id AS project,
      t.workspace_path AS workspace, t.workspace_key AS key, t.workspace_identity AS identity,
      coalesce(nullif(t.root_path, ''), t.workspace_path) AS cwd, t.provider, t.cli_created_at AS created,
      CASE WHEN t.title_overridden=1 THEN t.title ELSE coalesce(nullif(t.cli_title, ''), t.title) END AS title,
      t.archived, t.pinned
    FROM tasks t LEFT JOIN hosts h USING(host_id)
    WHERE t.deleted=0 AND coalesce(t.cli_deleted, 0)=0
    ORDER BY t.pinned DESC, t.sort_order IS NULL, t.sort_order, t.cli_updated_at DESC, t.task_id
  `).iterate() as unknown as Iterable<Task>;
}

function sessionQueries(db: DatabaseSync) {
  return {
    session: db.prepare('SELECT directory, workspace_id, time_deleted, time_updated, title FROM session WHERE id=?'),
    messages: db.prepare('SELECT count(*) AS n FROM message WHERE session_id=?'),
    files: attachmentQuery(db),
  };
}

function belongsToTask(session: SessionRow, task: Task) {
  // A local worktree keeps the project's workspace_key but executes in root_path.
  return session.directory === task.cwd
    && (session.workspace_id || task.workspace) === (task.identity || task.workspace);
}

function snapshotSession(reader: PreviewReader, root: string, task: Task): LegacyPreviewSession | undefined {
  if (!/^[a-zA-Z0-9_-]+$/u.test(task.id)) return;
  const hash = createHash('sha256').update(task.identity || task.workspace).digest('hex').slice(0, 12);
  const base = path.join(root, 'v2', 'sessions', hash, task.id);
  if (reader.hasFile(base + '.deleted.json')) return;
  const file = reader.json(base + '.json', 32 * 1024 * 1024);
  if (!file) return;
  const meta = file.meta as Record<string, unknown> | undefined;
  if (meta?.taskId !== task.id || meta.workspacePath !== task.workspace
    || (meta.workspaceIdentity || task.workspace) !== (task.identity || task.workspace)
    || !Array.isArray(file.messages) || !file.messages.length) return;
  let attachments = 0;
  for (const message of file.messages) {
    if (!message || !['user', 'assistant'].includes(message.role) || typeof message.content !== 'string'
        || !Number.isFinite(message.timestamp)) return;
    if (Array.isArray(message.attachments)) attachments += message.attachments.length;
  }
  return {
    title: task.title || String(meta.title ?? ''), cwd: task.cwd, cwdStatus: directoryStatus(task.cwd), pinned: Boolean(task.pinned),
    archived: Boolean(task.archived), messages: file.messages.length, attachments,
    missingAttachments: 0, uncheckedAttachments: attachments,
  };
}

function createSessionLookup(reader: PreviewReader) {
  const sources = new Map<DatabaseSync, ReturnType<typeof sessionQueries>>();
  return (file: string, task: Task) => {
    const db = reader.database(file);
    if (!db) return;
    let queries = sources.get(db);
    if (!queries) {
      queries = sessionQueries(db);
      sources.set(db, queries);
    }
    const row = queries.session.get(task.id) as unknown as SessionRow | undefined;
    return row && { row, queries };
  };
}

function scan(reader: PreviewReader, paths: ReturnType<typeof resolveLegacyPaths>): LegacyPreview {
  const index = reader.database(paths.index);
  if (!index) return { status: LegacyPreviewStatus.Missing };
  const { projects, removed } = readProjects(index);
  const report: LegacyPreviewReport = {
    status: LegacyPreviewStatus.Ready, root: paths.root, projects: [...projects.values()],
    unassigned: [], removedProject: [], indexed: 0, unverified: 0, unmatched: 0, deleted: 0,
    remoteProjects: Number(index.prepare('SELECT count(*) AS n FROM remote_project_entries').get()?.n),
    remoteTasks: 0, snapshots: 0, duplicateSources: 0, conflictingSources: 0, unreadable: 0, sharedUnavailable: false,
  };
  const lookup = createSessionLookup(reader);
  const legacyLookup = (task: Task) => {
    if (paths.shared === paths.managed || report.sharedUnavailable) return;
    try {
      return lookup(paths.shared, task);
    } catch (error) {
      if (error instanceof PreviewError && error.status === LegacyPreviewStatus.Changed) throw error;
      // An unrelated or inaccessible ZCode database must not hide good UWork projects.
      report.sharedUnavailable = true;
    }
  };
  const ledger = reader.json(paths.managed + '.uwork-migration.json');
  if (ledger && ledger.phase !== 'complete') throw new PreviewError(LegacyPreviewStatus.PendingMove);

  function inspectTask(task: Task, group: LegacyPreviewSession[]) {
    const owned = task.provider === LegacyProvider && task.created !== null;
    if (owned) {
      const override = paths.sessionOverride(task.workspace);
      if (override && networkPath(override)) {
        report.unreadable++;
        return;
      }
      const primary = lookup(override ?? paths.managed, task);
      const legacy = override ? undefined : legacyLookup(task);
      // A completed move makes the managed database authoritative. A leftover
      // shared row alone cannot resurrect a chat removed from the active store.
      const match = primary ?? (ledger ? undefined : legacy);
      if (match) {
        if (!belongsToTask(match.row, task)) {
          report.unmatched++;
          return;
        }
        if (match.row.time_deleted !== null) {
          report.deleted++;
          return;
        }
        const messages = Number(match.queries.messages.get(task.id)?.n);
        if (primary && legacy && legacy.row.time_deleted === null && belongsToTask(legacy.row, task)) {
          report.duplicateSources++;
          if (primary.row.time_updated !== legacy.row.time_updated
              || messages !== Number(legacy.queries.messages.get(task.id)?.n)) report.conflictingSources++;
        }
        group.push({
          title: task.title || match.row.title, cwd: task.cwd, cwdStatus: directoryStatus(task.cwd),
          archived: Boolean(task.archived), pinned: Boolean(task.pinned), messages,
          ...checkAttachments(match.queries.files, task.id, paths.cli),
        });
        return;
      }
    }
    const snapshot = (owned || task.provider === null) && snapshotSession(reader, paths.root, task);
    if (snapshot) {
      group.push(snapshot);
      report.snapshots++;
    } else if (owned) report.unmatched++;
    else report.unverified++;
  }

  for (const task of readTasks(index)) {
    if ((task.host && task.host !== LocalHost) || (task.hostKind && task.hostKind !== LocalHost)
        || task.identity?.startsWith(RemotePrefix) || task.key.startsWith(RemotePrefix)) {
      report.remoteTasks++;
      continue;
    }
    report.indexed++;
    const group = task.project === null ? report.unassigned
      : removed.has(task.project) ? report.removedProject : projects.get(task.project)?.sessions;
    if (!group || task.host !== LocalHost || task.hostKind !== LocalHost
        || !path.isAbsolute(task.workspace) || !path.isAbsolute(task.cwd)
        || task.key !== (task.identity || task.workspace)) {
      report.unverified++;
      continue;
    }

    try {
      inspectTask(task, group);
    } catch (error) {
      if (error instanceof PreviewError && error.status === LegacyPreviewStatus.Changed) throw error;
      report.unreadable++;
    }
  }
  return report;
}

export interface PreviewOptions {
  home: string;
  env: NodeJS.ProcessEnv;
  scratch: string;
  selected?: string;
}

export function previewLegacyUwork(options: PreviewOptions): LegacyPreview {
  const reader = new PreviewReader(options.scratch);
  try {
    const result = scan(reader, resolveLegacyPaths(reader, options.env, options.home, options.selected));
    reader.checkStable();
    return result;
  } catch (error) {
    if (error instanceof PreviewError) return { status: error.status };
    const code = (error as NodeJS.ErrnoException).code;
    return { status: error instanceof SyntaxError || code === 'ERR_SQLITE_ERROR'
      ? LegacyPreviewStatus.Unsupported : LegacyPreviewStatus.Unavailable };
  } finally {
    reader.close();
  }
}
