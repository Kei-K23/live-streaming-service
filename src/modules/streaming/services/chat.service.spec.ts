import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { AuthenticatedUser } from 'src/modules/auth/api';
import { ChatMessage } from '../entities/chat-message.entity';
import { Stream, StreamState } from '../entities/stream.entity';
import { RealtimeKind } from '../events/realtime.events';
import { ChatService } from './chat.service';
import { LiveKitService } from './livekit.service';

const sender = {
  id: 'u1',
  subjectType: 'USER',
} as unknown as AuthenticatedUser;

function buildHarness() {
  const qb = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue([]),
  };
  const messageRepo = {
    create: jest.fn((x: Partial<ChatMessage>) => x),
    save: jest.fn((x: Partial<ChatMessage>) =>
      Promise.resolve({
        id: 'm1',
        createdAt: new Date('2026-06-13T00:00:00.000Z'),
        ...x,
      }),
    ),
    findOne: jest.fn(),
    softRemove: jest.fn().mockResolvedValue(undefined),
    createQueryBuilder: jest.fn(() => qb),
  };
  const streamRepo = { findOne: jest.fn() };
  const liveKit = { publishToRoom: jest.fn().mockResolvedValue(undefined) };
  const service = new ChatService(
    messageRepo as unknown as Repository<ChatMessage>,
    streamRepo as unknown as Repository<Stream>,
    liveKit as unknown as LiveKitService,
  );
  return { service, messageRepo, streamRepo, liveKit, qb };
}

describe('ChatService', () => {
  describe('postMessage', () => {
    it('persists then fans out a chat.message envelope on a LIVE stream', async () => {
      const { service, streamRepo, liveKit } = buildHarness();
      streamRepo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'someone-else',
        state: StreamState.LIVE,
      });

      const view = await service.postMessage('s1', sender, 'hello');

      expect(view).toEqual(
        expect.objectContaining({
          id: 'm1',
          senderId: 'u1',
          body: 'hello',
          isBroadcaster: false,
        }),
      );
      expect(liveKit.publishToRoom).toHaveBeenCalledWith(
        's1',
        expect.objectContaining({ kind: RealtimeKind.CHAT_MESSAGE, id: 'm1' }),
      );
    });

    it('marks the broadcaster role when the sender owns the stream', async () => {
      const { service, streamRepo } = buildHarness();
      streamRepo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'u1',
        state: StreamState.LIVE,
      });

      const view = await service.postMessage('s1', sender, 'hi from streamer');
      expect(view.isBroadcaster).toBe(true);
    });

    it('rejects posting to a non-LIVE stream', async () => {
      const { service, streamRepo, liveKit } = buildHarness();
      streamRepo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'u1',
        state: StreamState.CREATED,
      });

      await expect(service.postMessage('s1', sender, 'hi')).rejects.toThrow(
        ConflictException,
      );
      expect(liveKit.publishToRoom).not.toHaveBeenCalled();
    });
  });

  describe('getMessages', () => {
    it('applies the keyset cursor and returns nextCursor only when the page is full', async () => {
      const { service, streamRepo, messageRepo, qb } = buildHarness();
      streamRepo.findOne.mockResolvedValue({ id: 's1', broadcasterId: 'u1' });
      const rows = Array.from({ length: 2 }, (_, i) => ({
        id: `m${i}`,
        streamId: 's1',
        senderId: 'u1',
        body: `b${i}`,
        createdAt: new Date(`2026-06-13T00:0${i}:00.000Z`),
      }));
      qb.getMany.mockResolvedValue(rows);

      const result = await service.getMessages('s1', {
        cursor: '2026-06-13T01:00:00.000Z',
        limit: 2,
      });

      expect(qb.andWhere).toHaveBeenCalledWith('message.createdAt < :cursor', {
        cursor: '2026-06-13T01:00:00.000Z',
      });
      expect(result.items).toHaveLength(2);
      expect(result.nextCursor).toBe('2026-06-13T00:01:00.000Z');
      expect(messageRepo.createQueryBuilder).toHaveBeenCalled();
    });

    it('returns a null cursor on a partial (final) page', async () => {
      const { service, streamRepo, qb } = buildHarness();
      streamRepo.findOne.mockResolvedValue({ id: 's1', broadcasterId: 'u1' });
      qb.getMany.mockResolvedValue([
        {
          id: 'm0',
          streamId: 's1',
          senderId: 'u1',
          body: 'b',
          createdAt: new Date('2026-06-13T00:00:00.000Z'),
        },
      ]);

      const result = await service.getMessages('s1', { limit: 50 });
      expect(result.nextCursor).toBeNull();
    });
  });

  describe('deleteMessage', () => {
    it('soft-removes and fans out a tombstone for the broadcaster', async () => {
      const { service, streamRepo, messageRepo, liveKit } = buildHarness();
      streamRepo.findOne.mockResolvedValue({ id: 's1', broadcasterId: 'u1' });
      messageRepo.findOne.mockResolvedValue({ id: 'm1', streamId: 's1' });

      await service.deleteMessage('s1', 'm1', sender);

      expect(messageRepo.softRemove).toHaveBeenCalled();
      expect(liveKit.publishToRoom).toHaveBeenCalledWith(
        's1',
        expect.objectContaining({
          kind: RealtimeKind.CHAT_MESSAGE_DELETED,
          messageId: 'm1',
        }),
      );
    });

    it('rejects a non-broadcaster', async () => {
      const { service, streamRepo, messageRepo } = buildHarness();
      streamRepo.findOne.mockResolvedValue({
        id: 's1',
        broadcasterId: 'someone-else',
      });

      await expect(service.deleteMessage('s1', 'm1', sender)).rejects.toThrow(
        ForbiddenException,
      );
      expect(messageRepo.softRemove).not.toHaveBeenCalled();
    });
  });
});
