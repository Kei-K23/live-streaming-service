import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthenticatedUser } from 'src/modules/auth/api';
import { ChatMessage } from '../entities/chat-message.entity';
import { Stream, StreamState } from '../entities/stream.entity';
import { RealtimeKind } from '../events/realtime.events';
import { ListMessagesDto } from '../dto/list-messages.dto';
import { LiveKitService } from './livekit.service';

export interface ChatMessageView {
  id: string;
  streamId: string;
  senderId: string;
  isBroadcaster: boolean;
  body: string;
  createdAt: Date;
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    @InjectRepository(ChatMessage)
    private readonly messageRepository: Repository<ChatMessage>,
    @InjectRepository(Stream)
    private readonly streamRepository: Repository<Stream>,
    private readonly liveKitService: LiveKitService,
  ) {}

  /** Post a message into a LIVE stream's chat, then fan it out to the room. */
  async postMessage(
    streamId: string,
    user: AuthenticatedUser,
    body: string,
  ): Promise<ChatMessageView> {
    const stream = await this.requireLiveStream(streamId);

    const saved = await this.messageRepository.save(
      this.messageRepository.create({ streamId, senderId: user.id, body }),
    );

    const view = this.toView(saved, stream.broadcasterId);
    await this.fanOut(streamId, {
      kind: RealtimeKind.CHAT_MESSAGE,
      id: view.id,
      streamId: view.streamId,
      senderId: view.senderId,
      isBroadcaster: view.isBroadcaster,
      body: view.body,
      createdAt: view.createdAt.toISOString(),
    });

    return view;
  }

  /**
   * Newest-first backlog, keyset-paginated on createdAt. Soft-deleted messages
   * are excluded automatically (the entity has a DeleteDateColumn).
   */
  async getMessages(
    streamId: string,
    { cursor, limit }: ListMessagesDto,
  ): Promise<{ items: ChatMessageView[]; nextCursor: string | null }> {
    const stream = await this.streamRepository.findOne({
      where: { id: streamId },
    });
    if (!stream) {
      throw new NotFoundException(`Stream with ID '${streamId}' not found`);
    }

    const qb = this.messageRepository
      .createQueryBuilder('message')
      .where('message.streamId = :streamId', { streamId })
      .orderBy('message.createdAt', 'DESC')
      .addOrderBy('message.id', 'DESC')
      .take(limit);

    if (cursor) {
      qb.andWhere('message.createdAt < :cursor', { cursor });
    }

    const rows = await qb.getMany();
    const items = rows.map((row) => this.toView(row, stream.broadcasterId));
    const nextCursor =
      rows.length === limit
        ? rows[rows.length - 1].createdAt.toISOString()
        : null;

    return { items, nextCursor };
  }

  /** Soft-delete a message (broadcaster only) and fan out a tombstone. */
  async deleteMessage(
    streamId: string,
    messageId: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    const stream = await this.streamRepository.findOne({
      where: { id: streamId },
    });
    if (!stream) {
      throw new NotFoundException(`Stream with ID '${streamId}' not found`);
    }

    // v1 moderation: only the broadcaster may delete messages in their stream.
    // Admin-side moderation lives in the admin module (deferred).
    if (stream.broadcasterId !== user.id) {
      throw new ForbiddenException(
        'Only the broadcaster can delete messages in this stream',
      );
    }

    const message = await this.messageRepository.findOne({
      where: { id: messageId, streamId },
    });
    if (!message) {
      throw new NotFoundException(`Message with ID '${messageId}' not found`);
    }

    await this.messageRepository.softRemove(message);

    await this.fanOut(streamId, {
      kind: RealtimeKind.CHAT_MESSAGE_DELETED,
      streamId,
      messageId,
    });
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  private async requireLiveStream(streamId: string): Promise<Stream> {
    const stream = await this.streamRepository.findOne({
      where: { id: streamId },
    });
    if (!stream) {
      throw new NotFoundException(`Stream with ID '${streamId}' not found`);
    }
    if (stream.state !== StreamState.LIVE) {
      throw new ConflictException('Stream is not live');
    }
    return stream;
  }

  private toView(message: ChatMessage, broadcasterId: string): ChatMessageView {
    return {
      id: message.id,
      streamId: message.streamId,
      senderId: message.senderId,
      isBroadcaster: message.senderId === broadcasterId,
      body: message.body,
      createdAt: message.createdAt,
    };
  }

  private async fanOut(
    streamId: string,
    envelope: Parameters<LiveKitService['publishToRoom']>[1],
  ): Promise<void> {
    await this.liveKitService
      .publishToRoom(streamId, envelope)
      .catch((err: unknown) =>
        this.logger.warn(
          `data-channel fan-out for ${streamId} failed: ${String(err)}`,
        ),
      );
  }
}
