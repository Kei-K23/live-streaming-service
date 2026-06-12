import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { StreamVisibility } from '../entities/stream.entity';

export class CreateStreamDto {
  @IsString({ message: 'Title must be a string' })
  @IsNotEmpty({ message: 'Title is required' })
  @MaxLength(255, { message: 'Title must not exceed 255 characters' })
  title!: string;

  @IsOptional()
  @IsEnum(StreamVisibility, {
    message: 'Visibility must be either PUBLIC or UNLISTED',
  })
  visibility?: StreamVisibility;
}
