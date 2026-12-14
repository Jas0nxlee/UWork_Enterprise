import { expect, test } from 'vitest';

import { UsageFailureCode } from '../../../shared/analytics/usage';
import { dshToolResultMetadata } from './dshRemoteResultMetadata';
import { publicDshEventData } from './dshSettingsToolPrivacy';

test('retains only known native edit codes for analytics and transcript replay', () => {
  const codes = [
    ['FS_EDIT_NOT_FOUND', UsageFailureCode.EditNoMatch],
    ['FS_AMBIGUOUS_EDIT', UsageFailureCode.EditAmbiguousMatch],
    ['FS_STALE_VERSION', UsageFailureCode.FileChanged],
    ['FS_NOT_OBSERVED', UsageFailureCode.FileNotRead],
    ['INVALID_ARGS', UsageFailureCode.ToolArguments],
  ];
  for (const [code, expected] of codes) {
    const result = dshToolResultMetadata({ message: { isError: true }, error: { code, message: 'private file' } });
    expect(result).toEqual({ isFinal: true, isError: true, toolFailureCode: expected });
  }
  expect(dshToolResultMetadata({ isError: true, error: { code: 'untrusted /path' } })).toEqual({ isFinal: true, isError: true });
  expect(dshToolResultMetadata({ message: { isError: false } })).toEqual({ isFinal: true, isError: false });
});

test.each([{ uworkBashExitCode: 0 }, { lobsterBashExitCode: 0 }])('replays foreground shell status %o', meta => {
  expect(dshToolResultMetadata({ meta }).toolResultDetails).toEqual({ exitCode: 0 });
  expect(dshToolResultMetadata({ meta: { uworkBashExitCode: '0' } }).toolResultDetails).toBeUndefined();
});

test.each(['uworkToolResult', 'lobsterToolResult'])('replays %s while withholding private settings', key => {
  const details = { secret: 'private-value' };
  const data = { callId: 'id', meta: { [key]: { isError: true, details } } };
  expect(dshToolResultMetadata(data)).toEqual({ isFinal: true, isError: true, toolResultDetails: details });
  const safe = publicDshEventData('tool/result', data, new Set(['id']));
  expect(safe.isError).toBe(true);
  expect(JSON.stringify(safe)).not.toContain('private-value');
});

test('keeps failure status when mixed receipts disagree', () => {
  const meta = { uworkToolResult: { isError: false }, lobsterToolResult: { isError: true } };
  expect(dshToolResultMetadata({ meta }).isError).toBe(true);
});
