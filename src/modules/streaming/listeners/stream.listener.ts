import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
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
import { StreamService } from '../services/stream.service';

/**
 * Applies verified LiveKit events to the Stream row. Every handler is
 * idempotent (guarded transitions + derived counts), so LiveKit's at-least-once
 * redelivery is safe.
 */
@Injectable()
export class StreamListener {
  private readonly logger = new Logger(StreamListener.name);

  constructor(private readonly streamService: StreamService) {}

  @OnEvent(STREAM_ROOM_STARTED)
  async onRoomStarted(event: StreamRoomStartedEvent): Promise<void> {
    await this.streamService
      .markLive(event.streamId, event.occurredAt)
      .catch((err: unknown) =>
        this.logger.error(`markLive failed for ${event.streamId}:`, err),
      );
  }

  @OnEvent(STREAM_ROOM_FINISHED)
  async onRoomFinished(event: StreamRoomFinishedEvent): Promise<void> {
    await this.streamService
      .markEnded(event.streamId, event.occurredAt)
      .catch((err: unknown) =>
        this.logger.error(`markEnded failed for ${event.streamId}:`, err),
      );
  }

  @OnEvent(STREAM_PARTICIPANT_JOINED)
  async onParticipantJoined(
    event: StreamParticipantJoinedEvent,
  ): Promise<void> {
    await this.streamService
      .applyParticipantCount(event.streamId, event.numParticipants)
      .catch((err: unknown) =>
        this.logger.error(
          `applyParticipantCount failed for ${event.streamId}:`,
          err,
        ),
      );
  }

  @OnEvent(STREAM_PARTICIPANT_LEFT)
  async onParticipantLeft(event: StreamParticipantLeftEvent): Promise<void> {
    await this.streamService
      .handleParticipantLeft(
        event.streamId,
        event.participantIdentity,
        event.numParticipants,
      )
      .catch((err: unknown) =>
        this.logger.error(
          `handleParticipantLeft failed for ${event.streamId}:`,
          err,
        ),
      );
  }

  @OnEvent(STREAM_EGRESS_ENDED)
  async onEgressEnded(event: StreamEgressEndedEvent): Promise<void> {
    const apply =
      event.succeeded && event.recordingKey
        ? this.streamService.completeRecording(
            event.streamId,
            event.recordingKey,
          )
        : this.streamService.failRecording(event.streamId);

    await apply.catch((err: unknown) =>
      this.logger.error(
        `egress_ended apply failed for ${event.streamId}:`,
        err,
      ),
    );
  }
}
