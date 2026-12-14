import { createHash } from 'node:crypto';

import { DshDeliveryOutcome } from '../../../shared/dshEngine/hostConstants';
import type { CoworkStore } from '../../coworkStore';
import { t } from '../../i18n';

// Keep the exact legacy tuple for comparison, without persisting the server or account in new messages.
function fingerprintSubmissionOwner(tuple: string): string {
  const digest = createHash('sha256').update('submissionOwner\0').update(tuple).digest('hex');
  return `uwork:v1:${digest}`;
}

export function createSubmissionOwner(serverBaseUrl: string, ownerAccountKey: string | null): string {
  return fingerprintSubmissionOwner(JSON.stringify([serverBaseUrl, ownerAccountKey]));
}

/** Only a definitive pre-admission failure can be retried against the original row. */
export function getRetryableUserMessage(store: CoworkStore, sessionId: string, messageId: string, owner: string) {
  const message = store.getLatestUserMessage(sessionId);
  if (message?.id !== messageId || message.metadata?.dshDelivery !== DshDeliveryOutcome.Unsent
    || typeof message.metadata.requestId !== 'string' || !message.metadata.requestId
    || store.getSession(sessionId, 0)?.status === 'running') throw new Error(t('coworkUnsentRetryUnavailable'));
  const stored = message.metadata.submissionOwner;
  // Hash old serialized tuples verbatim so a retry never normalizes a different route or scope into a match.
  const origin = typeof stored === 'string' && stored.startsWith('[') ? fingerprintSubmissionOwner(stored) : stored;
  if (origin !== owner) throw new Error(t('authAccountChanged'));
  return { message, requestId: message.metadata.requestId };
}
