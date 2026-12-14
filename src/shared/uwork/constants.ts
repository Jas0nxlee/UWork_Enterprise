export const UWORK_PROVIDER_ID = 'uwork-ucas';
export const UworkMobileChannel = {
  State: 'uwork-mobile:state',
  SetEnabled: 'uwork-mobile:set-enabled',
  Changed: 'uwork-mobile:changed',
} as const;
export const UworkChannel = {
  enterpriseConfig: 'enterprise:getConfig',
  state: 'uwork:state', changed: 'uwork:changed', signIn: 'uwork:sign-in', signOut: 'uwork:sign-out',
  models: 'uwork:models', usage: 'uwork:usage', overview: 'uwork:overview', catalog: 'uwork:catalog', install: 'uwork:install',
  previewLegacy: 'uwork:preview-legacy',
} as const;

export const LegacyPreviewStatus = {
  Ready: 'ready',
  Missing: 'missing',
  Changed: 'changed',
  Unavailable: 'unavailable',
  Unsupported: 'unsupported',
  PendingMove: 'pending-move',
  Cancelled: 'cancelled',
} as const;
export type LegacyPreviewStatus = typeof LegacyPreviewStatus[keyof typeof LegacyPreviewStatus];

export const LegacyDirectoryStatus = {
  Available: 'available',
  Missing: 'missing',
  Unchecked: 'unchecked',
} as const;
export type LegacyDirectoryStatus = typeof LegacyDirectoryStatus[keyof typeof LegacyDirectoryStatus];
