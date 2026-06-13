import { ConflictException, NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { AuthenticatedUser } from 'src/modules/auth/api';
import {
  ReactionType,
  StreamReactionCount,
} from '../entities/stream-reaction-count.entity';
import { Stream, StreamState } from '../entities/stream.entity';
import { RealtimeKind } from '../events/realtime.events';
import { LiveKitService } from './livekit.service';
import { ReactionService } from './reaction.service';

const user = { id: 'u1', subjectType: 'USER' } as unknown as AuthenticatedUser;

function buildHarness() {
  const reactionRepo = {
    query: jest.fn().mockResolvedValue(undefined),
    find: jest.fn().mockResolvedValue([]),
  };
  const streamRepo = { findOne: jest.fn() };
  const liveKit = { publishToRoom: jest.fn().mockResolvedValue(undefined) };
  const service = new ReactionService(
    reactionRepo as unknown as Repository<StreamReactionCount>,
    streamRepo as unknown as Repository<Stream>,
    liveKit as unknown as LiveKitService,
  );
  return { service, reactionRepo, streamRepo, liveKit };
}

describe('ReactionService', () => {
  describe('applyDelta', () => {
    it('upserts-and-increments then fans out the full aggregate on a LIVE stream', async () => {
      const { service, reactionRepo, streamRepo, liveKit } = buildHarness();
      streamRepo.findOne.mockResolvedValue({
        id: 's1',
        state: StreamState.LIVE,
      });
      reactionRepo.find.mockResolvedValue([
        { type: ReactionType.HEART, count: 7 },
        { type: ReactionType.CLAP, count: 2 },
      ]);

      const counts = await service.applyDelta(
        's1',
        user,
        ReactionType.HEART,
        3,
      );

      // ON CONFLICT upsert with the (streamId, type, delta) params.
      expect(reactionRepo.query).toHaveBeenCalledWith(
        expect.stringContaining('ON CONFLICT'),
        ['s1', ReactionType.HEART, 3],
      );
      // Every type present; missing types default to 0.
      expect(counts).toEqual({
        HEART: 7,
        CLAP: 2,
        LIKE: 0,
        LAUGH: 0,
        WOW: 0,
      });
      expect(liveKit.publishToRoom).toHaveBeenCalledWith(
        's1',
        expect.objectContaining({
          kind: RealtimeKind.REACTION_AGGREGATE,
          counts,
        }),
      );
    });

    it('rejects reacting to a non-LIVE stream without touching the counter', async () => {
      const { service, reactionRepo, streamRepo } = buildHarness();
      streamRepo.findOne.mockResolvedValue({
        id: 's1',
        state: StreamState.ENDED,
      });

      await expect(
        service.applyDelta('s1', user, ReactionType.LIKE, 1),
      ).rejects.toThrow(ConflictException);
      expect(reactionRepo.query).not.toHaveBeenCalled();
    });

    it('rejects an unknown stream', async () => {
      const { service, streamRepo } = buildHarness();
      streamRepo.findOne.mockResolvedValue(null);

      await expect(
        service.applyDelta('s1', user, ReactionType.LIKE, 1),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('getCounts', () => {
    it('returns a full per-type record with zeros for unused types', async () => {
      const { service, reactionRepo } = buildHarness();
      reactionRepo.find.mockResolvedValue([
        { type: ReactionType.WOW, count: 5 },
      ]);

      expect(await service.getCounts('s1')).toEqual({
        HEART: 0,
        LIKE: 0,
        LAUGH: 0,
        WOW: 5,
        CLAP: 0,
      });
    });
  });
});
