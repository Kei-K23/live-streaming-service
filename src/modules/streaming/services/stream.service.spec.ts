import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { FileUploadService } from 'src/common/services/file-upload.service';
import { AuthenticatedUser } from 'src/modules/auth/api';
import {
  Recordable,
  RecordingState,
  Stream,
  StreamState,
} from '../entities/stream.entity';
import { LiveKitService } from './livekit.service';
import { StreamService } from './stream.service';

const owner = { id: 'u1', subjectType: 'USER' } as unknown as AuthenticatedUser;

function buildHarness() {
  const qb = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({ affected: 1 }),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
  };
  const repo = {
    findOne: jest.fn(),
    create: jest.fn((x: Partial<Stream>) => x),
    save: jest.fn((x: Partial<Stream>) =>
      Promise.resolve({ id: 's-new', ...x }),
    ),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    createQueryBuilder: jest.fn(() => qb),
  };
  const liveKit = {
    createRoom: jest.fn().mockResolvedValue(undefined),
    deleteRoom: jest.fn().mockResolvedValue(undefined),
    startRecordingEgress: jest.fn().mockResolvedValue(undefined),
    mintPublishToken: jest.fn().mockResolvedValue('pub-token'),
    mintViewerToken: jest.fn().mockResolvedValue('view-token'),
    getClientUrl: jest.fn().mockReturnValue('ws://localhost:7880'),
  };
  const fileUpload = {
    upload: jest.fn(),
    remove: jest.fn().mockResolvedValue(undefined),
    presign: jest.fn().mockResolvedValue('https://signed.example/clip.mp4'),
  };
  const service = new StreamService(
    repo as unknown as Repository<Stream>,
    liveKit as unknown as LiveKitService,
    fileUpload as unknown as FileUploadService,
  );
  return { service, repo, liveKit, fileUpload, qb };
}

describe('StreamService', () => {
  describe('goLive', () => {
    it('returns a publish token and creates the room when owner + CREATED', async () => {
      const { service, repo, liveKit } = buildHarness();
      repo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'u1',
        state: StreamState.CREATED,
      });

      const result = await service.goLive('s1', owner);

      expect(liveKit.createRoom).toHaveBeenCalledWith('s1');
      expect(result).toEqual({
        token: 'pub-token',
        url: 'ws://localhost:7880',
        room: 's1',
      });
    });

    it('rejects a non-owner', async () => {
      const { service, repo } = buildHarness();
      repo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'someone-else',
        state: StreamState.CREATED,
      });

      await expect(service.goLive('s1', owner)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('rejects going live from a non-CREATED state', async () => {
      const { service, repo } = buildHarness();
      repo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'u1',
        state: StreamState.LIVE,
      });

      await expect(service.goLive('s1', owner)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('viewerToken', () => {
    it('mints a viewer token for a LIVE stream', async () => {
      const { service, repo } = buildHarness();
      repo.findOne.mockResolvedValue({ id: 's1', state: StreamState.LIVE });

      const result = await service.viewerToken('s1', owner);
      expect(result.token).toBe('view-token');
    });

    it('rejects when the stream is not LIVE', async () => {
      const { service, repo } = buildHarness();
      repo.findOne.mockResolvedValue({ id: 's1', state: StreamState.CREATED });

      await expect(service.viewerToken('s1', owner)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('viewer count derivation', () => {
    it.each([
      [3, 2],
      [1, 0],
      [0, 0],
    ])(
      'numParticipants %i -> currentViewers %i (broadcaster excluded)',
      async (numParticipants, expected) => {
        const { service, qb } = buildHarness();
        await service.applyParticipantCount('s1', numParticipants);
        expect(qb.set).toHaveBeenCalledWith(
          expect.objectContaining({ currentViewers: expected }),
        );
      },
    );
  });

  describe('handleParticipantLeft', () => {
    it('deletes the room when the broadcaster leaves', async () => {
      const { service, repo, liveKit } = buildHarness();
      repo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'u1',
        state: StreamState.LIVE,
      });

      await service.handleParticipantLeft('s1', 'u1', 1);
      expect(liveKit.deleteRoom).toHaveBeenCalledWith('s1');
    });

    it('does not delete the room when a viewer leaves', async () => {
      const { service, repo, liveKit } = buildHarness();
      repo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'u1',
        state: StreamState.LIVE,
      });

      await service.handleParticipantLeft('s1', 'viewer-9', 1);
      expect(liveKit.deleteRoom).not.toHaveBeenCalled();
    });

    it('does nothing for an already-ENDED stream', async () => {
      const { service, repo, liveKit } = buildHarness();
      repo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'u1',
        state: StreamState.ENDED,
      });

      await service.handleParticipantLeft('s1', 'u1', 0);
      expect(liveKit.deleteRoom).not.toHaveBeenCalled();
    });
  });

  describe('recording: egress on go-live', () => {
    it('starts egress and marks PROCESSING for a RECORDED stream', async () => {
      const { service, repo, liveKit } = buildHarness();
      repo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'u1',
        state: StreamState.CREATED,
        recordable: Recordable.RECORDED,
      });

      await service.goLive('s1', owner);

      expect(liveKit.startRecordingEgress).toHaveBeenCalledWith('s1');
      expect(repo.update).toHaveBeenCalledWith(
        { id: 's1', recordingState: RecordingState.NONE },
        { recordingState: RecordingState.PROCESSING },
      );
    });

    it('does not start egress for an EPHEMERAL stream', async () => {
      const { service, repo, liveKit } = buildHarness();
      repo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'u1',
        state: StreamState.CREATED,
        recordable: Recordable.EPHEMERAL,
      });

      await service.goLive('s1', owner);

      expect(liveKit.startRecordingEgress).not.toHaveBeenCalled();
      expect(repo.update).not.toHaveBeenCalled();
    });

    it('still returns a publish token if egress fails to start', async () => {
      const { service, repo, liveKit } = buildHarness();
      liveKit.startRecordingEgress.mockRejectedValue(new Error('egress down'));
      repo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'u1',
        state: StreamState.CREATED,
        recordable: Recordable.RECORDED,
      });

      const result = await service.goLive('s1', owner);
      expect(result.token).toBe('pub-token');
    });
  });

  describe('recording: egress completion (webhook-driven)', () => {
    it('completeRecording publishes, guarded to PROCESSING rows', async () => {
      const { service, repo } = buildHarness();

      await service.completeRecording('s1', 'streams/recordings/s1.mp4');

      expect(repo.update).toHaveBeenCalledWith(
        { id: 's1', recordingState: RecordingState.PROCESSING },
        {
          recordingKey: 'streams/recordings/s1.mp4',
          recordingState: RecordingState.PUBLISHED,
        },
      );
    });

    it('failRecording marks FAILED, guarded to PROCESSING rows', async () => {
      const { service, repo } = buildHarness();

      await service.failRecording('s1');

      expect(repo.update).toHaveBeenCalledWith(
        { id: 's1', recordingState: RecordingState.PROCESSING },
        { recordingState: RecordingState.FAILED },
      );
    });
  });

  describe('recording: broadcaster lifecycle ops', () => {
    it('unpublish flips PUBLISHED -> UNPUBLISHED', async () => {
      const { service, repo } = buildHarness();
      repo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'u1',
        recordingState: RecordingState.PUBLISHED,
      });

      const result = await service.unpublishRecording('s1', owner);
      expect(result.recordingState).toBe(RecordingState.UNPUBLISHED);
    });

    it('unpublish rejects when not PUBLISHED', async () => {
      const { service, repo } = buildHarness();
      repo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'u1',
        recordingState: RecordingState.NONE,
      });

      await expect(service.unpublishRecording('s1', owner)).rejects.toThrow(
        ConflictException,
      );
    });

    it('delete removes the S3 object, nulls the key, marks DELETED', async () => {
      const { service, repo, fileUpload } = buildHarness();
      repo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'u1',
        recordingState: RecordingState.PUBLISHED,
        recordingKey: 'streams/recordings/s1.mp4',
      });

      const result = await service.deleteRecording('s1', owner);

      expect(fileUpload.remove).toHaveBeenCalledWith(
        'streams/recordings/s1.mp4',
      );
      expect(result.recordingKey).toBeNull();
      expect(result.recordingState).toBe(RecordingState.DELETED);
    });

    it('delete rejects a non-owner', async () => {
      const { service, repo } = buildHarness();
      repo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'someone-else',
        recordingState: RecordingState.PUBLISHED,
        recordingKey: 'k',
      });

      await expect(service.deleteRecording('s1', owner)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('delete rejects when there is no recording', async () => {
      const { service, repo } = buildHarness();
      repo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'u1',
        recordingState: RecordingState.NONE,
        recordingKey: null,
      });

      await expect(service.deleteRecording('s1', owner)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('recording: playback URL access control', () => {
    const base = {
      id: 's1',
      broadcasterId: 'u1',
      recordingKey: 'streams/recordings/s1.mp4',
    } as Stream;

    it('returns a presigned URL for a PUBLISHED recording to anyone', async () => {
      const { service } = buildHarness();
      const viewer = { id: 'someone' } as AuthenticatedUser;

      const url = await service.resolveRecordingUrl(
        { ...base, recordingState: RecordingState.PUBLISHED },
        viewer,
      );
      expect(url).toBe('https://signed.example/clip.mp4');
    });

    it('hides an UNPUBLISHED recording from a viewer but not the owner', async () => {
      const { service } = buildHarness();
      const stream = { ...base, recordingState: RecordingState.UNPUBLISHED };

      const viewer = { id: 'someone' } as AuthenticatedUser;
      expect(await service.resolveRecordingUrl(stream, viewer)).toBeNull();
      expect(await service.resolveRecordingUrl(stream, owner)).toBe(
        'https://signed.example/clip.mp4',
      );
    });

    it('returns null when there is no recording key', async () => {
      const { service } = buildHarness();
      const url = await service.resolveRecordingUrl(
        { ...base, recordingKey: null, recordingState: RecordingState.NONE },
        owner,
      );
      expect(url).toBeNull();
    });
  });

  describe('guarded (idempotent) transitions', () => {
    it('markLive only updates rows still in CREATED', async () => {
      const { service, repo } = buildHarness();
      const at = new Date('2026-06-12T00:00:00.000Z');

      await service.markLive('s1', at);

      expect(repo.update).toHaveBeenCalledWith(
        expect.objectContaining({ id: 's1', state: StreamState.CREATED }),
        expect.objectContaining({ state: StreamState.LIVE, startedAt: at }),
      );
    });

    it('markEnded sets endedAt and zeroes viewers, guarded to non-ENDED rows', async () => {
      const { service, repo } = buildHarness();
      const at = new Date('2026-06-12T01:00:00.000Z');

      await service.markEnded('s1', at);

      const [criteria, values] = repo.update.mock.calls[0] as [
        { id: string },
        Record<string, unknown>,
      ];
      expect(criteria.id).toBe('s1');
      expect(values).toEqual(
        expect.objectContaining({
          state: StreamState.ENDED,
          endedAt: at,
          currentViewers: 0,
        }),
      );
    });
  });
});
