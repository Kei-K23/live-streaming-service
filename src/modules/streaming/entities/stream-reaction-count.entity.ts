import { BaseEntity } from 'src/common/entities/base.entity';
import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  Relation,
} from 'typeorm';
import { Stream } from './stream.entity';

export const ReactionType = {
  HEART: 'HEART',
  LIKE: 'LIKE',
  LAUGH: 'LAUGH',
  WOW: 'WOW',
  CLAP: 'CLAP',
} as const;

export type ReactionType = (typeof ReactionType)[keyof typeof ReactionType];

/**
 * An aggregate, per-type reaction counter for a Stream. Individual reactions
 * are never persisted — only the running total per type. One row per
 * (streamId, type); incremented atomically and upserted on first use.
 */
@Entity('stream_reaction_counts')
@Index(['streamId', 'type'], { unique: true })
export class StreamReactionCount extends BaseEntity {
  @Column()
  streamId!: string;

  @ManyToOne(() => Stream, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'streamId' })
  stream!: Relation<Stream>;

  @Column({ type: 'enum', enum: ReactionType })
  type!: ReactionType;

  @Column({ type: 'int', default: 0 })
  count!: number;
}
