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

// The broadcaster's one-time-vs-rewatchable choice, fixed at creation and
// immutable once LIVE. EPHEMERAL streams are never recorded; RECORDED streams
// are captured by egress and become replayable.
export const Recordable = {
  EPHEMERAL: 'EPHEMERAL',
  RECORDED: 'RECORDED',
} as const;

export type Recordable = (typeof Recordable)[keyof typeof Recordable];

// Lifecycle of the stored recording, independent of the live `state`.
//   NONE        — ephemeral, or recorded but not yet ended (no artifact yet)
//   PROCESSING  — stream ENDED, egress finalizing (recordingKey not set yet)
//   PUBLISHED   — egress complete; watchable
//   UNPUBLISHED — broadcaster hid it (reversible)
//   FAILED      — egress failed/aborted; no replay
//   DELETED     — media removed (terminal); the Stream row survives
export const RecordingState = {
  NONE: 'NONE',
  PROCESSING: 'PROCESSING',
  PUBLISHED: 'PUBLISHED',
  UNPUBLISHED: 'UNPUBLISHED',
  FAILED: 'FAILED',
  DELETED: 'DELETED',
} as const;

export type RecordingState =
  (typeof RecordingState)[keyof typeof RecordingState];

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

  // The broadcaster's one-time-vs-rewatchable choice (set at creation).
  @Column({ type: 'enum', enum: Recordable, default: Recordable.EPHEMERAL })
  recordable!: Recordable;

  // Lifecycle of the stored recording; indexed for the replays feed.
  @Index()
  @Column({
    type: 'enum',
    enum: RecordingState,
    default: RecordingState.NONE,
  })
  recordingState!: RecordingState;

  // S3 key of the recorded MP4 — set by the egress_ended webhook on completion.
  @Column({ type: 'varchar', nullable: true })
  recordingKey?: string | null;

  @Index()
  @Column()
  broadcasterId!: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'broadcasterId' })
  broadcaster!: Relation<User>;
}
