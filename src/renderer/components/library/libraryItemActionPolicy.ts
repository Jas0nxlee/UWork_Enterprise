export const LibraryItemAction = {
  ShareLocal: 'share_local',
  ToggleFavorite: 'toggle_favorite',
  OpenWithApp: 'open_with_app',
  RevealLocal: 'reveal_local',
  RelatedSessions: 'related_sessions',
} as const;

export type LibraryItemAction =
  (typeof LibraryItemAction)[keyof typeof LibraryItemAction];

const LOCAL_ACTIONS = [
  LibraryItemAction.ShareLocal,
  LibraryItemAction.ToggleFavorite,
  LibraryItemAction.OpenWithApp,
  LibraryItemAction.RevealLocal,
] as const;

export const getLibraryCardActionIds = (): readonly LibraryItemAction[] => LOCAL_ACTIONS;

export const getLibraryPreviewActionIds = (): readonly LibraryItemAction[] => [
  LibraryItemAction.OpenWithApp,
  LibraryItemAction.RevealLocal,
];
