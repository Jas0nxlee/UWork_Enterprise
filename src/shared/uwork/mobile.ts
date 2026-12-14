export const MobileStatus = {
  Off: 'off',
  Connecting: 'connecting',
  Waiting: 'waiting',
  Verifying: 'verifying',
  Connected: 'connected',
  Reconnecting: 'reconnecting',
  Failed: 'failed',
} as const;
export type MobileStatus = typeof MobileStatus[keyof typeof MobileStatus];

export const MobileFailure = {
  Identity: 'identity',
  Directory: 'directory',
  Relay: 'relay',
  Session: 'session',
} as const;
export type MobileFailure = typeof MobileFailure[keyof typeof MobileFailure];

export interface MobileState {
  status: MobileStatus;
  deviceName: string;
  generation: string | null;
  enabled: boolean;
  detail?: string;
}

export interface MobileApi {
  state(): Promise<MobileState>;
  setEnabled(enabled: boolean, generation: string): Promise<MobileState>;
  onChange(listener: () => void): () => void;
}
