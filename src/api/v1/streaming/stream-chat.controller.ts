import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthenticatedUser, CurrentUser } from 'src/modules/auth/api';
import {
  ApplyReactionDto,
  ChatService,
  ListMessagesDto,
  PostMessageDto,
  ReactionService,
  StreamAccessGuard,
} from 'src/modules/streaming/api';

/**
 * Chat & reactions for a live Stream. The class-level StreamAccessGuard enforces
 * the baseline (authenticated application USER, not banned); per-handler checks
 * (stream is LIVE, broadcaster-only delete) live in the services.
 */
@Controller({ path: 'streaming', version: '1' })
@UseGuards(StreamAccessGuard)
export class StreamChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly reactionService: ReactionService,
  ) {}

  @Post('streams/:id/messages')
  @Throttle({ default: { limit: 20, ttl: 10000 } })
  @HttpCode(201)
  async postMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: PostMessageDto,
  ) {
    return this.chatService.postMessage(id, user, dto.body);
  }

  @Get('streams/:id/messages')
  async getMessages(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query() query: ListMessagesDto,
  ) {
    return this.chatService.getMessages(id, query);
  }

  @Delete('streams/:id/messages/:messageId')
  @HttpCode(204)
  async deleteMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('messageId', new ParseUUIDPipe({ version: '4' })) messageId: string,
  ) {
    await this.chatService.deleteMessage(id, messageId, user);
  }

  @Post('streams/:id/reactions')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @HttpCode(200)
  async react(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ApplyReactionDto,
  ) {
    return this.reactionService.applyDelta(id, user, dto.type, dto.count);
  }

  @Get('streams/:id/reactions')
  async getReactions(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.reactionService.getCounts(id);
  }
}
