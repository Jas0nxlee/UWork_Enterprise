import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import { CoworkSessionStatusValue as Status } from '../../../shared/cowork/constants';
import {
  checkTarget, Local, modelView, projects, projectTree, sessionIndex, taskList, taskMeta, taskRows, workspaceFacts,
} from './catalogViews';
import type { MobileData } from './data';
import { DeliveryKind, packFrame } from './frame';

// UWork_frontend 33cede2c, packages/shared/src/channels.ts and zcode-protocol-v4.
// Only these read projections are available. Never relay arbitrary service methods.
export const CatalogChannel = {
  Project: 'project', WindowProject: 'window-project', Changes: 'window-project-changes',
  Remote: 'remote-projects', WindowRemote: 'window-remote-projects', Groups: 'task-groups',
  Controller: 'window-controller', Task: 'zcode-task', Agent: 'zcode-agent',
  Model: 'model-selection', Identity: 'enterprise-identity', Setting: 'setting',
} as const;
export const CatalogMethod = {
  Projects: 'readProjects', Tree: 'readTree', Prepare: 'prepareSession', Directories: 'resolveSessionDirectories',
  Directory: 'readDirectory', Capabilities: 'getCapabilities', Read: 'read', Get: 'get', View: 'getView',
  Initialize: 'initialize', Tasks: 'listTasks', Pinned: 'listPinnedTasks', PinnedIds: 'listPinnedTaskIds',
  ActiveIds: 'listActiveTaskIds', Archived: 'listArchivedTasks', Deleted: 'listDeletedTaskIds',
  Meta: 'getTaskMeta', List: 'listTaskList', Mutate: 'mutateTask', Unread: 'setTaskUnread',
  Subscribe: 'subscribeControllerV4', Resync: 'resyncControllerV4', Unsubscribe: 'unsubscribeControllerV4',
  Frame: 'onDynamicControllerFrame', Change: 'onDidChange',
} as const;
export const CatalogAgent = {
  Sessions: 'subscribeSessionsIndexV4', ResyncSessions: 'resyncSessionsIndexV4',
  DropSessions: 'unsubscribeSessionsIndexV4', SessionsFrame: 'onDynamicSessionsIndexFrame',
  Config: 'subscribeWorkspaceConfigV4', ResyncConfig: 'resyncWorkspaceConfigV4',
  DropConfig: 'unsubscribeWorkspaceConfigV4', ConfigFrame: 'onDynamicWorkspaceConfigFrame',
} as const;
export const CatalogTopic = { Tasks: 'controller/tasks-index', Workspaces: 'controller/workspaces' } as const;
export const CatalogMutation = { Open: 'open', Read: 'mark-read' } as const;
const Snapshot = 'snapshot';
const Channel = CatalogChannel;
const Method = CatalogMethod;
const Agent = CatalogAgent;
const agentMethods = new Set<string>(Object.values(Agent));
export function isCatalogAgentMethod(method: string) {
  return agentMethods.has(method);
}

const readMutation = z.object({
  mutation: z.object({ kind: z.nativeEnum(CatalogMutation), expectedUnreadAt: z.number().optional() }).strict(),
});
const taskRequest = z.object({ address: z.object({ taskId: z.string(), workspacePath: z.string() }).passthrough() });
const prepareRequest = z.object({ projectId: z.string().nullable().optional() });

function unavailable(): never {
  throw new Error('Mobile catalog request unavailable');
}

type Workspaces = ReturnType<MobileData['workspaces']>;
function projectCall(data: MobileData, all: Workspaces, path: string, method: string, args: unknown[]): unknown {
  const [input, hostId] = args;
  if (hostId !== undefined && hostId !== Local) return unavailable();
  if (method === Method.Directories) {
    const meta = taskMeta(taskRows(data, all), input, path);
    const workspace = all.find(w => w.workspacePath === meta?.workspacePath);
    if (!workspace) return unavailable();
    return { workspacePath: workspace.workspacePath, additionalDirectories: [], projectId: workspace.projectId };
  }
  checkTarget(input, path);
  if (method === Method.Projects) return projects(all);
  if (method === Method.Tree) return projectTree(data, all);
  if (method === Method.Prepare) {
    const { projectId } = prepareRequest.parse(input ?? {});
    const workspace = all.find(w => projectId == null ? w.workspacePath === path : w.projectId === projectId);
    if (!workspace) return unavailable();
    return { workspacePath: workspace.workspacePath, additionalDirectories: [], projectId: workspace.projectId };
  }
  return unavailable();
}

function taskCall(data: MobileData, workspace: Workspaces[number], method: string, input: unknown) {
  const path = workspace.workspacePath;
  checkTarget(input, path);
  if (method === Method.Initialize) return { available: true };
  const rows = taskRows(data, [workspace]);
  switch (method) {
    case Method.Tasks: return rows.map(r => r.meta);
    case Method.Pinned: return rows.filter(r => r.membership.pinned).map(r => r.meta);
    case Method.PinnedIds: return rows.filter(r => r.membership.pinned).map(r => r.meta.taskId);
    case Method.ActiveIds: return rows.filter(r => r.liveStatus === Status.Running).map(r => r.meta.taskId);
    case Method.Archived:
    case Method.Deleted: return [];
    case Method.Meta: return taskMeta(rows, input, path);
    case Method.Unread:
      z.object({ unread: z.literal(false) }).parse(input);
      return taskMeta(rows, input, path);
    case Method.List: return taskList(rows, input, false);
    default: return unavailable();
  }
}

interface Listener {
  path: string;
  channel: string;
  event: string;
  emit(value: unknown): void;
  last?: string;
}
interface Subscription {
  path: string;
  event: string;
  topic: string;
  subscriptionId: string;
  logEpoch: string;
  seq: number;
  delivery: DeliveryKind;
  last?: string;
}

function snapshotFor(data: MobileData, all: Workspaces, sub: Subscription): object {
  const workspaceId = sub.path;
  if (sub.event === Agent.ConfigFrame) return { workspaceId, config: { configOptions: [], slashCommands: [] } };
  if (sub.event === Agent.SessionsFrame) {
    return sessionIndex(taskRows(data, all.filter(w => w.workspacePath === workspaceId)), workspaceId);
  }
  if (sub.topic === CatalogTopic.Workspaces) return { workspaces: workspaceFacts(all) };
  return { tasks: taskRows(data, all) };
}

export function createCatalog(data: MobileData) {
  const listeners = new Set<Listener>();
  const subscriptions = new Map<string, Subscription>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let pending: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let modelKey = '';
  let revision = 0;

  function readModels(input?: unknown) {
    const view = modelView(data, input);
    const key = JSON.stringify([view.providers, view.preferredSelection]);
    if (key !== modelKey) {
      modelKey = key;
      revision++;
    }
    return { ...view, revision };
  }
  function active(path: string) {
    if (disposed) return unavailable();
    const all = data.workspaces();
    const workspace = all.find(w => w.workspacePath === path);
    if (!workspace) return unavailable();
    return { all, workspace };
  }
  function matching(sub: Subscription) {
    return [...listeners].filter(l => l.path === sub.path && l.event === sub.event);
  }
  function publish(sub: Subscription) {
    const targets = matching(sub);
    if (!targets.length) return;
    const body = snapshotFor(data, active(sub.path).all, sub);
    const key = JSON.stringify(body);
    if (sub.last === key) return;
    const { topic, subscriptionId, logEpoch } = sub;
    const snapshot = { protocolVersion: 1, logEpoch, ...body };
    const seq = ++sub.seq;
    // The controller consumes logical frames directly. Agent topics require the V3 wire envelope.
    const value = sub.event === Method.Frame
      ? { topic, subscriptionId, logEpoch, fromSeq: 0, toSeq: seq, sentAt: Date.now(), payload: { kind: Snapshot, snapshot } }
      : packFrame(topic, subscriptionId, seq, sub.delivery, snapshot, seq);
    sub.last = key;
    sub.delivery = DeliveryKind.Online;
    for (const target of targets) if (listeners.has(target)) target.emit(value);
  }
  function changes(listener: Listener) {
    const { all } = active(listener.path);
    const model = listener.channel === Channel.Model;
    const value = model ? readModels() : projectTree(data, all);
    const key = JSON.stringify(value);
    const changed = listener.last !== undefined && listener.last !== key;
    listener.last = key;
    if (changed) listener.emit(model ? value : undefined);
  }
  function refresh() {
    for (const sub of subscriptions.values()) {
      try { publish(sub); } catch { /* A stale scope cannot publish. Retry on the next refresh. */ }
    }
    for (const listener of listeners) {
      if (listener.event !== Method.Change) continue;
      try { changes(listener); } catch { /* No account or directory data available. */ }
    }
  }
  function schedule() {
    const enabled = [...listeners].some(l => l.event === Method.Change)
      || [...subscriptions.values()].some(s => matching(s).length);
    if (!enabled) {
      clearInterval(timer);
      clearTimeout(pending);
      timer = pending = undefined;
      return;
    }
    timer ??= setInterval(refresh, 2000);
    // The channel must write subscribe/resync ACK before publishing the first frame.
    pending ??= setTimeout(() => {
      pending = undefined;
      refresh();
    }, 0);
  }
  function subscribe(path: string, event: string, topic: string) {
    if (subscriptions.size >= 16 || !matchingListener(path, event)) return unavailable();
    const subscriptionId = randomUUID();
    const logEpoch = randomUUID();
    subscriptions.set(subscriptionId, { path, event, topic, subscriptionId, logEpoch, seq: 0, delivery: DeliveryKind.Initial });
    schedule();
    return { ack: { subscriptionId, logEpoch, mode: Snapshot } };
  }
  function matchingListener(path: string, event: string) {
    return [...listeners].some(l => l.path === path && l.event === event);
  }
  function update(path: string, event: string, input: unknown, remove: boolean) {
    const { subscriptionId } = z.object({ subscriptionId: z.string() }).parse(input);
    const sub = subscriptions.get(subscriptionId);
    if (!sub || sub.path !== path || sub.event !== event) return unavailable();
    if (remove) {
      subscriptions.delete(subscriptionId);
      schedule();
      return;
    }
    sub.last = undefined;
    sub.delivery = DeliveryKind.Recovery;
    schedule();
    return { ack: { subscriptionId, mode: Snapshot, logEpoch: sub.logEpoch } };
  }
  function call(path: string, channel: string, method: string, args: unknown[]): unknown {
    const { all, workspace } = active(path);
    const input = args[0];
    switch (channel) {
      case Channel.Project:
      case Channel.WindowProject: return projectCall(data, all, path, method, args);
      case Channel.Remote:
      case Channel.WindowRemote:
        if (method === Method.Directory) return { hosts: [], entries: [] };
        break;
      case Channel.Changes:
        if (method === Method.Capabilities) return { version: 1 };
        break;
      case Channel.Groups:
        if (method === Method.Read) return { groups: [], members: [], order: [] };
        break;
      case Channel.Setting:
        if (method === Method.Get) return { recentProjects: all.map(w => w.workspacePath), locale: 'zh-CN' };
        break;
      case Channel.Identity:
        // The workbench owns authentication. Desktop identity and tokens never cross this bridge.
        if (method === Method.View) return {
          revision: 0, status: 'signed-out', configured: false, error: null,
          organizations: [], selectedOrgId: null, profile: null, pending: null,
        };
        break;
      case Channel.Model:
        if (method === Method.View) return readModels(input);
        break;
      case Channel.Task: return taskCall(data, workspace, method, input);
      case Channel.Controller:
        if (method === Method.Subscribe) {
          const { topic } = z.object({ topic: z.nativeEnum(CatalogTopic) }).parse(input);
          return subscribe(path, Method.Frame, topic);
        }
        if (method === Method.Resync || method === Method.Unsubscribe) {
          return update(path, Method.Frame, input, method === Method.Unsubscribe);
        }
        if (method === Method.List) return taskList(taskRows(data, all), input, true);
        if (method === Method.Meta || method === Method.Mutate) {
          // No unread state exists on this projection. Open and mark-read only echo metadata.
          if (method === Method.Mutate) readMutation.parse(input);
          return taskMeta(taskRows(data, all), taskRequest.parse(input).address, path);
        }
        break;
      case Channel.Agent:
        checkTarget(input, path);
        switch (method) {
          case Agent.Sessions: return subscribe(path, Agent.SessionsFrame, `sessions-index/${path}`);
          case Agent.Config: return subscribe(path, Agent.ConfigFrame, `workspace-config/${path}`);
          case Agent.ResyncSessions:
          case Agent.DropSessions: return update(path, Agent.SessionsFrame, input, method === Agent.DropSessions);
          case Agent.ResyncConfig:
          case Agent.DropConfig: return update(path, Agent.ConfigFrame, input, method === Agent.DropConfig);
        }
    }
    return unavailable();
  }
  function listen(path: string, channel: string, event: string, arg: unknown, emit: (value: unknown) => void) {
    active(path);
    const listener: Listener = { path, channel, event, emit };
    if (event === Method.Change && (channel === Channel.Model || channel === Channel.Changes)) changes(listener);
    else if (channel === Channel.Agent && (event === Agent.ConfigFrame || event === Agent.SessionsFrame)) {
      checkTarget(arg, path);
    } else if (channel !== Channel.Controller || event !== Method.Frame) return unavailable();
    listeners.add(listener);
    schedule();
    return () => {
      listeners.delete(listener);
      if (!matchingListener(path, event)) {
        for (const [id, sub] of subscriptions) {
          if (sub.path === path && sub.event === event) subscriptions.delete(id);
        }
      }
      schedule();
    };
  }
  function dispose() {
    disposed = true;
    listeners.clear();
    subscriptions.clear();
    schedule();
  }
  return { call, listen, dispose };
}
