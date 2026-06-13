import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ReactionType } from '../entities/stream-reaction-count.entity';

// Upper bound on a single batched delta — taps are accumulated client-side and
// flushed every ~1-2s, so a legitimate delta is small. Caps spammed inflation.
export const MAX_REACTION_DELTA = 50;

export class ApplyReactionDto {
  @IsEnum(ReactionType, {
    message: 'Reaction type must be one of HEART, LIKE, LAUGH, WOW, CLAP',
  })
  type!: ReactionType;

  // Number of reactions accumulated since the last flush (defaults to 1).
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Count must be an integer' })
  @Min(1, { message: 'Count must be at least 1' })
  @Max(MAX_REACTION_DELTA, {
    message: `Count must not exceed ${MAX_REACTION_DELTA} per request`,
  })
  count: number = 1;
}
