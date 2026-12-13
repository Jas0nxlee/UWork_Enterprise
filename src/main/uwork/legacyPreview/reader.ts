import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

import { LegacyPreviewStatus } from '../../../shared/uwork/constants';

export class PreviewError extends Error {
  constructor(readonly status: Exclude<LegacyPreviewStatus, typeof LegacyPreviewStatus.Ready>) {
    super(status);
  }
}

function fileStamp(file: string) {
  const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw new PreviewError(LegacyPreviewStatus.Unavailable);
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}

/**
 * A normal SQLite read-only handle can create or change -shm. Use immutable
 * access only when there is no WAL to replay. SQLite reconstructs a live WAL's
 * index exclusively in a private scratch directory, never beside the source.
 * Reject scans spanning a source change, including sidecar creation/removal.
 */
export class PreviewReader {
  private readonly stamps = new Map<string, string | null>();
  private readonly databases = new Map<string, DatabaseSync | null>();

  constructor(private readonly scratch: string) {}

  hasFile(file: string): boolean {
    if (!this.stamps.has(file)) this.stamps.set(file, fileStamp(file));
    return this.stamps.get(file) !== null;
  }

  json(file: string, limit = 4 * 1024 * 1024): Record<string, unknown> | undefined {
    if (!this.hasFile(file)) return;
    if (fs.statSync(file).size > limit) throw new PreviewError(LegacyPreviewStatus.Unsupported);
    const value: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new PreviewError(LegacyPreviewStatus.Unsupported);
    }
    return value as Record<string, unknown>;
  }

  database(file: string): DatabaseSync | null {
    if (this.databases.has(file)) return this.databases.get(file) ?? null;
    const exists = this.hasFile(file);
    const wal = file + '-wal';
    const journal = file + '-journal';
    const hasWal = this.hasFile(wal) && fs.statSync(wal).size > 0;
    if ((this.hasFile(journal) && fs.statSync(journal).size > 0) || (!exists && hasWal)) {
      throw new PreviewError(LegacyPreviewStatus.Changed);
    }
    if (!exists) {
      this.databases.set(file, null);
      return null;
    }

    let source = pathToFileURL(file).href + '?mode=ro&immutable=1';
    if (hasWal) {
      source = path.join(this.scratch, this.databases.size + '.sqlite');
      const flags = fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE;
      fs.copyFileSync(file, source, flags);
      fs.copyFileSync(wal, source + '-wal', flags);
      this.checkStable();
    }

    const db = new DatabaseSync(source, { readOnly: true, allowExtension: false, timeout: 0 });
    this.databases.set(file, db);
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY;');
    return db;
  }

  checkStable() {
    for (const [file, initial] of this.stamps) {
      if (fileStamp(file) !== initial) throw new PreviewError(LegacyPreviewStatus.Changed);
    }
  }

  close() {
    for (const db of this.databases.values()) db?.close();
  }
}
