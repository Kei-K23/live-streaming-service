import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserModule } from 'src/modules/user';
import { StreamController } from 'src/api/v1/streaming/stream.controller';
import { StreamChatController } from 'src/api/v1/streaming/stream-chat.controller';
import { LiveKitWebhookController } from 'src/api/v1/streaming/livekit-webhook.controller';
import { ChatMessage } from './entities/chat-message.entity';
import { Stream } from './entities/stream.entity';
import { StreamReactionCount } from './entities/stream-reaction-count.entity';
import { StreamAccessGuard } from './guards/stream-access.guard';
import { StreamListener } from './listeners/stream.listener';
import { ChatService } from './services/chat.service';
import { LiveKitService } from './services/livekit.service';
import { ReactionService } from './services/reaction.service';
import { StreamService } from './services/stream.service';
import { StreamWebhookService } from './services/stream-webhook.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Stream, ChatMessage, StreamReactionCount]),
    UserModule,
  ],
  providers: [
    StreamService,
    ChatService,
    ReactionService,
    LiveKitService,
    StreamWebhookService,
    StreamListener,
    StreamAccessGuard,
  ],
  controllers: [
    StreamController,
    StreamChatController,
    LiveKitWebhookController,
  ],
  exports: [StreamService],
})
export class StreamingModule {}
