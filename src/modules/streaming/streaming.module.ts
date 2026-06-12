import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserModule } from 'src/modules/user';
import { StreamController } from 'src/api/v1/streaming/stream.controller';
import { LiveKitWebhookController } from 'src/api/v1/streaming/livekit-webhook.controller';
import { Stream } from './entities/stream.entity';
import { StreamAccessGuard } from './guards/stream-access.guard';
import { StreamListener } from './listeners/stream.listener';
import { LiveKitService } from './services/livekit.service';
import { StreamService } from './services/stream.service';
import { StreamWebhookService } from './services/stream-webhook.service';

@Module({
  imports: [TypeOrmModule.forFeature([Stream]), UserModule],
  providers: [
    StreamService,
    LiveKitService,
    StreamWebhookService,
    StreamListener,
    StreamAccessGuard,
  ],
  controllers: [StreamController, LiveKitWebhookController],
  exports: [StreamService],
})
export class StreamingModule {}
