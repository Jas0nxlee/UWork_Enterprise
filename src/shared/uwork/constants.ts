export const UWORK_PROVIDER_ID = 'uwork-ucas';
export const UworkChannel = {
  enterpriseConfig: 'enterprise:getConfig',
  state: 'uwork:state', changed: 'uwork:changed', signIn: 'uwork:sign-in', signOut: 'uwork:sign-out',
  models: 'uwork:models', usage: 'uwork:usage', overview: 'uwork:overview', catalog: 'uwork:catalog', install: 'uwork:install',
} as const;
