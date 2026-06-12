import {
  Controller,
  Headers,
  HttpCode,
  Post,
  RawBodyRequest,
  Req,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from 'src/modules/auth/api';
import { StreamWebhookService } from 'src/modules/streaming/api';

@Controller({ path: 'streaming/webhooks', version: '1' })
export class LiveKitWebhookController {
  constructor(private readonly streamWebhookService: StreamWebhookService) {}

  // Public (no app JWT) + signature-verified inside the service.
  // Skips throttling and reads the raw body (rawBody: true in main.ts) so the
  // LiveKit signature can be verified against the exact bytes.
  @Post('livekit')
  @Public()
  @SkipThrottle()
  @HttpCode(200)
  async handle(
    @Req() req: RawBodyRequest<Request>,
    @Headers('authorization') authHeader?: string,
  ) {
    const rawBody = req.rawBody?.toString('utf8') ?? '';
    await this.streamWebhookService.handle(rawBody, authHeader);
    return { received: true };
  }
}
