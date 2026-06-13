import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { CHAT_MESSAGE_MAX_LENGTH } from '../entities/chat-message.entity';

export class PostMessageDto {
  @IsString({ message: 'Message body must be a string' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsNotEmpty({ message: 'Message body is required' })
  @MaxLength(CHAT_MESSAGE_MAX_LENGTH, {
    message: `Message must not exceed ${CHAT_MESSAGE_MAX_LENGTH} characters`,
  })
  body!: string;
}
