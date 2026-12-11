import { describe, expect, test } from 'vitest';

import {
  getLibraryCardActionIds,
  getLibraryPreviewActionIds,
  LibraryItemAction,
} from './libraryItemActionPolicy';

describe('library item action policy', () => {
  test('uses the overflow menu for local file management instead of preview', () => {
    const actions = getLibraryCardActionIds();
    expect(actions).toEqual([
      LibraryItemAction.ShareLocal,
      LibraryItemAction.ToggleFavorite,
      LibraryItemAction.OpenWithApp,
      LibraryItemAction.RevealLocal,
    ]);
  });

  test('keeps favorite in the preview header and moves local utilities into overflow', () => {
    expect(getLibraryPreviewActionIds()).toEqual([
      LibraryItemAction.OpenWithApp,
      LibraryItemAction.RevealLocal,
    ]);
  });

});
