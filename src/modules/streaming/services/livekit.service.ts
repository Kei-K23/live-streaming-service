import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AccessToken,
  DataPacket_Kind,
  RoomServiceClient,
  WebhookReceiver,
} from 'livekit-server-sdk';
import type { VideoGrant, WebhookEvent } from 'livekit-server-sdk';
import { AuthenticatedUser } from 'src/modules/auth/api';
import { User } from 'src/modules/user';
import { RealtimeEnvelope } from '../events/realtime.events';

// Join validity of a minted token. The media session persists beyond this once
// connected; reconnect after a drop re-mints via POST /publish-token.
const TOKEN_TTL = '10m';

// Backstop: an empty room (no broadcaster, no viewers) is reaped after this
// many seconds. The primary end trigger is the broadcaster-left handler.
const DEFAULT_EMPTY_TIMEOUT_SECONDS = 300;

@Injectable()
export class LiveKitService {
  private readonly logger = new Logger(LiveKitService.name);

  private readonly url?: string;
  private readonly apiKey?: string;
  private readonly apiSecret?: string;

  private roomClient?: RoomServiceClient;
  private webhookReceiver?: WebhookReceiver;

  constructor(private readonly configService: ConfigService) {
    this.url = this.configService.get<string>('LIVEKIT_URL');
    this.apiKey = this.configService.get<string>('LIVEKIT_API_KEY');
    this.apiSecret = this.configService.get<string>('LIVEKIT_API_SECRET');
  }

  /** The URL clients use to connect (ws:// or wss://). */
  getClientUrl(): string {
    return this.credentials().url;
  }

  async mintPublishToken(
    streamId: string,
    user: AuthenticatedUser,
  ): Promise<string> {
    return this.mintToken(streamId, user, true);
  }

  async mintViewerToken(
    streamId: string,
    user: AuthenticatedUser,
  ): Promise<string> {
    return this.mintToken(streamId, user, false);
  }

  async createRoom(
    streamId: string,
    opts?: { emptyTimeout?: number },
  ): Promise<void> {
    await this.getRoomClient().createRoom({
      name: streamId,
      emptyTimeout: opts?.emptyTimeout ?? DEFAULT_EMPTY_TIMEOUT_SECONDS,
    });
  }

  async deleteRoom(streamId: string): Promise<void> {
    await this.getRoomClient().deleteRoom(streamId);
  }

  /** Verifies the LiveKit signature (JWT in the Authorization header). */
  async receiveWebhook(
    body: string,
    authHeader?: string,
  ): Promise<WebhookEvent> {
    return this.getWebhookReceiver().receive(body, authHeader);
  }

  /**
   * Fan an envelope out to everyone in a room over the data channel (RELIABLE).
   * The room name is the Stream id. Delivery is best-effort: a failure here
   * never fails the originating write (the row is already persisted), so
   * callers log-and-swallow rather than propagate.
   */
  async publishToRoom(
    streamId: string,
    envelope: RealtimeEnvelope,
  ): Promise<void> {
    const data = new TextEncoder().encode(JSON.stringify(envelope));
    await this.getRoomClient().sendData(
      streamId,
      data,
      DataPacket_Kind.RELIABLE,
      {},
    );
  }

  // ─── internals ────────────────────────────────────────────────────────────

  private async mintToken(
    streamId: string,
    user: AuthenticatedUser,
    canPublish: boolean,
  ): Promise<string> {
    const { apiKey, apiSecret } = this.credentials();
    const appUser = user as User;

    const at = new AccessToken(apiKey, apiSecret, {
      identity: user.id,
      name: appUser.fullName,
      metadata: JSON.stringify({
        fullName: appUser.fullName ?? null,
        profileImageUrl: appUser.profileImageUrl ?? null,
      }),
      ttl: TOKEN_TTL,
    });

    const grant: VideoGrant = {
      roomJoin: true,
      room: streamId,
      canPublish,
      canSubscribe: true,
    };
    at.addGrant(grant);

    return at.toJwt();
  }

  private credentials(): { url: string; apiKey: string; apiSecret: string } {
    if (!this.url || !this.apiKey || !this.apiSecret) {
      throw new ServiceUnavailableException(
        'LiveKit is not configured. Set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET.',
      );
    }
    return { url: this.url, apiKey: this.apiKey, apiSecret: this.apiSecret };
  }

  private getRoomClient(): RoomServiceClient {
    if (!this.roomClient) {
      const { url, apiKey, apiSecret } = this.credentials();
      this.roomClient = new RoomServiceClient(
        this.toHttpUrl(url),
        apiKey,
        apiSecret,
      );
    }
    return this.roomClient;
  }

  private getWebhookReceiver(): WebhookReceiver {
    if (!this.webhookReceiver) {
      const { apiKey, apiSecret } = this.credentials();
      this.webhookReceiver = new WebhookReceiver(apiKey, apiSecret);
    }
    return this.webhookReceiver;
  }

  // RoomServiceClient talks to LiveKit's HTTP API; clients connect over ws(s).
  private toHttpUrl(url: string): string {
    return url.replace(/^ws:\/\//, 'http://').replace(/^wss:\/\//, 'https://');
  }
}
