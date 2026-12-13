import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { LegacyDirectoryStatus, LegacyPreviewStatus } from '../../../shared/uwork/constants';
import { directoryStatus, legacyHomes } from './paths';
import { previewLegacyUwork } from './preview';
import { PreviewError, PreviewReader } from './reader';

let home: string;
let root: string;
let index: string;
let managed: string;
let shared: string;
let scratch: string;
let workspace: string;
const open: DatabaseSync[] = [];

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'uwork-preview-test-'));
  root = path.join(home, '资料 #1', '.uwork');
  workspace = path.join(home, 'project');
  index = path.join(root, 'v2', 'tasks-index.sqlite');
  managed = path.join(root, 'cli', 'db', 'db.sqlite');
  shared = path.join(home, '.zcode', 'cli', 'db', 'db.sqlite');
  scratch = path.join(home, 'scratch');
  fs.mkdirSync(scratch);
});
afterEach(() => {
  for (const db of open.splice(0)) if (db.isOpen) db.close();
  fs.rmSync(home, { recursive: true, force: true });
});

function database(file: string, schema: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  open.push(db);
  db.exec(schema);
  return db;
}

function createIndex() {
  const db = database(index, `
    CREATE TABLE hosts(host_id TEXT PRIMARY KEY, kind TEXT);
    INSERT INTO hosts VALUES ('local','local'), ('remote','ssh');
    CREATE TABLE projects(project_id TEXT, host_id TEXT, name TEXT, pinned INTEGER, deleted INTEGER, position INTEGER);
    INSERT INTO projects VALUES ('a','local','A',0,0,2), ('b','local','B',1,0,1), ('c','local','C',0,1,3);
    CREATE TABLE project_roots(project_id TEXT, root_path TEXT, position INTEGER, is_primary INTEGER);
    INSERT INTO project_roots VALUES ('a','main',0,1), ('a','secondary',1,0), ('b','main',0,1);
    CREATE TABLE remote_project_entries(entry_id TEXT);
    INSERT INTO remote_project_entries VALUES ('remote');
    CREATE TABLE tasks(task_id TEXT, host_id TEXT DEFAULT 'local', project_id TEXT,
      workspace_path TEXT, workspace_key TEXT, workspace_identity TEXT, root_path TEXT,
      provider TEXT DEFAULT 'glm', cli_created_at INTEGER DEFAULT 1, cli_updated_at INTEGER DEFAULT 2,
      archived INTEGER DEFAULT 0, pinned INTEGER DEFAULT 0, deleted INTEGER DEFAULT 0,
      cli_deleted INTEGER, title_overridden INTEGER DEFAULT 0, title TEXT DEFAULT '', cli_title TEXT, sort_order INTEGER);
  `);
  return db;
}

function task(db: DatabaseSync, id: string, project: string | null = 'a') {
  db.prepare(`INSERT INTO tasks(task_id,project_id,workspace_path,workspace_key,root_path,cli_title)
    VALUES(?,?,?,?,?,?)`).run(id, project, workspace, workspace, workspace, id);
}

function createHistory(file = managed) {
  return database(file, `
    CREATE TABLE session(id TEXT PRIMARY KEY, directory TEXT, workspace_id TEXT, time_deleted INTEGER, title TEXT, time_updated INTEGER);
    CREATE TABLE message(id TEXT PRIMARY KEY, session_id TEXT, data TEXT);
    CREATE TABLE part(session_id TEXT, message_id TEXT, data TEXT);
  `);
}

function history(db: DatabaseSync, id: string, cwd = workspace) {
  db.prepare("INSERT INTO session VALUES(?,?,NULL,NULL,'session title',1)").run(id, cwd);
  db.prepare("INSERT INTO message VALUES(?,?,'sensitive prompt')").run(id, id);
}

function preview(env: NodeJS.ProcessEnv = {}) {
  return previewLegacyUwork({ home, env: { HOME: home, UWORK_DATA_BASE_DIR: path.dirname(root), ...env }, scratch });
}

function proofBytes(name: string, size: number): Buffer {
  if (process.platform !== 'win32' || !name.endsWith('-shm') || size < 128) {
    return fs.readFileSync(name);
  }

  // SQLite reserves bytes 120–127 for mandatory WAL locks on Windows.
  // Read all other bytes without disturbing the open writer or its transaction.
  const bytes = Buffer.alloc(size);
  const fd = fs.openSync(name, 'r');
  try {
    for (const [start, end] of [[0, 120], [128, size]]) {
      let offset = start;
      while (offset < end) {
        const read = fs.readSync(fd, bytes, offset, end - offset, offset);
        if (!read) throw new Error('Unexpected end of SQLite shared memory');
        offset += read;
      }
    }
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}

function fileProof(files: string[]) {
  return files.flatMap(file => ['', '-wal', '-shm', '-journal'].map(suffix => {
    const name = file + suffix;
    const stat = fs.statSync(name, { throwIfNoEntry: false });
    return stat ? [stat.mtimeMs, createHash('sha256').update(proofBytes(name, stat.size)).digest('hex')] : null;
  }));
}

describe('UWork read-only migration preview', () => {
  test('does not create an index, read an unrelated shared database or run a pending move', () => {
    fs.mkdirSync(path.dirname(shared), { recursive: true });
    fs.writeFileSync(shared, 'not a database');
    expect(preview()).toEqual({ status: LegacyPreviewStatus.Missing });
    expect(fs.existsSync(root)).toBe(false);
    const config = path.join(home, '.uwork', 'v2', 'setting.json');
    fs.mkdirSync(path.dirname(config), { recursive: true });
    fs.writeFileSync(config, JSON.stringify({ dataBaseDir: path.dirname(root), pendingDataDirectoryMigration: {} }));
    expect(preview()).toEqual({ status: LegacyPreviewStatus.PendingMove });
    expect(fs.existsSync(root)).toBe(false);
  });

  test('preserves empty and multi-root projects, filters unowned records, joins identity and counts a duplicate once', () => {
    const db = createIndex();
    const current = createHistory();
    const old = createHistory(shared);
    for (const id of ['a1', 'stale', 'remote', 'identity', 'deleted', 'excluded', 'tombstone']) {
      task(db, id);
      history(current, id);
    }
    task(db, 'lost', 'c');
    task(db, 'loose', null);
    history(old, 'loose');
    history(old, 'a1');
    history(old, 'tombstone');
    history(old, 'only-in-other-product');
    history(current, 'lost');
    db.exec(`UPDATE tasks SET archived=1, title_overridden=1, title='custom' WHERE task_id='a1';
      UPDATE tasks SET provider=NULL, cli_created_at=NULL WHERE task_id='stale';
      UPDATE tasks SET host_id='remote' WHERE task_id='remote';
      UPDATE tasks SET deleted=1 WHERE task_id='deleted';
      UPDATE tasks SET cli_deleted=1 WHERE task_id='excluded';`);
    current.exec(`UPDATE session SET workspace_id='different' WHERE id='identity';
      UPDATE session SET time_deleted=2 WHERE id='tombstone';`);
    db.close();
    current.close();
    old.close();
    const before = fileProof([index, managed, shared]);
    const result = preview();
    expect(result).toMatchObject({
      status: LegacyPreviewStatus.Ready, indexed: 6, remoteTasks: 1, remoteProjects: 1,
      duplicateSources: 1, unverified: 1, unmatched: 1, deleted: 1,
      projects: [
        { name: 'B', sessions: [], pinned: true },
        { name: 'A', roots: [{ path: 'main', primary: true }, { path: 'secondary', primary: false }],
          sessions: [{ title: 'custom', archived: true, messages: 1 }] },
      ],
      unassigned: [{ title: 'loose' }], removedProject: [{ title: 'lost' }],
    });
    expect(JSON.stringify(result)).not.toMatch(/sensitive prompt|only-in-other-product|tombstone|stale/);
    expect(fileProof([index, managed, shared])).toEqual(before);
    expect(fs.readdirSync(scratch)).toEqual([]);
  });

  test('sees committed WAL records without modifying either writer, source sidecars or visibility of uncommitted rows', () => {
    const db = createIndex();
    const current = createHistory();
    for (const writer of [db, current]) writer.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;');
    task(db, 'one');
    history(current, 'one');
    current.exec("BEGIN IMMEDIATE; INSERT INTO message VALUES('running','one','in flight');");
    const before = fileProof([index, managed]);
    expect(preview()).toMatchObject({ status: LegacyPreviewStatus.Ready,
      projects: [{ sessions: [] }, { sessions: [{ title: 'one', messages: 1 }] }] });
    expect(fileProof([index, managed])).toEqual(before);
    current.exec('COMMIT');
    expect(current.prepare('SELECT count(*) AS n FROM message').get()?.n).toBe(2);
  });

  test('uses settings, explicit per-workspace databases and worktree cwd, with environment taking precedence', () => {
    const db = createIndex();
    task(db, 'branch');
    const cwd = path.join(home, 'worktree');
    db.prepare('UPDATE tasks SET root_path=?').run(cwd);
    const settings = path.join(home, '.uwork', 'v2', 'setting.json');
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, JSON.stringify({ dataBaseDir: path.dirname(root) }));
    const project = path.join(workspace, '.zcode');
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, 'config.json'), JSON.stringify({ storage: { sessionDbPath: 'other.db' } }));
    history(createHistory(path.join(workspace, 'other.db')), 'branch', cwd);
    expect(preview({ UWORK_DATA_BASE_DIR: home })).toMatchObject({
      projects: [{ sessions: [] }, { sessions: [{ cwd, title: 'branch' }] }],
    });
    expect(preview({ ZCODE_SESSION_DB_PATH: '~/missing.db' })).toMatchObject({ unmatched: 1 });
    expect(fs.existsSync(path.join(home, 'missing.db'))).toBe(false);
  });

  test('uses platform-specific historical home, independently of the desktop home override', () => {
    const env = { ZCODE_DESKTOP_HOME_DIR: 'desktop', HOME: 'posix', USERPROFILE: 'windows' };
    expect(legacyHomes(env, 'fallback', 'win32')).toEqual({ desktop: 'desktop', historical: 'windows' });
    for (const platform of ['linux', 'darwin'] as const) {
      expect(legacyHomes(env, 'fallback', platform)).toEqual({ desktop: 'desktop', historical: 'posix' });
    }
  });

  test('keeps manual scans inside the chosen index and never makes missing working folders', () => {
    task(createIndex(), 'one');
    history(createHistory(), 'one');
    for (const selected of [root, path.dirname(root)]) {
      const result = previewLegacyUwork({ home, env: { HOME: home }, selected, scratch });
      expect(result).toMatchObject({
        status: LegacyPreviewStatus.Ready, root,
        projects: [{}, { sessions: [{ cwd: workspace, cwdStatus: LegacyDirectoryStatus.Missing }] }],
      });
    }
    expect(fs.existsSync(workspace)).toBe(false);
    expect(directoryStatus('//fileserver/unknown')).toBe(LegacyDirectoryStatus.Unchecked);
    expect(directoryStatus(home)).toBe(LegacyDirectoryStatus.Available);
  });

  test('respects a completed move, shows conflicting history only once and stops during activation', () => {
    const db = createIndex();
    const current = createHistory();
    const old = createHistory(shared);
    task(db, 'duplicate');
    task(db, 'retired');
    history(current, 'duplicate');
    history(old, 'duplicate');
    history(old, 'retired');
    old.exec("INSERT INTO message VALUES('extra','duplicate','prior copy')");
    const ledger = managed + '.uwork-migration.json';
    fs.writeFileSync(ledger, '{"phase":"activating"}');
    expect(preview()).toEqual({ status: LegacyPreviewStatus.PendingMove });
    fs.writeFileSync(ledger, '{"phase":"complete"}');
    expect(preview()).toMatchObject({
      duplicateSources: 1, conflictingSources: 1, unmatched: 1,
      projects: [{}, { sessions: [{ title: 'duplicate', messages: 1 }] }],
    });
  });

  test('reports a bad optional database without hiding the verified local source', () => {
    task(createIndex(), 'one');
    history(createHistory(), 'one');
    database(shared, 'CREATE TABLE unrelated(id)');
    expect(preview()).toMatchObject({
      sharedUnavailable: true, unreadable: 0, projects: [{}, { sessions: [{ title: 'one' }] }],
    });
  });

  test('a corrupt snapshot cannot discard the rest of the project, and remote identities are not local', () => {
    const db = createIndex();
    task(db, 'broken');
    task(db, 'other');
    task(db, 'good');
    db.exec("UPDATE tasks SET workspace_identity='remote:wsl:ubuntu:/repo' WHERE task_id='other'");
    const hash = createHash('sha256').update(workspace).digest('hex').slice(0, 12);
    const dir = path.join(root, 'v2', 'sessions', hash);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'broken.json'), '{');
    history(createHistory(), 'good');
    expect(preview()).toMatchObject({
      unreadable: 1, remoteTasks: 1, indexed: 2, projects: [{}, { sessions: [{ title: 'good' }] }],
    });
  });

  test('counts only files on a matched message and never returns paths or payloads from parts', () => {
    const db = createIndex();
    task(db, 'file-task');
    const current = createHistory();
    history(current, 'file-task');
    const insert = current.prepare("INSERT INTO part VALUES('file-task',?,?)");
    const dir = path.join(root, 'cli', 'artifacts', 'file-task');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'attachment-tool-result-1.bin'), 'private bytes');
    for (const url of ['zcode-artifact://file-task/tool-result-1', path.join(workspace, 'missing-file'),
      'data:image/png;base64,private', 'https://invalid.example/secret']) {
      insert.run('file-task', JSON.stringify({ type: 'file', url }));
    }
    insert.run('other-message', JSON.stringify({ type: 'file', url: '/irrelevant' }));
    const result = preview();
    expect(result).toMatchObject({ projects: [{}, { sessions: [{ attachments: 4, missingAttachments: 1, uncheckedAttachments: 1 }] }] });
    expect(JSON.stringify(result)).not.toMatch(/missing-file|private|secret/);
  });

  test('a validated legacy snapshot can fill missing history, but its deletion marker wins', () => {
    const db = createIndex();
    task(db, 'snapshot');
    const hash = createHash('sha256').update(workspace).digest('hex').slice(0, 12);
    const dir = path.join(root, 'v2', 'sessions', hash);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({
      meta: { taskId: 'snapshot', workspacePath: workspace },
      messages: [{ role: 'user', timestamp: 1, content: 'hidden text' }],
    }));
    expect(preview()).toMatchObject({ snapshots: 1, unmatched: 0 });
    fs.writeFileSync(path.join(dir, 'snapshot.deleted.json'), '{}');
    expect(preview()).toMatchObject({ snapshots: 0, unmatched: 1 });
  });

  test('detects a changed source and distinguishes an unknown schema from a fresh install', () => {
    const db = database(index, 'CREATE TABLE unrelated(id);');
    expect(preview()).toEqual({ status: LegacyPreviewStatus.Unsupported });
    const reader = new PreviewReader(scratch);
    try {
      reader.database(index);
      db.exec('INSERT INTO unrelated VALUES(1)');
      expect(() => reader.checkStable()).toThrow(PreviewError);
    } finally {
      reader.close();
    }
  });
});
