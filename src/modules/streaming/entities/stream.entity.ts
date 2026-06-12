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

export const StreamState = {
  CREATED: 'CREATED',
  LIVE: 'LIVE',
  ENDED: 'ENDED',
} as const;

export type StreamState = (typeof StreamState)[keyof typeof StreamState];

export const StreamVisibility = {
  PUBLIC: 'PUBLIC',
  UNLISTED: 'UNLISTED',
} as const;

export type StreamVisibility =
  (typeof StreamVisibility)[keyof typeof StreamVisibility];

@Entity('streams')
export class Stream extends BaseEntity {
  @Column()
  title!: string;

  // S3 key — resolved to a presigned URL via @ResolvePresignedUrls('thumbnailKey')
  @Column({ type: 'varchar', nullable: true })
  thumbnailKey?: string | null;

  @Index()
  @Column({ type: 'enum', enum: StreamState, default: StreamState.CREATED })
  state!: StreamState;

  @Index()
  @Column({
    type: 'enum',
    enum: StreamVisibility,
    default: StreamVisibility.PUBLIC,
  })
  visibility!: StreamVisibility;

  // Stamped by the room_started webhook (set once).
  @Column({ type: 'timestamptz', nullable: true })
  startedAt?: Date | null;

  // Stamped by the room_finished webhook (idempotent; never overwritten).
  @Column({ type: 'timestamptz', nullable: true })
  endedAt?: Date | null;

  // Derived from participant join/left webhooks: max(0, numParticipants - 1).
  @Column({ type: 'int', default: 0 })
  currentViewers!: number;

  @Column({ type: 'int', default: 0 })
  peakViewers!: number;

  // VOD placeholder — populated later by the egress_ended webhook (stub in v1).
  @Column({ type: 'varchar', nullable: true })
  recordingKey?: string | null;

  @Index()
  @Column()
  broadcasterId!: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'broadcasterId' })
  broadcaster!: Relation<User>;
}
