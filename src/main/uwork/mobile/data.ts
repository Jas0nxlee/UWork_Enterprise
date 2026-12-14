import { createHash } from 'node:crypto';
import { basename, isAbsolute } from 'node:path';

import { AgentId } from '../../../shared/agent/constants';
import { CoworkSessionSource, CoworkSessionStatusValue } from '../../../shared/cowork/constants';
import { DshPermissionPreset } from '../../../shared/dshEngine/hostConstants';
import type { ModelThinkingLevel } from '../../../shared/providers/modelThinking';
import { UWORK_PROVIDER_ID } from '../../../shared/uwork/constants';
import type { UworkModel } from '../../../shared/uwork/types';
import type { CoworkSessionSummary, CoworkStore } from '../../coworkStore';

export interface MobileData {
  workspaces(): { workspacePath: string; label: string; projectId: string }[];
  sessions(): CoworkSessionSummary[];
  models(): UworkModel[];
  defaultModel(): string;
}

interface Permit {
  draftId?: string;
  assertCurrent(): void;
}

interface Turn {
  submissionId: string;
  prompt: string;
}

export interface MobileDesktop {
  store(): Pick<CoworkStore, 'getSession' | 'listSessions' | 'remoteCreationOwner'>;
  canView(id: string): boolean;
  defaultCwd(): string;
  defaultModel(): string;
  permission(id?: string): DshPermissionPreset;
  start(input: Turn & { cwd: string; agentId: string; modelOverride: string; thinkingLevel?: ModelThinkingLevel }, permit: Permit): Promise<{ success: boolean }>;
  resume(input: Turn & { sessionId: string }, permit: Permit): Promise<{ success: boolean }>;
  stop(id: string, check: () => void): Promise<boolean> | void;
}

const prefix = UWORK_PROVIDER_ID + '/';
const eligible = (s: CoworkSessionSummary) => s.agentId === AgentId.Main && !!s.cwd && isAbsolute(s.cwd)
  && !s.imPlatform && !s.parentSessionId && !s.scheduledTaskId && (!s.source || s.source === CoworkSessionSource.Desktop);

export function createMobileData(desktop: MobileDesktop, models: () => UworkModel[], changed: (id: string) => void) {
  const sessions = () => {
    const store = desktop.store();
    return store.listSessions(100, 0, AgentId.Main, store.remoteCreationOwner()).filter(eligible);
  };
  const workspaces = () => [...new Set([desktop.defaultCwd(), ...sessions().map(s => s.cwd!)])]
    .filter(cwd => cwd && isAbsolute(cwd))
    .map(workspacePath => ({ workspacePath, label: basename(workspacePath) || workspacePath,
      projectId: createHash('sha256').update(workspacePath).digest('hex') }));
  const defaultModel = () => {
    const ref = desktop.defaultModel();
    const available = models();
    return available.find(m => prefix + m.id === ref)?.id ?? available[0]?.id ?? '';
  };
  function session(path: string, id: string, limit = 60) {
    const stored = desktop.canView(id) && desktop.store().getSession(id, limit);
    if (!stored || stored.cwd !== path || !eligible(stored)) throw new Error('Task unavailable');
    return stored;
  }

  async function submit(path: string, id: string, draft: boolean, turn: Turn, model: string,
    check: () => void, thinkingLevel?: ModelThinkingLevel) {
    const assertCurrent = () => {
      check();
      const available = models().find(m => m.id === model);
      if (!available || !workspaces().some(w => w.workspacePath === path)
        || desktop.permission(id) === DshPermissionPreset.FullAccess
        || (thinkingLevel && !available.thinkingConfig?.options.some(o => o.level === thinkingLevel))) {
        throw new Error('Turn unavailable');
      }
      if (!draft || desktop.canView(id)) {
        const stored = session(path, id, 0);
        if (stored.modelPresetId || (stored.modelOverride || desktop.defaultModel()) !== prefix + model
          || (thinkingLevel && (stored.thinkingLevel || available.thinkingConfig?.defaultLevel) !== thinkingLevel)) {
          throw new Error('Session model changed');
        }
      }
    };
    assertCurrent();
    if (!draft && session(path, id, 0).status === CoworkSessionStatusValue.Running) throw new Error('Task busy');
    const result = draft
      ? await desktop.start({ ...turn, cwd: path, agentId: AgentId.Main, modelOverride: prefix + model, thinkingLevel }, { draftId: id, assertCurrent })
      : await desktop.resume({ ...turn, sessionId: id }, { assertCurrent });
    check();
    if (!result.success) throw new Error('Turn unavailable');
    changed(id);
  }
  async function stop(path: string, id: string, expected: string, check: () => void) {
    const assertCurrent = () => {
      check();
      const stored = session(path, id);
      if (stored.status !== CoworkSessionStatusValue.Running ||
        stored.messages.filter(m => m.type === 'user').at(-1)?.id !== expected) throw new Error('Turn changed');
    };
    assertCurrent();
    if (await desktop.stop(id, assertCurrent) === false) throw new Error('Stop unavailable');
  }
  return { workspaces, sessions, models, defaultModel, session, submit, stop };
}

export type MobileRuntime = ReturnType<typeof createMobileData>;
