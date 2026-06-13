import { BaseEntity } from 'src/common/entities/base.entity';
import { User } from 'src/modules/user';
import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  Relation,
} from 'typeorm';
import { Stream } from './stream.entity';

// Mirrors the post-message DTO cap; enforced again at the column level.
export const CHAT_MESSAGE_MAX_LENGTH = 500;

/**
 * A text message posted into a Stream's chat by a Viewer or the Broadcaster.
 * Persisted individually and attached to the Stream. The author's role is
 * derived (senderId === stream.broadcasterId), never stored.
 */
@Entity('chat_messages')
// Keyset backlog: newest-first pagination scoped to a single stream.
@Index(['streamId', 'createdAt'])
export class ChatMessage extends BaseEntity {
  @Index()
  @Column()
  streamId!: string;

  @ManyToOne(() => Stream, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'streamId' })
  stream!: Relation<Stream>;

  @Index()
  @Column()
  senderId!: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'senderId' })
  sender!: Relation<User>;

  @Column({ type: 'varchar', length: CHAT_MESSAGE_MAX_LENGTH })
  body!: string;
}
