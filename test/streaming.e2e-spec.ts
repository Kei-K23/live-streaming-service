import {
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as request from 'supertest';
import { Repository } from 'typeorm';
import { AppModule } from '../src/app.module';
import { LiveKitService } from 'src/modules/streaming/services/livekit.service';
import { Stream } from 'src/modules/streaming';
import { User, UserRegistrationStage } from 'src/modules/user';

// Bypass LiveKit entirely: no network, deterministic tokens, and webhook
// "verification" simply parses the JSON body the test posts.
const liveKitMock = {
  mintPublishToken: jest.fn().mockResolvedValue('publish-token'),
  mintViewerToken: jest.fn().mockResolvedValue('viewer-token'),
  createRoom: jest.fn().mockResolvedValue(undefined),
  deleteRoom: jest.fn().mockResolvedValue(undefined),
  getClientUrl: jest.fn().mockReturnValue('ws://livekit.test'),
  receiveWebhook: jest.fn((body: string) => JSON.parse(body)),
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let phoneCounter = 0;

describe('Streaming (e2e)', () => {
  let app: INestApplication;
  let userRepo: Repository<User>;
  let streamRepo: Repository<Stream>;

  let creatorId: string;
  let creatorToken: string;
  let viewerToken: string; // a completed, non-banned, non-creator user
  let bannedToken: string;

  let streamId: string;

  const base = () => '/api/v1/streaming';
  const bearer = (t: string) => ['Authorization', `Bearer ${t}`] as const;

  async function seedUser(
    overrides: Partial<User>,
  ): Promise<{ id: string; token: string }> {
    const saved = await userRepo.save(
      userRepo.create({
        phone: `+1${Date.now()}${phoneCounter++}`,
        fullName: 'E2E User',
        registrationStage: UserRegistrationStage.COMPLETED,
        isBanned: false,
        isContentCreator: false,
        ...overrides,
      }),
    );
    const token = app
      .get(JwtService)
      .sign({ sub: saved.id, subjectType: 'USER', userId: saved.id });
    return { id: saved.id, token };
  }

  // Poll the single-stream endpoint until the predicate holds (webhook
  // listeners update the row asynchronously).
  async function waitForStream(
    id: string,
    predicate: (s: { state: string; currentViewers: number }) => boolean,
  ) {
    for (let i = 0; i < 40; i++) {
      const res = await request(app.getHttpServer())
        .get(`${base()}/streams/${id}`)
        .set(...bearer(creatorToken));
      if (res.status === 200 && predicate(res.body.data)) return res.body.data;
      await sleep(50);
    }
    throw new Error('Timed out waiting for stream state');
  }

  function postWebhook(payload: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post(`${base()}/webhooks/livekit`)
      .set('Authorization', 'Bearer livekit-signature')
      .send(payload);
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(LiveKitService)
      .useValue(liveKitMock)
      .compile();

    app = moduleFixture.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    userRepo = app.get(getRepositoryToken(User));
    streamRepo = app.get(getRepositoryToken(Stream));

    const creator = await seedUser({
      fullName: 'E2E Creator',
      isContentCreator: true,
    });
    creatorId = creator.id;
    creatorToken = creator.token;

    viewerToken = (await seedUser({ fullName: 'E2E Viewer' })).token;
    bannedToken = (await seedUser({ isBanned: true })).token;
  });

  afterAll(async () => {
    if (creatorId) {
      await streamRepo.delete({ broadcasterId: creatorId });
    }
    // Remove all e2e users (hard delete) created in this run.
    await userRepo
      .createQueryBuilder()
      .delete()
      .where('fullName IN (:...names)', {
        names: ['E2E Creator', 'E2E Viewer', 'E2E User'],
      })
      .execute();
    await app.close();
  });

  it('creates a stream in CREATED state', async () => {
    const res = await request(app.getHttpServer())
      .post(`${base()}/streams`)
      .set(...bearer(creatorToken))
      .send({ title: 'My first broadcast', visibility: 'PUBLIC' })
      .expect(201);

    expect(res.body.data.state).toBe('CREATED');
    expect(res.body.data.broadcasterId).toBe(creatorId);
    streamId = res.body.data.id;
  });

  it('go-live returns a publish token but leaves state CREATED', async () => {
    const res = await request(app.getHttpServer())
      .post(`${base()}/streams/${streamId}/go-live`)
      .set(...bearer(creatorToken))
      .expect(200);

    expect(res.body.data).toEqual({
      token: 'publish-token',
      url: 'ws://livekit.test',
      room: streamId,
    });
    expect(liveKitMock.createRoom).toHaveBeenCalledWith(streamId);

    const single = await request(app.getHttpServer())
      .get(`${base()}/streams/${streamId}`)
      .set(...bearer(creatorToken))
      .expect(200);
    expect(single.body.data.state).toBe('CREATED');
  });

  it('room_started webhook flips the stream to LIVE', async () => {
    await postWebhook({
      event: 'room_started',
      room: { name: streamId, numParticipants: 1 },
      createdAt: Math.floor(Date.now() / 1000),
    }).expect(200);

    const stream = await waitForStream(streamId, (s) => s.state === 'LIVE');
    expect(stream.state).toBe('LIVE');
  });

  it('the live feed lists the now-LIVE public stream', async () => {
    const res = await request(app.getHttpServer())
      .get(`${base()}/streams`)
      .set(...bearer(viewerToken))
      .expect(200);

    const ids = (res.body.data as Array<{ id: string }>).map((s) => s.id);
    expect(ids).toContain(streamId);
  });

  it('mints a viewer token for a second logged-in user', async () => {
    const res = await request(app.getHttpServer())
      .post(`${base()}/streams/${streamId}/viewer-token`)
      .set(...bearer(viewerToken))
      .expect(200);

    expect(res.body.data.token).toBe('viewer-token');
  });

  it('participant_joined updates the viewer count (broadcaster excluded)', async () => {
    await postWebhook({
      event: 'participant_joined',
      room: { name: streamId, numParticipants: 2 },
      participant: { identity: 'some-viewer' },
      createdAt: Math.floor(Date.now() / 1000),
    }).expect(200);

    const stream = await waitForStream(streamId, (s) => s.currentViewers === 1);
    expect(stream.currentViewers).toBe(1);
  });

  it('room_finished webhook flips the stream to ENDED', async () => {
    await postWebhook({
      event: 'room_finished',
      room: { name: streamId, numParticipants: 0 },
      createdAt: Math.floor(Date.now() / 1000),
    }).expect(200);

    const stream = await waitForStream(streamId, (s) => s.state === 'ENDED');
    expect(stream.state).toBe('ENDED');

    const persisted = await streamRepo.findOne({ where: { id: streamId } });
    expect(persisted?.endedAt).toBeTruthy();
  });

  it('rejects a non-content-creator from creating a stream', async () => {
    await request(app.getHttpServer())
      .post(`${base()}/streams`)
      .set(...bearer(viewerToken))
      .send({ title: 'Should fail', visibility: 'PUBLIC' })
      .expect(403);
  });

  it('rejects a banned user from streaming routes', async () => {
    await request(app.getHttpServer())
      .get(`${base()}/streams`)
      .set(...bearer(bannedToken))
      .expect(403);
  });
});
