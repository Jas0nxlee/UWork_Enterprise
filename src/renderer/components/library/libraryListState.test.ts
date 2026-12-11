import { describe, expect, test } from 'vitest';

import {
  LibraryItemKind,
  LibraryLocalProtocol,
  LibraryLocalSort
} from '../../../shared/library/constants';
import type { LocalArtifactItem } from '../../../shared/library/types';
import {
  applyLibraryFavoriteState, hideLibraryLocalItems, restoreLibraryFavoriteState
} from './libraryListState';

const makeLocalItem = (itemId: string, isFavorite: boolean): LocalArtifactItem => ({
  itemKind: LibraryItemKind.LocalArtifact,
  itemId,
  title: `${itemId}.pdf`,
  category: 'document',
  sortTime: 1,
  createdAt: 1,
  isFavorite,
  latestSession: {
    sessionId: 'session-1',
    title: 'Task',
    agentId: 'main',
    createdAt: 1,
    updatedAt: 1,
    lastRelatedAt: 1,
  },
  filePath: `/tmp/${itemId}.pdf`,
  artifactType: 'document',
  extension: '.pdf',
  availability: 'available',
  origin: 'conversation',
  relatedSessionCount: 1,
});

describe('library list state', () => {
  test('updates favorite state in place and removes an unfavorited filtered item', () => {
    const first = makeLocalItem('first', false);
    const second = makeLocalItem('second', true);

    expect(applyLibraryFavoriteState([first, second], first, true, false)).toEqual([
      { ...first, isFavorite: true },
      second,
    ]);
    expect(applyLibraryFavoriteState([first, second], second, false, true)).toEqual([first]);
  });

  test('restores a filtered item when persisting its favorite state fails', () => {
    const item = makeLocalItem('item-1', true);
    expect(restoreLibraryFavoriteState([], item)).toEqual([item]);
  });

  test('hides local items without clearing the source count', () => {
    expect(hideLibraryLocalItems({
      protocolVersion: LibraryLocalProtocol.Version,
      sort: LibraryLocalSort.RecentTask,
      list: [],
      nextCursor: 'local-next',
      hasMore: true,
      counts: { total: 12, available: 10, missing: 2 },
    })).toEqual({
      protocolVersion: LibraryLocalProtocol.Version,
      sort: LibraryLocalSort.RecentTask,
      list: [],
      hasMore: false,
      counts: { total: 12, available: 10, missing: 2 },
    });
  });
});
