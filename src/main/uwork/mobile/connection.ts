import { CatalogChannel, createCatalog, isCatalogAgentMethod } from './catalog';
import type { MobileCommands } from './commands';
import { createConversation } from './conversation';
import type { MobileRuntime } from './data';
import type { Relay } from './relay';
import { createMobileWire } from './wire';

export function connectMobile(relay: Relay, assertCurrent: () => void, data: MobileRuntime, commands: MobileCommands) {
  const catalog = createCatalog(data);
  const conversation = createConversation(data, commands, assertCurrent);
  const isConversation = (channel: string, method: string) =>
    channel === CatalogChannel.Agent && !isCatalogAgentMethod(method);
  const wire = createMobileWire({
    deviceSid: relay.deviceSid,
    send: payload => relay.send(payload),
    workspaces: data.workspaces,
    taskWorkspace: id => data.sessions().find(s => s.id === id)?.cwd,
    call(path, channel, method, args, signal) {
      assertCurrent();
      return isConversation(channel, method)
        ? conversation.call(path, method, args, signal)
        : catalog.call(path, channel, method, args);
    },
    listen(path, channel, event, arg, emit) {
      assertCurrent();
      return isConversation(channel, event)
        ? conversation.listen(path, event, arg, emit)
        : catalog.listen(path, channel, event, arg, emit);
    },
  });
  return {
    receive: wire.receive,
    dispose() {
      wire.dispose();
      conversation.dispose();
      catalog.dispose();
    },
  };
}
