import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { EgressStatus } from 'livekit-server-sdk';
import type { WebhookEvent } from 'livekit-server-sdk';
import {
  STREAM_EGRESS_ENDED,
  STREAM_PARTICIPANT_JOINED,
  STREAM_PARTICIPANT_LEFT,
  STREAM_ROOM_FINISHED,
  STREAM_ROOM_STARTED,
  StreamEgressEndedEvent,
  StreamParticipantJoinedEvent,
  StreamParticipantLeftEvent,
  StreamRoomFinishedEvent,
  StreamRoomStartedEvent,
} from '../events/stream.events';
import { LiveKitService } from './livekit.service';

/**
 * Verifies the LiveKit webhook signature and translates LiveKit events into
 * internal domain events. The LiveKit room name is our Stream id.
 */
@Injectable()
export class StreamWebhookService {
  private readonly logger = new Logger(StreamWebhookService.name);

  constructor(
    private readonly liveKitService: LiveKitService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async handle(rawBody: string, authHeader?: string): Promise<void> {
    // Throws if the signature is invalid — surfaced as a 4xx to LiveKit.
    const event = await this.liveKitService.receiveWebhook(rawBody, authHeader);
    const occurredAt = this.eventTime(event);
    const streamId = event.room?.name;

    switch (event.event) {
      case 'room_started':
        if (streamId) {
          this.eventEmitter.emit(
            STREAM_ROOM_STARTED,
            new StreamRoomStartedEvent({ streamId, occurredAt }),
          );
        }
        break;

      case 'room_finished':
        if (streamId) {
          this.eventEmitter.emit(
            STREAM_ROOM_FINISHED,
            new StreamRoomFinishedEvent({ streamId, occurredAt }),
          );
        }
        break;

      case 'participant_joined':
        if (streamId && event.participant?.identity) {
          this.eventEmitter.emit(
            STREAM_PARTICIPANT_JOINED,
            new StreamParticipantJoinedEvent({
              streamId,
              participantIdentity: event.participant.identity,
              numParticipants: event.room?.numParticipants ?? 0,
            }),
          );
        }
        break;

      case 'participant_left':
        if (streamId && event.participant?.identity) {
          this.eventEmitter.emit(
            STREAM_PARTICIPANT_LEFT,
            new StreamParticipantLeftEvent({
              streamId,
              participantIdentity: event.participant.identity,
              numParticipants: event.room?.numParticipants ?? 0,
            }),
          );
        }
        break;

      case 'egress_ended': {
        const egressRoom = event.egressInfo?.roomName;
        if (egressRoom) {
          const succeeded =
            event.egressInfo?.status === EgressStatus.EGRESS_COMPLETE;
          const recordingKey = succeeded
            ? this.extractRecordingKey(event)
            : undefined;
          this.eventEmitter.emit(
            STREAM_EGRESS_ENDED,
            new StreamEgressEndedEvent({
              streamId: egressRoom,
              succeeded: succeeded && !!recordingKey,
              recordingKey,
            }),
          );
        }
        break;
      }

      default:
        this.logger.debug(`Ignoring LiveKit event: ${event.event}`);
    }
  }

  private eventTime(event: WebhookEvent): Date {
    // event.createdAt is unix seconds (int64); fall back to now.
    const createdAt = event.createdAt ? Number(event.createdAt) : 0;
    return createdAt > 0 ? new Date(createdAt * 1000) : new Date();
  }

  private extractRecordingKey(event: WebhookEvent): string | undefined {
    // VOD is a stub in v1 — read the egress file name defensively.
    const egress = event.egressInfo as
      | { fileResults?: Array<{ filename?: string }> }
      | undefined;
    return egress?.fileResults?.[0]?.filename || undefined;
  }
}
