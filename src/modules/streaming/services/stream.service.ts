import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import { FileUploadService } from 'src/common/services/file-upload.service';
import { AuthenticatedUser } from 'src/modules/auth/api';
import { CreateStreamDto } from '../dto/create-stream.dto';
import { FilterStreamDto } from '../dto/filter-stream.dto';
import {
  Recordable,
  RecordingState,
  Stream,
  StreamState,
  StreamVisibility,
} from '../entities/stream.entity';
import { LiveKitService } from './livekit.service';

export interface StreamTokenResponse {
  token: string;
  url: string;
  room: string;
}

const THUMBNAIL_PATH = 'streams/thumbnails';

@Injectable()
export class StreamService {
  private readonly logger = new Logger(StreamService.name);

  constructor(
    @InjectRepository(Stream)
    private readonly streamRepository: Repository<Stream>,
    private readonly liveKitService: LiveKitService,
    private readonly fileUploadService: FileUploadService,
  ) {}

  // ─── Lifecycle (broadcaster intent) ───────────────────────────────────────

  async create(
    user: AuthenticatedUser,
    dto: CreateStreamDto,
    file?: Express.Multer.File,
  ): Promise<Stream> {
    let thumbnailKey: string | null = null;
    if (file) {
      thumbnailKey = await this.fileUploadService.upload(file, THUMBNAIL_PATH);
    }

    const stream = this.streamRepository.create({
      title: dto.title,
      visibility: dto.visibility ?? StreamVisibility.PUBLIC,
      recordable: dto.recordable ?? Recordable.EPHEMERAL,
      broadcasterId: user.id,
      thumbnailKey,
    });

    const saved = await this.streamRepository.save(stream);
    this.logger.log(`Stream created: ${saved.id} by user ${user.id}`);
    return saved;
  }

  /**
   * Go-live intent: pre-create the LiveKit room and return a publish token.
   * State stays CREATED until the room_started webhook confirms it.
   */
  async goLive(
    streamId: string,
    user: AuthenticatedUser,
  ): Promise<StreamTokenResponse> {
    const stream = await this.findOne(streamId);
    this.assertOwner(stream, user);

    if (stream.state !== StreamState.CREATED) {
      throw new ConflictException(
        'Stream can only go live from the CREATED state',
      );
    }

    await this.liveKitService.createRoom(streamId);

    // For a RECORDED stream, kick off egress now and mark the recording as
    // PROCESSING. Egress is best-effort here: a failure to start must not block
    // the broadcaster going live — the egress_ended webhook (or its absence) is
    // the authority for the final recording state.
    if (stream.recordable === Recordable.RECORDED) {
      await this.liveKitService
        .startRecordingEgress(streamId)
        .then(() =>
          this.streamRepository.update(
            { id: streamId, recordingState: RecordingState.NONE },
            { recordingState: RecordingState.PROCESSING },
          ),
        )
        .catch((err: unknown) =>
          this.logger.warn(
            `startRecordingEgress for ${streamId} failed: ${String(err)}`,
          ),
        );
    }

    const token = await this.liveKitService.mintPublishToken(streamId, user);
    return { token, url: this.liveKitService.getClientUrl(), room: streamId };
  }

  /** End intent: delete the room; the room_finished webhook confirms ENDED. */
  async end(streamId: string, user: AuthenticatedUser): Promise<Stream> {
    const stream = await this.findOne(streamId);
    this.assertOwner(stream, user);

    if (stream.state === StreamState.ENDED) {
      return stream; // idempotent
    }

    await this.liveKitService
      .deleteRoom(streamId)
      .catch((err: unknown) =>
        this.logger.warn(`deleteRoom for ${streamId} failed: ${String(err)}`),
      );

    return stream;
  }

  /** Re-mint a publish token for reconnect. */
  async rePublishToken(
    streamId: string,
    user: AuthenticatedUser,
  ): Promise<StreamTokenResponse> {
    const stream = await this.findOne(streamId);
    this.assertOwner(stream, user);

    if (stream.state === StreamState.ENDED) {
      throw new ConflictException('Stream has ended');
    }

    const token = await this.liveKitService.mintPublishToken(streamId, user);
    return { token, url: this.liveKitService.getClientUrl(), room: streamId };
  }

  /** Mint a subscribe-only token for a logged-in viewer. */
  async viewerToken(
    streamId: string,
    user: AuthenticatedUser,
  ): Promise<StreamTokenResponse> {
    const stream = await this.findOne(streamId);

    if (stream.state !== StreamState.LIVE) {
      throw new ConflictException('Stream is not live');
    }

    const token = await this.liveKitService.mintViewerToken(streamId, user);
    return { token, url: this.liveKitService.getClientUrl(), room: streamId };
  }

  // ─── Discovery ─────────────────────────────────────────────────────────────

  /** Live feed: LIVE + PUBLIC, newest broadcasts first. */
  async feed(
    filter: FilterStreamDto,
  ): Promise<{ items: Stream[]; total: number }> {
    const { getAll, limit, page } = filter;
    const qb = this.streamRepository
      .createQueryBuilder('stream')
      .where('stream.state = :state', { state: StreamState.LIVE })
      .andWhere('stream.visibility = :visibility', {
        visibility: StreamVisibility.PUBLIC,
      })
      .orderBy('stream.startedAt', 'DESC');

    if (!getAll) {
      qb.skip((page - 1) * limit).take(limit);
    }

    const [items, total] = await qb.getManyAndCount();
    return { items, total };
  }

  /** Replay feed: ENDED + PUBLISHED recording + PUBLIC, newest endings first. */
  async replays(
    filter: FilterStreamDto,
  ): Promise<{ items: Stream[]; total: number }> {
    const { getAll, limit, page } = filter;
    const qb = this.streamRepository
      .createQueryBuilder('stream')
      .where('stream.state = :state', { state: StreamState.ENDED })
      .andWhere('stream.recordingState = :recordingState', {
        recordingState: RecordingState.PUBLISHED,
      })
      .andWhere('stream.visibility = :visibility', {
        visibility: StreamVisibility.PUBLIC,
      })
      .orderBy('stream.endedAt', 'DESC');

    if (!getAll) {
      qb.skip((page - 1) * limit).take(limit);
    }

    const [items, total] = await qb.getManyAndCount();
    return { items, total };
  }

  /** Caller's own streams, all states (VOD library foundation). */
  async mine(
    user: AuthenticatedUser,
    filter: FilterStreamDto,
  ): Promise<{ items: Stream[]; total: number }> {
    const { getAll, limit, page } = filter;
    const qb = this.streamRepository
      .createQueryBuilder('stream')
      .where('stream.broadcasterId = :id', { id: user.id })
      .orderBy('stream.createdAt', 'DESC');

    if (!getAll) {
      qb.skip((page - 1) * limit).take(limit);
    }

    const [items, total] = await qb.getManyAndCount();
    return { items, total };
  }

  async findOne(streamId: string): Promise<Stream> {
    const stream = await this.streamRepository.findOne({
      where: { id: streamId },
    });
    if (!stream) {
      throw new NotFoundException(`Stream with ID '${streamId}' not found`);
    }
    return stream;
  }

  // ─── Webhook-driven state (idempotent; called by StreamListener) ───────────

  /** room_started → CREATED → LIVE (set startedAt once). */
  async markLive(streamId: string, occurredAt: Date): Promise<void> {
    await this.streamRepository.update(
      { id: streamId, state: StreamState.CREATED },
      { state: StreamState.LIVE, startedAt: occurredAt },
    );
  }

  /** room_finished → {CREATED,LIVE} → ENDED (never overwrites endedAt; terminal). */
  async markEnded(streamId: string, occurredAt: Date): Promise<void> {
    await this.streamRepository.update(
      { id: streamId, state: Not(StreamState.ENDED) },
      { state: StreamState.ENDED, endedAt: occurredAt, currentViewers: 0 },
    );
  }

  /** Derive viewer count from the event's room.numParticipants (minus broadcaster). */
  async applyParticipantCount(
    streamId: string,
    numParticipants: number,
  ): Promise<void> {
    const current = Math.max(0, Math.floor(numParticipants) - 1);
    await this.streamRepository
      .createQueryBuilder()
      .update(Stream)
      .set({
        currentViewers: current,
        peakViewers: () => `GREATEST("peakViewers", ${current})`,
      })
      .where('id = :id', { id: streamId })
      .andWhere('state != :ended', { ended: StreamState.ENDED })
      .execute();
  }

  /**
   * participant_left: update the count, and if the leaver was the broadcaster,
   * delete the room (ends the broadcast — room_finished webhook confirms ENDED).
   */
  async handleParticipantLeft(
    streamId: string,
    participantIdentity: string,
    numParticipants: number,
  ): Promise<void> {
    await this.applyParticipantCount(streamId, numParticipants);

    const stream = await this.streamRepository.findOne({
      where: { id: streamId },
    });
    if (!stream || stream.state === StreamState.ENDED) {
      return;
    }

    if (participantIdentity === stream.broadcasterId) {
      await this.liveKitService
        .deleteRoom(streamId)
        .catch((err: unknown) =>
          this.logger.warn(
            `deleteRoom after broadcaster left ${streamId} failed: ${String(err)}`,
          ),
        );
    }
  }

  /** egress_ended (success) → store the key and auto-publish the recording. */
  async completeRecording(
    streamId: string,
    recordingKey: string,
  ): Promise<void> {
    await this.streamRepository.update(
      { id: streamId, recordingState: RecordingState.PROCESSING },
      { recordingKey, recordingState: RecordingState.PUBLISHED },
    );
  }

  /** egress_ended (failure/abort) → no replay; surface FAILED to the broadcaster. */
  async failRecording(streamId: string): Promise<void> {
    await this.streamRepository.update(
      { id: streamId, recordingState: RecordingState.PROCESSING },
      { recordingState: RecordingState.FAILED },
    );
  }

  // ─── Recording lifecycle (broadcaster-controlled) ──────────────────────────

  /** Hide a published replay (reversible). */
  async unpublishRecording(
    streamId: string,
    user: AuthenticatedUser,
  ): Promise<Stream> {
    const stream = await this.findOne(streamId);
    this.assertOwner(stream, user);

    if (stream.recordingState !== RecordingState.PUBLISHED) {
      throw new ConflictException(
        'Only a published recording can be unpublished',
      );
    }

    stream.recordingState = RecordingState.UNPUBLISHED;
    return this.streamRepository.save(stream);
  }

  /** Re-publish a previously hidden replay. */
  async publishRecording(
    streamId: string,
    user: AuthenticatedUser,
  ): Promise<Stream> {
    const stream = await this.findOne(streamId);
    this.assertOwner(stream, user);

    if (stream.recordingState !== RecordingState.UNPUBLISHED) {
      throw new ConflictException(
        'Only an unpublished recording can be published',
      );
    }

    stream.recordingState = RecordingState.PUBLISHED;
    return this.streamRepository.save(stream);
  }

  /**
   * Permanently delete the recording media. Removes the S3 object, nulls the
   * key, and marks the recording DELETED. The Stream row (metadata, chat,
   * reaction counts) survives — deleting the whole Stream is a separate concern.
   */
  async deleteRecording(
    streamId: string,
    user: AuthenticatedUser,
  ): Promise<Stream> {
    const stream = await this.findOne(streamId);
    this.assertOwner(stream, user);

    if (!this.hasRecording(stream)) {
      throw new ConflictException('This stream has no recording to delete');
    }

    if (stream.recordingKey) {
      await this.fileUploadService.remove(stream.recordingKey);
    }

    stream.recordingKey = null;
    stream.recordingState = RecordingState.DELETED;
    return this.streamRepository.save(stream);
  }

  /**
   * A presigned playback URL when the caller may watch the recording:
   * PUBLISHED for anyone; PUBLISHED or UNPUBLISHED for the broadcaster.
   * Returns null otherwise (no recording, processing, failed, or deleted).
   */
  async resolveRecordingUrl(
    stream: Stream,
    user?: AuthenticatedUser,
  ): Promise<string | null> {
    if (!stream.recordingKey) return null;

    const isOwner = !!user && stream.broadcasterId === user.id;
    const watchable =
      stream.recordingState === RecordingState.PUBLISHED ||
      (isOwner && stream.recordingState === RecordingState.UNPUBLISHED);

    if (!watchable) return null;
    return this.fileUploadService.presign(stream.recordingKey);
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  private assertOwner(stream: Stream, user: AuthenticatedUser): void {
    if (stream.broadcasterId !== user.id) {
      throw new ForbiddenException(
        'You are not the broadcaster of this stream',
      );
    }
  }

  // A recording exists (in any non-DELETED, materialized form) when there is a
  // stored key and it has not already been deleted.
  private hasRecording(stream: Stream): boolean {
    return (
      !!stream.recordingKey && stream.recordingState !== RecordingState.DELETED
    );
  }
}
