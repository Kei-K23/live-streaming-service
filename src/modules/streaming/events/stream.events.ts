// Domain events emitted by StreamWebhookService after a LiveKit webhook is
// verified, consumed by StreamListener to update the Stream row idempotently.
// Mirrors the log module's event/listener pattern (ActivityLogEvent).

export const STREAM_ROOM_STARTED = 'stream.room-started';
export const STREAM_ROOM_FINISHED = 'stream.room-finished';
export const STREAM_PARTICIPANT_JOINED = 'stream.participant-joined';
export const STREAM_PARTICIPANT_LEFT = 'stream.participant-left';
export const STREAM_EGRESS_ENDED = 'stream.egress-ended';

export class StreamRoomStartedEvent {
  streamId!: string;
  occurredAt!: Date;

  constructor(data: StreamRoomStartedEvent) {
    Object.assign(this, data);
  }
}

export class StreamRoomFinishedEvent {
  streamId!: string;
  occurredAt!: Date;

  constructor(data: StreamRoomFinishedEvent) {
    Object.assign(this, data);
  }
}

export class StreamParticipantJoinedEvent {
  streamId!: string;
  participantIdentity!: string;
  numParticipants!: number;

  constructor(data: StreamParticipantJoinedEvent) {
    Object.assign(this, data);
  }
}

export class StreamParticipantLeftEvent {
  streamId!: string;
  participantIdentity!: string;
  numParticipants!: number;

  constructor(data: StreamParticipantLeftEvent) {
    Object.assign(this, data);
  }
}

export class StreamEgressEndedEvent {
  streamId!: string;
  // True only when egress completed successfully; false for failed/aborted.
  succeeded!: boolean;
  // The S3 key of the recorded file — present only when succeeded.
  recordingKey?: string;

  constructor(data: StreamEgressEndedEvent) {
    Object.assign(this, data);
  }
}
