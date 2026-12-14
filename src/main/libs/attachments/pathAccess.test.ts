import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, test } from 'vitest';

import {
  AttachmentIntakeErrorCode,
  AttachmentIntakeSource,
  DSH_MAX_AUTO_STAGE_FILE_BYTES,
} from '../../../shared/attachments/constants';
import {
  classifyFsErrorCode,
  isPathWithinDirectory,
  isProtectedAppContainerPath,
  probeNativePath,
  resolveInlineAttachmentDir,
  shouldStageReadableFileAttachment,
} from './pathAccess';

describe('pathAccess', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })),
    );
  });

  test('keeps manual attachments in the workspace and writes new fallback files under UWork', async () => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'uwork-attachments-'));
    tempDirs.push(temp);
    const workspace = path.join(temp, '我的项目');
    await fs.mkdir(workspace);
    expect(resolveInlineAttachmentDir(temp, workspace)).toBe(path.join(workspace, '.cowork-temp', 'attachments', 'manual'));

    const legacy = path.join(temp, 'lobsterai', 'attachments', 'clipboard.png');
    await fs.mkdir(path.dirname(legacy), { recursive: true });
    await fs.writeFile(legacy, 'legacy');
    for (const cwd of [undefined, ' ', path.join(temp, 'missing'), legacy]) {
      expect(resolveInlineAttachmentDir(temp, cwd)).toBe(path.join(temp, 'uwork', 'attachments'));
    }
    expect(await probeNativePath(legacy)).toMatchObject({ readable: true, resolvedPath: legacy });
    expect(await fs.readFile(legacy, 'utf8')).toBe('legacy');
  });

  test('detects macOS App Sandbox Containers and Group Containers except own bundle IDs', () => {
    expect(isProtectedAppContainerPath(
      '/Users/alice/Library/Containers/com.tencent.xinWeChat/Data/Documents/foo.png',
      { platform: 'darwin' },
    )).toBe(true);
    expect(isProtectedAppContainerPath(
      '/Users/alice/Library/Group Containers/5A4RE8SF68.com.tencent.xinWeChat/temp/img.jpg',
      { platform: 'darwin' },
    )).toBe(true);
    expect(isProtectedAppContainerPath(
      '/Users/alice/Library/Containers/com.netease.lobsterai/Data/cache/a.png',
      { platform: 'darwin' },
    )).toBe(false);
    expect(isProtectedAppContainerPath(
      '/Users/alice/Library/Containers/com.custom.app/Data/a.png',
      { platform: 'darwin', ownBundleIds: ['com.custom.app'] },
    )).toBe(false);
    expect(isProtectedAppContainerPath(
      '/Users/alice/Desktop/screenshot.png',
      { platform: 'darwin' },
    )).toBe(false);
    expect(isProtectedAppContainerPath(
      '/Users/alice/Library/Containers/com.tencent.xinWeChat/Data/foo.png',
      { platform: 'linux' },
    )).toBe(false);
    expect(isProtectedAppContainerPath(
      '/Users/alice/Library/Containers/com.tencent.xinWeChat/Data/foo.png',
      { platform: 'win32' },
    )).toBe(false);
  });

  test('classifies filesystem error codes accurately', () => {
    expect(classifyFsErrorCode(Object.assign(new Error('denied'), { code: 'EPERM' })))
      .toBe(AttachmentIntakeErrorCode.PermissionDenied);
    expect(classifyFsErrorCode(Object.assign(new Error('denied'), { code: 'EACCES' })))
      .toBe(AttachmentIntakeErrorCode.PermissionDenied);
    expect(classifyFsErrorCode(Object.assign(new Error('missing'), { code: 'ENOENT' })))
      .toBe(AttachmentIntakeErrorCode.NotFound);
    expect(classifyFsErrorCode(Object.assign(new Error('not dir'), { code: 'ENOTDIR' })))
      .toBe(AttachmentIntakeErrorCode.NotFound);
    expect(classifyFsErrorCode(Object.assign(new Error('io'), { code: 'EIO' })))
      .toBe(AttachmentIntakeErrorCode.ReadFailed);
    expect(classifyFsErrorCode(null)).toBe(AttachmentIntakeErrorCode.ReadFailed);
  });

  test('probes readable files, directories, and missing paths', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lobsterai-path-access-'));
    tempDirs.push(dir);
    const filePath = path.join(dir, 'sample.txt');
    await fs.writeFile(filePath, 'hello world');

    const fileProbe = await probeNativePath(filePath);
    expect(fileProbe).toMatchObject({
      readable: true,
      isFile: true,
      isDirectory: false,
      resolvedPath: path.resolve(filePath),
      size: 11,
    });

    const dirProbe = await probeNativePath(dir);
    expect(dirProbe).toMatchObject({
      readable: true,
      isFile: false,
      isDirectory: true,
      resolvedPath: path.resolve(dir),
    });

    const missingProbe = await probeNativePath(path.join(dir, 'does-not-exist.png'));
    expect(missingProbe).toMatchObject({
      readable: false,
      isFile: false,
      isDirectory: false,
      errorCode: AttachmentIntakeErrorCode.NotFound,
    });
  });

  test('decides verbatim staging vs path reference using container and workspace boundaries', () => {
    expect(isPathWithinDirectory('/workspace/sub/a.xlsx', '/workspace', 'darwin')).toBe(true);
    expect(isPathWithinDirectory('/workspace-other/a.xlsx', '/workspace', 'darwin')).toBe(false);

    // Protected app container always stages verbatim even without workspaceDir
    expect(shouldStageReadableFileAttachment({
      resolvedPath: '/Users/alice/Library/Containers/com.tencent.xinWeChat/Data/report.xlsx',
      source: AttachmentIntakeSource.Paste,
      platform: 'darwin',
    })).toBe(true);

    // Out-of-workspace file <= 50 MiB stages verbatim for Seatbelt compatibility
    expect(shouldStageReadableFileAttachment({
      resolvedPath: '/Users/alice/Downloads/report.xlsx',
      source: AttachmentIntakeSource.Drop,
      workspaceDir: '/Users/alice/Projects/app',
      byteSize: 1024,
      platform: 'darwin',
    })).toBe(true);

    // In-workspace file stays lightweight PathReference
    expect(shouldStageReadableFileAttachment({
      resolvedPath: '/Users/alice/Projects/app/data/report.xlsx',
      source: AttachmentIntakeSource.Drop,
      workspaceDir: '/Users/alice/Projects/app',
      byteSize: 1024,
      platform: 'darwin',
    })).toBe(false);

    // External file above auto-stage cap stays PathReference
    expect(shouldStageReadableFileAttachment({
      resolvedPath: '/Users/alice/Downloads/huge.zip',
      source: AttachmentIntakeSource.Drop,
      workspaceDir: '/Users/alice/Projects/app',
      byteSize: DSH_MAX_AUTO_STAGE_FILE_BYTES + 1,
      platform: 'darwin',
    })).toBe(false);
  });
});
