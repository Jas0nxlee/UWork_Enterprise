import type { GatewayKey, GatewaySubscription, GatewayUsage, UsageMetric, UsagePeriod } from '../../main/uwork/gatewayTypes';
import type { CompanySkill } from '../../main/uwork/market/types';
import type { ModelThinkingConfig } from '../providers';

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
