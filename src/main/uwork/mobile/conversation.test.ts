import { randomUUID } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AgentId } from '../../../shared/agent/constants';
import { CoworkSessionSource, CoworkSessionStatusValue as Status, desktopRequestId } from '../../../shared/cowork/constants';
import { DshPermissionPreset } from '../../../shared/dshEngine/hostConstants';
import { ModelThinkingLevel as Level, thinkingConfigFromLevels } from '../../../shared/providers/modelThinking';
import { UWORK_PROVIDER_ID } from '../../../shared/uwork/constants';
import type { CoworkSession } from '../../coworkStore';
import { Command, createCommands } from './commands';
import { Conversation, createConversation } from './conversation';
import { createMobileData, type MobileDesktop } from './data';
import { DeliveryKind } from './frame';

const clientId = 'phone';
const path = '/workspace';
const target = { workspacePath: path };
const modelId = 'ucas-deepseek-flash';
const modelOverride = UWORK_PROVIDER_ID + '/' + modelId;
const modelSelection = { providerId: UWORK_PROVIDER_ID, modelId, options: { reasoningLevel: Level.High } };
const input = { text: 'Hello', modelSelection };
const initial = { workspaceId: path, firstInput: input };
const command = (type: string, sessionId: string | null, payload: unknown) => ({
  commandId: randomUUID(), clientId, type, sessionId, payload,
});

function setup() {
  const tasks = new Map<string, CoworkSession>();
  const store = { getSession: (id: string) => tasks.get(id) ?? null,
    remoteCreationOwner: () => null, listSessions: () => [...tasks.values()] };
  const start = vi.fn<MobileDesktop['start']>(async (turn, permit) => {
    permit.assertCurrent();
    const id = permit.draftId!;
    tasks.set(id, {
      id, title: 'Test', agentId: turn.agentId, modelOverride: turn.modelOverride, thinkingLevel: turn.thinkingLevel,
      status: Status.Running, scheduledTaskId: null, claudeSessionId: null, pinned: false, cwd: turn.cwd,
      systemPrompt: 'internal-only', executionMode: 'local', activeSkillIds: [], messagesOffset: 0, totalMessages: 1,
      messages: [{ id: 'local-input', timestamp: 3, type: 'user', content: turn.prompt,
        metadata: { requestId: desktopRequestId(turn.submissionId) } }], createdAt: 1, updatedAt: 3,
    });
    permit.assertCurrent();
    return { success: true };
  });
  const resume = vi.fn<MobileDesktop['resume']>(async (_turn, permit) => {
    permit.assertCurrent();
    return { success: true };
  });
  const stop = vi.fn<MobileDesktop['stop']>(async (_id, check) => { check(); return true; });
  const permission = vi.fn<MobileDesktop['permission']>(() => DshPermissionPreset.WorkspaceWrite);
  const models = [{ id: modelId, name: 'Flash', thinkingConfig: thinkingConfigFromLevels([Level.Low, Level.High]) }];
  const changed = vi.fn();
  const data = createMobileData({
    start, resume, stop, permission, store: () => store, canView: id => tasks.has(id),
    defaultCwd: () => path, defaultModel: () => modelOverride,
  }, () => models, changed);
  const commands = createCommands(data);
  const lifetime = new AbortController();
  const current = () => lifetime.signal.throwIfAborted();
  const connect = () => createConversation(data, commands, current);
  const conversation = connect();
  const call = (method: string, params?: unknown) => conversation.call(path, method, [params], lifetime.signal);
  const send = (envelope: ReturnType<typeof command>) => call(Conversation.Send, { ...target, envelope });
  const hello = { protocolVersion: 3, kind: 'clientHello', clientId };
  call(Conversation.Connect, hello);
  return { conversation, call, send, data, start, resume, stop, changed, tasks, models, permission, lifetime, connect, hello };
}

describe('Enterprise phone conversations', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  test('prewarms in memory, dispatches a single task and streams only visible content after the subscription ACK', async () => {
    const f = setup();
    const ack = await f.send(command(Command.Create, null, { workspaceId: path })) as { result: { sessionId: string } };
    const { sessionId } = ack.result;
    expect(f.tasks.size).toBe(0);
    const emit = vi.fn();
    const close = f.conversation.listen(path, Conversation.Event, target, emit);
    const sub = f.call(Conversation.Subscribe, { ...target, sessionId }) as { ack: { subscriptionId: string } };
    expect(emit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(emit.mock.lastCall?.[0]).toMatchObject({ subscriptionId: sub.ack.subscriptionId,
      deliveryKind: DeliveryKind.Initial, frame: { payload: { snapshot: { control: { phase: 'draft' } } } } });
    const first = command(Command.Send, sessionId, input);
    const [sent, again] = await Promise.all([f.send(first), f.send(first)]);
    expect(sent).toMatchObject({ status: 'accepted' });
    expect(sent).toEqual(again);
    expect(f.start).toHaveBeenCalledOnce();
    expect(f.start.mock.calls[0][0]).toEqual({ cwd: path, agentId: AgentId.Main, submissionId: first.commandId,
      modelOverride, thinkingLevel: Level.High, prompt: input.text });
    expect(f.changed).toHaveBeenCalledWith(sessionId);
    await vi.advanceTimersByTimeAsync(1);
    const snapshot = emit.mock.lastCall?.[0].frame.payload.snapshot;
    expect(snapshot.control.activeWorks[0]).toMatchObject({ foregroundExecutionId: 'local-input', sourceCommandId: first.commandId });
    const task = f.tasks.get(sessionId)!;
    task.status = Status.Completed;
    task.messages.push({ id: 'answer', timestamp: 4, type: 'assistant', content: 'World' });
    await vi.advanceTimersByTimeAsync(750);
    expect(emit.mock.lastCall?.[0].frame.payload.snapshot.rows.window.at(-1).text).toBe('World');
    expect(JSON.stringify(emit.mock.calls)).not.toContain('internal-only');
    expect(await f.send(command(Command.Send, sessionId, input))).toMatchObject({ status: 'accepted' });
    expect(f.resume).toHaveBeenCalledOnce();
    f.call(Conversation.Resync, sub.ack);
    await vi.advanceTimersByTimeAsync(1);
    expect(emit.mock.lastCall?.[0].deliveryKind).toBe(DeliveryKind.Recovery);
    f.call(Conversation.Unsubscribe, sub.ack);
    close();
    expect(vi.getTimerCount()).toBe(0);
  });

  test('replays the original ACK across reconnect, rejects changed content and credentials', async () => {
    const f = setup();
    const create = command(Command.Create, null, initial);
    const result = await f.send(create);
    f.conversation.dispose();
    const next = f.connect();
    const call = (method: string, params: unknown) => next.call(path, method, [params], f.lifetime.signal);
    const packet = { ...target, envelope: create };
    expect(() => call(Conversation.Send, packet)).toThrow();
    call(Conversation.Connect, f.hello);
    expect(await call(Conversation.Send, packet)).toEqual(result);
    expect(await call(Conversation.Query, { ...target, commands: [create] })).toMatchObject({ results: [{ result }] });
    expect(await call(Conversation.Send, { ...target, envelope: { ...create, payload: {} } })).toMatchObject({ status: 'rejected' });
    expect(f.start).toHaveBeenCalledOnce();
    expect(() => call(Conversation.Connect, { ...f.hello, clientId: 'another' })).toThrow();
    f.lifetime.abort();
    expect(() => call(Conversation.Send, packet)).toThrow();
    expect(() => f.start.mock.calls[0][1].assertCurrent()).toThrow();
  });

  test('disallows paths, commands, attachments, models and permissions outside the phone scope', async () => {
    const f = setup();
    for (const payload of [
      { ...initial, cwd: '/private' }, { ...initial, workspaceId: '/private' },
      { ...initial, sessionId: 'chosen-id' }, { ...initial, firstInput: { ...input, attachments: [{}] } },
      { ...initial, firstInput: { ...input, mode: 'yolo' } }, { ...initial, firstInput: { text: '/goal unrelated' } },
      { ...initial, firstInput: { ...input, modelSelection: { ...modelSelection, modelId: 'unapproved' } } },
      { ...initial, firstInput: { ...input, modelSelection: { ...modelSelection, options: { reasoningLevel: 'unsupported' } } } },
    ]) expect(await f.send(command(Command.Create, null, payload))).toMatchObject({ status: 'failed' });
    expect(() => f.call(Conversation.Send, { workspacePath: '/private', envelope: command(Command.Create, null, initial) })).toThrow();
    f.permission.mockReturnValue(DshPermissionPreset.FullAccess);
    expect(await f.send(command(Command.Create, null, initial))).toMatchObject({ status: 'failed' });
    expect(f.start).not.toHaveBeenCalled();
  });

  test('protects running and existing tasks, checks the foreground ID, and excludes other task sources', async () => {
    const f = setup();
    await f.send(command(Command.Create, null, initial));
    const task = [...f.tasks.values()][0];
    for (const cmd of [command(Command.Delete, task.id, {}), command(Command.Stop, task.id, { expectedForegroundExecutionId: 'wrong' }),
      command(Command.Send, task.id, input)]) expect(await f.send(cmd)).toMatchObject({ status: 'failed' });
    expect(f.stop).not.toHaveBeenCalled();
    expect(await f.send(command(Command.Stop, task.id, { expectedForegroundExecutionId: 'local-input' }))).toMatchObject({ status: 'accepted' });
    expect(f.stop).toHaveBeenCalledOnce();
    task.status = Status.Completed;
    expect(() => f.stop.mock.calls[0][1]()).toThrow();
    expect(f.data.sessions()).toHaveLength(1);
    task.source = CoworkSessionSource.Im;
    expect(f.data.sessions()).toEqual([]);
    expect(() => f.data.session(path, task.id)).toThrow();
    task.source = CoworkSessionSource.Desktop;
    f.models.length = 0;
    expect(await f.send(command(Command.Send, task.id, input))).toMatchObject({ status: 'failed' });
    expect(f.resume).not.toHaveBeenCalled();
  });
});
