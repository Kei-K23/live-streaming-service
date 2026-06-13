import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthenticatedUser } from 'src/modules/auth/api';
import {
  ReactionType,
  StreamReactionCount,
} from '../entities/stream-reaction-count.entity';
import { Stream, StreamState } from '../entities/stream.entity';
import { RealtimeKind } from '../events/realtime.events';
import { LiveKitService } from './livekit.service';

export type ReactionCounts = Record<ReactionType, number>;

@Injectable()
export class ReactionService {
  private readonly logger = new Logger(ReactionService.name);

  constructor(
    @InjectRepository(StreamReactionCount)
    private readonly reactionRepository: Repository<StreamReactionCount>,
    @InjectRepository(Stream)
    private readonly streamRepository: Repository<Stream>,
    private readonly liveKitService: LiveKitService,
  ) {}

  /**
   * Apply a batched reaction delta to a LIVE stream's per-type counter
   * (atomic upsert-and-increment), then fan out the new aggregate.
   */
  async applyDelta(
    streamId: string,
    _user: AuthenticatedUser,
    type: ReactionType,
    count: number,
  ): Promise<ReactionCounts> {
    await this.requireLiveStream(streamId);

    await this.reactionRepository.query(
      `INSERT INTO "stream_reaction_counts" ("streamId", "type", "count")
       VALUES ($1, $2, $3)
       ON CONFLICT ("streamId", "type")
       DO UPDATE SET "count" = "stream_reaction_counts"."count" + EXCLUDED."count",
                     "updatedAt" = now()`,
      [streamId, type, count],
    );

    const counts = await this.getCounts(streamId);
    await this.fanOut(streamId, counts);
    return counts;
  }

  /** Current per-type totals, with every type present (missing → 0). */
  async getCounts(streamId: string): Promise<ReactionCounts> {
    const rows = await this.reactionRepository.find({ where: { streamId } });
    const counts = this.emptyCounts();
    for (const row of rows) {
      counts[row.type] = row.count;
    }
    return counts;
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  private emptyCounts(): ReactionCounts {
    return Object.values(ReactionType).reduce((acc, type) => {
      acc[type] = 0;
      return acc;
    }, {} as ReactionCounts);
  }

  private async requireLiveStream(streamId: string): Promise<void> {
    const stream = await this.streamRepository.findOne({
      where: { id: streamId },
    });
    if (!stream) {
      throw new NotFoundException(`Stream with ID '${streamId}' not found`);
    }
    if (stream.state !== StreamState.LIVE) {
      throw new ConflictException('Stream is not live');
    }
  }

  private async fanOut(
    streamId: string,
    counts: ReactionCounts,
  ): Promise<void> {
    await this.liveKitService
      .publishToRoom(streamId, {
        kind: RealtimeKind.REACTION_AGGREGATE,
        streamId,
        counts,
      })
      .catch((err: unknown) =>
        this.logger.warn(
          `reaction fan-out for ${streamId} failed: ${String(err)}`,
        ),
      );
  }
}
