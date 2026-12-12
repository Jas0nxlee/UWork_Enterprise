import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type { VerifiedIdentity } from './protocol';

type Identity = Pick<VerifiedIdentity, 'userId' | 'orgId'>;
interface LoginRecord { scope: string; browser: string; encrypted: string }

// The identifier is never accepted from a renderer, a display name or an unverified token.
export function profileScope({ orgId, userId }: Identity): string {
  if (!orgId || !userId) throw new Error('Missing UWork identity');
  return createHash('sha256').update(JSON.stringify([orgId, userId])).digest('hex');
}

function privateDirectory(root: string, name: string): string {
  const directory = path.join(root, name);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (fs.lstatSync(directory).isSymbolicLink()) throw new Error('Unexpected UWork profile link');
  return directory;
}

/**
 * One desktop process can bind exactly one verified identity. Legacy anonymous
 * files in the parent directory are intentionally never adopted or modified.
 * Chromium fixes its session directory before app.ready, so each new sign-in
 * receives a fresh partition, even when safeStorage is unavailable.
 */
export class UworkProfiles {
  readonly browserDirectory: string;
  private readonly root: string;
  readonly browser: string;
  private readonly pointer: string;
  private readonly saved?: LoginRecord;
  private scope?: string;

  constructor(base: string) {
    this.root = privateDirectory(base, 'uwork-profiles');
    this.pointer = path.join(this.root, 'active.json');
    try {
      const meta = fs.lstatSync(this.pointer);
      if (!meta.isFile() || meta.size > 131072) throw new Error('Invalid UWork profile record');
      const data: LoginRecord = JSON.parse(fs.readFileSync(this.pointer, 'utf8'));
      if (/^[a-f0-9]{64}$/.test(data.scope) && /^[a-f0-9-]{36}$/.test(data.browser)
          && typeof data.encrypted === 'string' && data.encrypted) this.saved = data;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('[UWork] Cannot restore the saved sign-in record');
      }
    }
    this.browser = this.saved?.browser ?? randomUUID();
    this.browserDirectory = privateDirectory(privateDirectory(this.root, 'web'), this.browser);
  }

  get grant(): string | undefined { return this.saved?.encrypted; }

  bind(identity: Identity, encrypted?: string): string {
    const scope = profileScope(identity);
    if (this.scope || (this.saved && this.saved.scope !== scope)) throw new Error('UWork profile mismatch');
    const directory = privateDirectory(this.root, scope);
    if (encrypted) {
      const tmp = this.pointer + '.' + randomUUID();
      try {
        fs.writeFileSync(tmp, JSON.stringify({ scope, browser: this.browser, encrypted }), { mode: 0o600, flag: 'wx' });
        fs.renameSync(tmp, this.pointer);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    } else {
      this.forget();
    }
    this.scope = scope;
    return directory;
  }

  forget(): void {
    fs.rmSync(this.pointer, { force: true });
  }
}
