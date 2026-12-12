import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { profileScope, UworkProfiles } from './profiles';

const a = { orgId: 'first', userId: 'employee' };
const b = { ...a, userId: 'other' };
const c = { ...a, orgId: 'second' };

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'uwork-profile-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('UWork employee storage', () => {
  test('a process binds once, the same employee can return, unowned data stays isolated', () => {
    const data = 'lobsterai.db';
    fs.writeFileSync(path.join(root, data), 'legacy-unowned');
    let first = '';
    const browsers = new Set<string>();
    for (const identity of [a, b, c, a, b, c, a]) {
      const profiles = new UworkProfiles(root);
      expect(profiles.grant).toBeUndefined();
      expect(browsers.has(profiles.browserDirectory)).toBe(false);
      browsers.add(profiles.browserDirectory);
      const directory = profiles.bind(identity, 'encrypted');
      const db = path.join(directory, data);
      expect(() => profiles.bind(b)).toThrow();
      if (!first) {
        expect(fs.existsSync(db)).toBe(false);
        first = directory;
        fs.writeFileSync(db, 'first');
      }
      if (identity === a) {
        expect(directory).toBe(first);
        expect(fs.readFileSync(db, 'utf8')).toBe('first');
      } else {
        expect(directory).not.toBe(first);
        expect(fs.existsSync(db)).toBe(false);
      }
      profiles.forget();
    }
    expect(fs.readFileSync(path.join(root, data), 'utf8')).toBe('legacy-unowned');
  });

  test('restore cannot switch identity and no grant is persisted without encryption', () => {
    const original = new UworkProfiles(root);
    const directory = original.bind(a, 'encrypted');
    const next = new UworkProfiles(root);
    expect(next.grant).toBe('encrypted');
    expect(next.browserDirectory).toBe(original.browserDirectory);
    expect(() => next.bind(c)).toThrow();
    expect(next.bind(a)).toBe(directory);
    expect(new UworkProfiles(root).grant).toBeUndefined();
  });

  test('uses a path-safe, unambiguous identity and rejects links', () => {
    expect(profileScope({ orgId: 'a/b', userId: 'c' })).not.toBe(profileScope({ orgId: 'a', userId: 'b/c' }));
    expect(profileScope({ orgId: '..', userId: '../x' })).toMatch(/^[a-f0-9]{64}$/);
    expect(() => profileScope({ ...a, userId: '' })).toThrow();
    const profiles = new UworkProfiles(root);
    fs.symlinkSync(root, path.join(root, 'uwork-profiles', profileScope(a)), 'junction');
    expect(() => profiles.bind(a)).toThrow();
  });
});
