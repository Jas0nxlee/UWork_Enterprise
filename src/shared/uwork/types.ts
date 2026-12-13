import type { GatewayKey, GatewaySubscription, GatewayUsage, UsageMetric, UsagePeriod } from '../../main/uwork/gatewayTypes';
import type { CompanySkill } from '../../main/uwork/market/types';
import type { ModelThinkingConfig } from '../providers';
import type { LegacyDirectoryStatus, LegacyPreviewStatus } from './constants';

export interface UworkModel {
  id: string; name: string; supportsImage?: boolean; supportsThinking?: boolean;
  contextWindow?: number; maxTokens?: number; thinkingConfig?: ModelThinkingConfig;
}
export interface UworkState {
  organizations: { orgId: string; label: string }[];
  account: { orgId: string; name: string; generation: string } | null;
  models: UworkModel[];
  syncing: boolean;
  keyRequired: boolean;
  signInPending: boolean;
  message: string;
}
export type UworkSkillReport = import('../../main/libs/skillSecurity/skillSecurityTypes').SkillSecurityReport;
export interface UworkOverview {
  endpoint: string;
  keys: readonly GatewayKey[];
  subscriptions: readonly GatewaySubscription[];
}
export interface UworkApi {
  previewLegacy(chooseDirectory?: boolean): Promise<LegacyPreview>;
  overview(): Promise<UworkOverview>;
  state(): Promise<UworkState>;
  onChange(listener: () => void): () => void;
  signIn(orgId: string): Promise<void>;
  signOut(): Promise<void>;
  models(createKey: boolean, generation: string): Promise<void>;
  usage(period: UsagePeriod, metric: UsageMetric): Promise<GatewayUsage>;
  catalog(): Promise<CompanySkill[]>;
  install(slug: string, version: string): Promise<{ success: boolean; error?: string; pendingInstallId?: string; auditReport?: UworkSkillReport }>;
}

export interface LegacyPreviewSession {
  title: string;
  cwd: string;
  cwdStatus: LegacyDirectoryStatus;
  archived: boolean;
  pinned: boolean;
  messages: number;
  attachments: number;
  missingAttachments: number;
  uncheckedAttachments: number;
}

export interface LegacyPreviewProject {
  name: string;
  pinned: boolean;
  roots: { path: string; primary: boolean; status: LegacyDirectoryStatus }[];
  sessions: LegacyPreviewSession[];
}

export interface LegacyPreviewReport {
  status: typeof LegacyPreviewStatus.Ready;
  root: string;
  projects: LegacyPreviewProject[];
  unassigned: LegacyPreviewSession[];
  removedProject: LegacyPreviewSession[];
  indexed: number;
  unverified: number;
  unmatched: number;
  unreadable: number;
  deleted: number;
  duplicateSources: number;
  conflictingSources: number;
  sharedUnavailable: boolean;
  remoteProjects: number;
  remoteTasks: number;
  snapshots: number;
}

export type LegacyPreview = LegacyPreviewReport
  | { status: Exclude<LegacyPreviewStatus, typeof LegacyPreviewStatus.Ready> };
