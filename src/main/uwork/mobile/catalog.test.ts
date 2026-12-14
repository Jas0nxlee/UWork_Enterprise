import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { CoworkSessionStatusValue as Status } from '../../../shared/cowork/constants';
import { UWORK_PROVIDER_ID } from '../../../shared/uwork/constants';
import {
  CatalogAgent as Agent, CatalogChannel as Channel, CatalogMethod as Method, CatalogMutation as Mutation,
  CatalogTopic as Topic, createCatalog, isCatalogAgentMethod,
} from './catalog';
import type { MobileData } from './data';
import { DeliveryKind } from './frame';

const path = '/workspace';
const other = '/other';
const flash = 'ucas-deepseek-flash';
const providerId = UWORK_PROVIDER_ID;
const taskId = 'first';
const address = { taskId, workspacePath: path };
const target = { workspacePath: path };
const projects = [{ ...target, projectId: 'one', label: 'Work' }, { workspacePath: other, projectId: 'two', label: 'Home' }];

function fixture() {
  const base = {
    id: taskId, title: 'Review password=test-secret', cwd: path, agentId: 'private-agent',
    pinned: false, createdAt: 1, updatedAt: 2, scheduledTaskId: null,
  };
  const sessions: ReturnType<MobileData['sessions']> = [
    { ...base, status: Status.Running },
    { ...base, id: 'second', title: 'Closed', pinned: true, status: Status.Completed, cwd: other },
    { ...base, id: 'excluded', status: Status.Idle, cwd: '/unavailable' },
  ];
  const models = [{ id: 'pro', name: 'Pro', supportsImage: true }, { id: flash, name: 'Flash', supportsImage: false }];
  const data: MobileData = {
    workspaces: vi.fn(() => projects), sessions: vi.fn(() => sessions), models: () => models, defaultModel: () => flash,
  };
  const catalog = createCatalog(data);
  const call = (channel: string, method: string, input?: unknown) => catalog.call(path, channel, method, [input]);
  return { ...catalog, data, sessions, models, call, raw: catalog.call };
}

describe('UWork mobile catalog', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  test('lists only authorized local tasks, filters by workspace and redacts titles across both projections', () => {
    const { call } = fixture();
    const tree = call(Channel.WindowProject, Method.Tree);
    expect(tree).toMatchObject({
      projects: [{ id: 'one', roots: [{ rootPath: path }] }, { id: 'two', roots: [{ rootPath: other }] }],
      tasks: [{ ...address, projectId: 'one', title: 'Review password=[redacted]' }, { taskId: 'second', projectId: 'two' }],
      deletedTasks: [],
    });
    expect(JSON.stringify(tree)).not.toMatch(/test-secret|private-agent|excluded/);
    expect(call(Channel.Project, Method.Prepare, { projectId: 'two' })).toMatchObject({ workspacePath: other });
    expect(call(Channel.Project, Method.Directories, address)).toMatchObject({ workspacePath: path, projectId: 'one' });
    expect(call(Channel.Task, Method.Initialize, target)).toEqual({ available: true });
    expect(call(Channel.Task, Method.Tasks, target)).toMatchObject([address]);
    expect(call(Channel.Task, Method.ActiveIds)).toEqual([taskId]);
    expect(call(Channel.Task, Method.Meta, { ...address, taskId: 'second' })).toBeNull();
    expect(call(Channel.Controller, Method.List, {
      kind: 'pinned', workspaceScopes: projects, sortBy: 'updated', search: 'closed',
    })).toMatchObject({ items: [{ workspacePath: other, taskId: 'second' }], total: 1, hasMore: false });
    expect(call(Channel.Controller, Method.List, {
      kind: 'active', workspaceScopes: projects, sortBy: 'updated', limit: 1,
    })).toMatchObject({ total: 2, hasMore: true });
  });

  test('rejects writes, remote sources and unbound paths while allowing a read-only open', () => {
    const { call, raw } = fixture();
    expect(call(Channel.Controller, Method.Mutate, { address, mutation: { kind: Mutation.Open } })).toMatchObject(address);
    expect(call(Channel.Controller, Method.Mutate, {
      address, mutation: { kind: Mutation.Read, expectedUnreadAt: 1 },
    })).toMatchObject(address);
    expect(() => call(Channel.Controller, Method.Mutate, { address, mutation: { kind: 'delete' } })).toThrow();
    expect(() => call(Channel.Controller, Method.Meta, { address: { ...address, sourceServerId: 'remote' } })).toThrow();
    expect(() => call(Channel.Task, Method.Unread, { ...address, unread: true })).toThrow();
    expect(() => call(Channel.Task, Method.Meta, { ...address, workspacePath: other })).toThrow();
    expect(() => call(Channel.Project, Method.Tree, { hostId: 'remote' })).toThrow();
    expect(() => call(Channel.Project, 'saveProject')).toThrow();
    expect(() => call(Channel.Setting, 'set')).toThrow();
    expect(() => call('filesystem', 'read')).toThrow();
    expect(() => raw('/unavailable', Channel.Task, Method.Tasks, [])).toThrow();
    expect(call(Channel.Identity, Method.View)).toMatchObject({ profile: null, organizations: [], configured: false });
  });

  test('sends controller ACK before the snapshot, skips unchanged data and cancels on unsubscribe', () => {
    const { call, listen, sessions, raw } = fixture();
    const emit = vi.fn();
    const stop = listen(path, Channel.Controller, Method.Frame, undefined, emit);
    const topic = Topic.Tasks;
    const { ack } = call(Channel.Controller, Method.Subscribe, { topic }) as {
      ack: { subscriptionId: string; logEpoch: string };
    };
    const { subscriptionId, logEpoch } = ack;
    expect(ack).toEqual({ subscriptionId, mode: 'snapshot', logEpoch });
    expect(emit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(emit).toHaveBeenCalledWith({
      topic, subscriptionId, logEpoch, fromSeq: 0, toSeq: 1, sentAt: expect.any(Number),
      payload: { kind: 'snapshot', snapshot: {
        protocolVersion: 1, logEpoch, tasks: [
          expect.objectContaining({
            address, membership: { pinned: false, archived: false, active: true },
            liveStatus: Status.Running, sourceAvailability: 'online',
          }),
          expect.objectContaining({ address: { taskId: 'second', workspacePath: other } }),
        ],
      } },
    });
    vi.advanceTimersByTime(4000);
    expect(emit).toHaveBeenCalledTimes(1);
    sessions[0].status = Status.Completed;
    vi.advanceTimersByTime(2000);
    expect(emit.mock.calls[1][0]).toMatchObject({ subscriptionId, toSeq: 2, fromSeq: 0 });
    expect(() => raw(other, Channel.Controller, Method.Resync, [{ subscriptionId }])).toThrow();
    expect(call(Channel.Controller, Method.Resync, { subscriptionId })).toEqual({ ack });
    vi.advanceTimersByTime(0);
    expect(emit.mock.calls[2][0]).toMatchObject({ subscriptionId, toSeq: 3 });
    call(Channel.Controller, Method.Unsubscribe, { subscriptionId });
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });

  test('delivers scoped sessions-index and config on agent wire frames and drops pending frames on close', () => {
    const { call, listen, dispose } = fixture();
    const emit = vi.fn();
    expect(isCatalogAgentMethod(Agent.Sessions)).toBe(true);
    expect(isCatalogAgentMethod(Agent.ConfigFrame)).toBe(true);
    expect(isCatalogAgentMethod('sendCommandV4')).toBe(false);
    listen(path, Channel.Agent, Agent.SessionsFrame, target, emit);
    listen(path, Channel.Agent, Agent.ConfigFrame, target, emit);
    const { ack } = call(Channel.Agent, Agent.Sessions, target) as { ack: { subscriptionId: string } };
    call(Channel.Agent, Agent.Config, target);
    vi.advanceTimersByTime(0);
    expect(emit.mock.calls[0][0]).toMatchObject({
      wireVersion: 3, kind: 'complete', subscriptionId: ack.subscriptionId, deliveryKind: DeliveryKind.Initial,
      frame: { payload: { snapshot: { workspaceId: path, sessions: [{ sessionId: taskId }] } } },
    });
    expect(emit.mock.calls[1][0].frame.payload.snapshot.config).toEqual({ configOptions: [], slashCommands: [] });
    expect(() => call(Channel.Agent, Agent.ResyncConfig, { ...target, subscriptionId: ack.subscriptionId })).toThrow();
    call(Channel.Agent, Agent.ResyncSessions, { ...target, subscriptionId: ack.subscriptionId });
    vi.advanceTimersByTime(0);
    expect(emit.mock.calls[2][0]).toMatchObject({ logicalFrameOrdinal: 2, deliveryKind: DeliveryKind.Recovery });
    listen(path, Channel.Controller, Method.Frame, undefined, emit);
    call(Channel.Controller, Method.Subscribe, { topic: Topic.Workspaces });
    dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect(emit).toHaveBeenCalledTimes(3);
    expect(() => call(Channel.Project, Method.Tree)).toThrow();
  });

  test('projects the desktop default and only emits changed provider and project views while subscribed', () => {
    const { call, listen, models, sessions } = fixture();
    const changed = vi.fn();
    const projectsChanged = vi.fn();
    const stop = listen(path, Channel.Model, Method.Change, undefined, changed);
    const stopProjects = listen(path, Channel.Changes, Method.Change, undefined, projectsChanged);
    const selection = { providerId, modelId: flash, options: { reasoningLevel: 'none' } };
    expect(call(Channel.Model, Method.View, { selection })).toMatchObject({
      revision: 1, preferredSelection: selection, effectiveSelection: selection,
      providers: [{ providerId, models: [
        { modelId: 'pro', config: { properties: { inputFormat: { supportsImage: true } } } }, { modelId: flash },
      ] }],
    });
    expect(call(Channel.Model, Method.View, { selection: { ...selection, providerId: 'external' } }))
      .toMatchObject({ effectiveSelection: null, selectionIssue: 'provider-not-found' });
    models.pop();
    sessions.pop();
    vi.advanceTimersByTime(2000);
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ revision: 2 }));
    expect(projectsChanged).not.toHaveBeenCalled();
    sessions.pop();
    vi.advanceTimersByTime(2000);
    expect(projectsChanged).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledTimes(1);
    stop();
    stopProjects();
    expect(vi.getTimerCount()).toBe(0);
  });
});
