import { ReactionType } from '../entities/stream-reaction-count.entity';

/**
 * Envelopes fanned out to a room over the LiveKit data channel by the backend.
 * Clients discriminate on `kind`. This is the wire contract clients build
 * against — change it deliberately (see ADR 0003).
 */
export const RealtimeKind = {
  CHAT_MESSAGE: 'chat.message',
  CHAT_MESSAGE_DELETED: 'chat.message.deleted',
  REACTION_AGGREGATE: 'reaction.aggregate',
} as const;

export type RealtimeKind = (typeof RealtimeKind)[keyof typeof RealtimeKind];

export interface ChatMessageEnvelope {
  kind: typeof RealtimeKind.CHAT_MESSAGE;
  id: string;
  streamId: string;
  senderId: string;
  isBroadcaster: boolean;
  body: string;
  createdAt: string;
}

export interface ChatMessageDeletedEnvelope {
  kind: typeof RealtimeKind.CHAT_MESSAGE_DELETED;
  streamId: string;
  messageId: string;
}

export interface ReactionAggregateEnvelope {
  kind: typeof RealtimeKind.REACTION_AGGREGATE;
  streamId: string;
  counts: Record<ReactionType, number>;
}

export type RealtimeEnvelope =
  | ChatMessageEnvelope
  | ChatMessageDeletedEnvelope
  | ReactionAggregateEnvelope;
