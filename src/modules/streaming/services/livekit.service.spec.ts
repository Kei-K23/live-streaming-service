import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthenticatedUser } from 'src/modules/auth/api';
import { LiveKitService } from './livekit.service';

interface DecodedToken {
  sub: string;
  name?: string;
  exp: number;
  video: { room: string; canPublish: boolean; canSubscribe: boolean };
}

function decodeJwt(jwt: string): DecodedToken {
  const [, payload] = jwt.split('.');
  return JSON.parse(
    Buffer.from(payload, 'base64url').toString('utf8'),
  ) as DecodedToken;
}

const CONFIG: Record<string, string> = {
  LIVEKIT_URL: 'ws://localhost:7880',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'secretsecretsecretsecretsecret',
};

function makeService(
  config: Record<string, string | undefined>,
): LiveKitService {
  const configService = {
    get: (key: string) => config[key],
  } as unknown as ConfigService;
  return new LiveKitService(configService);
}

const user = {
  id: 'user-123',
  fullName: 'Alice Broadcaster',
  profileImageUrl: 'avatars/alice.png',
  subjectType: 'USER',
} as unknown as AuthenticatedUser;

describe('LiveKitService', () => {
  describe('token minting', () => {
    const service = makeService(CONFIG);

    it('mints a publish token with canPublish true, correct room and identity', async () => {
      const jwt = await service.mintPublishToken('stream-1', user);
      const claims = decodeJwt(jwt);

      expect(claims.sub).toBe('user-123');
      expect(claims.video.room).toBe('stream-1');
      expect(claims.video.canPublish).toBe(true);
      expect(claims.video.canSubscribe).toBe(true);
    });

    it('mints a viewer token with canPublish false', async () => {
      const jwt = await service.mintViewerToken('stream-1', user);
      const claims = decodeJwt(jwt);

      expect(claims.video.room).toBe('stream-1');
      expect(claims.video.canPublish).toBe(false);
      expect(claims.video.canSubscribe).toBe(true);
    });

    it('mints tokens with a ~10 minute TTL', async () => {
      const jwt = await service.mintPublishToken('stream-1', user);
      const claims = decodeJwt(jwt);

      const ttl = claims.exp - Math.floor(Date.now() / 1000);
      expect(ttl).toBeGreaterThan(540);
      expect(ttl).toBeLessThanOrEqual(600);
    });
  });

  describe('fail-fast when unconfigured', () => {
    const service = makeService({});

    it('rejects token minting with ServiceUnavailableException', async () => {
      await expect(service.mintPublishToken('stream-1', user)).rejects.toThrow(
        ServiceUnavailableException,
      );
    });

    it('throws when reading the client URL', () => {
      expect(() => service.getClientUrl()).toThrow(ServiceUnavailableException);
    });
  });
});
