import { randomUUID } from 'node:crypto';

export const DeliveryKind = { Initial: 'initial', Online: 'online', Recovery: 'recovery' } as const;
export type DeliveryKind = typeof DeliveryKind[keyof typeof DeliveryKind];

export function packFrame(topic: string, subscriptionId: string, ordinal: number,
  deliveryKind: DeliveryKind, snapshot: unknown, seq: number) {
  return {
    wireVersion: 3, kind: 'complete', deliveryKind, logicalFrameId: randomUUID(),
    logicalFrameOrdinal: ordinal, topic, subscriptionId,
    frame: {
      topic, subscriptionId, fromSeq: 0, toSeq: seq, sentAt: Date.now(),
      payload: { kind: 'snapshot', snapshot },
    },
  };
}
