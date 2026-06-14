import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AccessToken,
  DataPacket_Kind,
  EgressClient,
  EncodedFileOutput,
  EncodedFileType,
  RoomServiceClient,
  S3Upload,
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

// S3 prefix for recorded MP4s. The key is deterministic from the Stream id, so
// the control plane knows it up front; the egress_ended webhook confirms it.
const RECORDING_PATH = 'streams/recordings';

/** The deterministic S3 key for a Stream's recording. */
export function recordingKeyFor(streamId: string): string {
  return `${RECORDING_PATH}/${streamId}.mp4`;
}

@Injectable()
export class LiveKitService {
  private readonly logger = new Logger(LiveKitService.name);

  private readonly url?: string;
  private readonly apiKey?: string;
  private readonly apiSecret?: string;

  private roomClient?: RoomServiceClient;
  private webhookReceiver?: WebhookReceiver;
  private egressClient?: EgressClient;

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

  /**
   * Start a RoomComposite egress that records the whole room to a single MP4 in
   * S3. The filepath is the deterministic recording key; the egress_ended
   * webhook confirms completion (or failure). The egress workers themselves are
   * devops-provisioned (ADR 0001).
   */
  async startRecordingEgress(streamId: string): Promise<void> {
    const fileOutput = new EncodedFileOutput({
      fileType: EncodedFileType.MP4,
      filepath: recordingKeyFor(streamId),
      output: { case: 's3', value: this.s3Upload() },
    });

    await this.getEgressClient().startRoomCompositeEgress(streamId, {
      file: fileOutput,
    });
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

  private getEgressClient(): EgressClient {
    if (!this.egressClient) {
      const { url, apiKey, apiSecret } = this.credentials();
      this.egressClient = new EgressClient(
        this.toHttpUrl(url),
        apiKey,
        apiSecret,
      );
    }
    return this.egressClient;
  }

  // Egress uploads directly to the same S3 bucket the app uses for other media.
  // The endpoint, however, must be reachable from the *egress* process, not the
  // app: in local dev the app reaches rustfs at localhost:9000 while a bridged
  // egress container needs host.docker.internal:9000. LIVEKIT_EGRESS_S3_ENDPOINT
  // overrides the app's AWS_ENDPOINT for that reason; leave it unset when egress
  // shares the app's network (host networking, or real S3).
  private s3Upload(): S3Upload {
    const cfg = this.configService;
    return new S3Upload({
      accessKey: cfg.get<string>('AWS_ACCESS_KEY_ID'),
      secret: cfg.get<string>('AWS_SECRET_ACCESS_KEY'),
      region: cfg.get<string>('AWS_REGION'),
      endpoint:
        cfg.get<string>('LIVEKIT_EGRESS_S3_ENDPOINT') ??
        cfg.get<string>('AWS_ENDPOINT'),
      bucket: cfg.get<string>('AWS_BUCKET_NAME'),
      forcePathStyle: true,
    });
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
