import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { networkPath } from './paths';

const ArtifactPrefix = 'zcode-artifact://';

interface FileReference {
  uri: string | null;
  original: string | null;
  embedded: number;
}

// Read reference metadata only. In particular, never return inline media, full
// part JSON, prompt text, local filenames or tool payloads from the worker.
export function attachmentQuery(db: DatabaseSync) {
  return db.prepare(
    "SELECT substr(coalesce(json_extract(p.data, '$.metadata.artifactUri'), json_extract(p.data, '$.url')), 1, 4096) AS uri, " +
    "substr(json_extract(p.data, '$.source.path'), 1, 4096) AS original, " +
    "json_extract(p.data, '$.url') LIKE 'data:%' AS embedded " +
    'FROM part p JOIN message m ON m.id=p.message_id AND m.session_id=p.session_id ' +
    "WHERE p.session_id=? AND CASE WHEN json_valid(p.data) THEN json_extract(p.data, '$.type')='file' END"
  );
}

function localReference(ref: FileReference, sessionId: string, cli: string) {
  const uri = ref.uri ?? '';
  if (uri.startsWith(ArtifactPrefix)) {
    const prefix = ArtifactPrefix + encodeURIComponent(sessionId) + '/';
    const id = uri.slice(prefix.length);
    if (!uri.startsWith(prefix) || !/^[a-z0-9_-]+$/iu.test(id)) return;
    const segment = sessionId.replace(/[^a-zA-Z0-9._-]/gu, '_').slice(0, 120);
    if (!segment || segment === '.' || segment === '..') return;
    const dir = path.join(cli, 'artifacts', segment);
    const file = fs.readdirSync(dir).find(name => name.includes(id));
    return file ? path.join(dir, file) : null;
  }
  if (uri.startsWith('file:')) return fileURLToPath(uri);
  if (path.isAbsolute(uri)) return uri;
  if (ref.original && path.isAbsolute(ref.original)) return ref.original;
}

export function checkAttachments(query: ReturnType<typeof attachmentQuery>, sessionId: string, cli: string) {
  let attachments = 0;
  let missingAttachments = 0;
  let uncheckedAttachments = 0;
  for (const row of query.iterate(sessionId)) {
    const ref = row as unknown as FileReference;
    attachments++;
    if (ref.embedded) continue;
    try {
      const file = localReference(ref, sessionId, cli);
      if (file === undefined || (file && networkPath(file))) uncheckedAttachments++;
      else if (!file || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) missingAttachments++;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') missingAttachments++;
      else uncheckedAttachments++;
    }
  }
  return { attachments, missingAttachments, uncheckedAttachments };
}
