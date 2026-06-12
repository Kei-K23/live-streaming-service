# Real-Time Live Streaming (Facebook-Live-style) — Implementation Plan

## Context

The goal is to add **mobile, one-to-many live streaming** (like Facebook Live) to the existing
`live-streaming-service` modular-monolith backend. A `User` with creator rights broadcasts from their phone;
many logged-in users watch in near-real-time.

LiveKit (self-hosted) is the **media engine** — it ingests the broadcaster's camera/mic over WebRTC,
runs the SFU, and fans the stream out to viewers. It does **not** own any product state. Our NestJS
backend is the **control plane and system of record**: it owns the stream lifecycle, mints LiveKit
access tokens, authorizes who may broadcast/watch, exposes the live feed, and stays in sync with
reality via LiveKit webhooks.

The repo has **no streaming code today** — this is a greenfield domain module built on top of mature
plumbing (`User` entity, BullMQ, EventEmitter2, S3 `FileUploadService`, Joi env validation, JWT auth).
This plan covers only the **NestJS control-plane module**. Provisioning the LiveKit cluster itself
(SFU, TURN, Redis-for-LiveKit, future egress workers) is separate infrastructure, owned by devops,
out of scope here.

## Architecture: control plane vs media plane

```
 Mobile broadcaster ──WebRTC publish──┐
                                       ▼
                              ┌──────────────────┐        viewers ◄──WebRTC subscribe──┐
                              │  LiveKit SFU      │────────────────────────────────────┘
                              │  (self-hosted)    │
                              └──────────────────┘
                                  │         ▲
                       webhooks   │         │  server API (createRoom, mint tokens)
                       (signed)   ▼         │
                          ┌─────────────────────────┐
                          │  NestJS streaming module │  ← system of record (Postgres)
                          └─────────────────────────┘
```

- **Client → our API**: authenticated with the app JWT; receives a LiveKit token.
- **Client → LiveKit**: uses that token to publish/subscribe. We never proxy media.
- **LiveKit → our API**: signed webhooks that authoritatively flip stream state.

## v1 Scope (decisions locked during grilling)

| Area              | Decision                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| Topology          | **Pure one-to-many broadcast** — 1 publisher (creator), rest subscribe-only                    |
| LiveKit hosting   | **Self-hosted** (code identical to Cloud; only env vars differ) → **ADR**                      |
| Mobile ingest     | **WebRTC publish only** (LiveKit native SDK) — no RTMP ingress                                 |
| Stream lifecycle  | `CREATED → LIVE → ENDED`; backend pre-creates room at go-live                                  |
| State authority   | **Webhook-authoritative** — API go-live/end are intent; webhook confirms → **ADR**             |
| Token identity    | participant identity = `User.id`; room name = `Stream.id`; 10-min join TTL                     |
| Token grants      | creator `canPublish:true`; viewer `canPublish:false` (this _is_ "pure broadcast")              |
| Who may broadcast | `registrationStage === COMPLETED && !isBanned && isContentCreator === true`                    |
| Who may watch     | logged-in users only (no anonymous viewing in v1)                                              |
| Visibility        | `Stream.visibility: PUBLIC \| UNLISTED` (PUBLIC default; UNLISTED = link-only)                 |
| Recording / VOD   | **Live-only**; schema carries nullable `recordingKey` + `egress_ended` stub (no egress worker) |
| Chat / reactions  | **Ephemeral** via LiveKit data channel — no persistence/moderation in v1                       |
| Viewer count      | **Persisted** on `Stream` (`currentViewers`, `peakViewers`) from join/left webhooks            |
| Discovery         | live feed (`startedAt DESC`), single stream, "my streams"; no search/categories                |
| LiveKit wrapper   | lives **inside** the streaming module (domain-specific), not `common/`                         |

## Glossary → create `CONTEXT.md` (root) on execution

Pure-glossary, no implementation detail:

- **Stream** — a single broadcast in our system of record. Has a lifecycle (`CREATED → LIVE → ENDED`)
  and corresponds 1:1 to a LiveKit room. The unit of discovery, authorization, and (future) replay.
- **Broadcaster** — the one `User` who publishes media to a Stream. The Stream's creator. Must be a
  Content Creator. Exactly one per Stream (pure broadcast).
- **Viewer** — a logged-in `User` who subscribes to a Stream's media. Never publishes. Unbounded count.
- **Content Creator** — a `User` granted the right to broadcast (`isContentCreator`). Admin-granted.
- **Control plane** — our backend: stream lifecycle, tokens, authorization, discovery, state sync.
- **Media plane** — LiveKit: WebRTC ingest, SFU fan-out, the actual audio/video bytes.
- **Access token** — a short-lived LiveKit JWT we mint, distinct from the app's auth JWT; tells the
  SFU what a participant may do in one room.
- **Go-live** — the broadcaster's intent signal that creates the LiveKit room and yields a publish token.
  The Stream only becomes `LIVE` when the `room_started` webhook confirms it.

## ADRs → create under `docs/adr/` on execution

1. **`0001-self-host-livekit.md`** — Self-host LiveKit vs managed Cloud. Hard to reverse operationally
   (own SFU/TURN/Redis/egress), surprising to a reader, real trade-off (cost/control vs ops weight).
   Note: NestJS code is hosting-agnostic, so reversible at the code layer.
2. **`0002-webhook-authoritative-stream-state.md`** — Stream state is flipped by LiveKit webhooks, not
   by our own API calls. Non-obvious (why not trust the API call?); trade-off is eventual-consistency
   - idempotency complexity in exchange for surviving broadcaster network drops.

## Module structure (follows ARCHITECTURE.md §21 golden template)

```
src/modules/streaming/
├── dto/
│   ├── create-stream.dto.ts        title, optional thumbnail, visibility
│   └── filter-stream.dto.ts        extends PaginationFilterDto
├── entities/
│   └── stream.entity.ts            Stream extends BaseEntity (only entity in v1)
├── events/
│   └── stream.events.ts            room-started / room-finished / participant-joined / -left
├── listeners/
│   └── stream.listener.ts          @OnEvent handlers → update Stream row (mirrors log module)
├── services/
│   ├── stream.service.ts           lifecycle, feed, /mine, go-live & end intent, token orchestration
│   ├── livekit.service.ts          wraps livekit-server-sdk: AccessToken, RoomServiceClient, WebhookReceiver
│   └── stream-webhook.service.ts   verifies + dispatches webhook events idempotently → emits domain events
├── streaming.module.ts
└── index.ts                        barrel: StreamingModule, StreamService, Stream

src/api/v1/streaming/
├── stream.controller.ts            CRUD + feed + tokens + go-live/end (thin; calls StreamService)
└── livekit-webhook.controller.ts   @Public() + signature-verified + @SkipThrottle() + raw body
```

`StreamingModule`: `imports: [TypeOrmModule.forFeature([Stream]), UserModule]`,
`providers: [StreamService, LiveKitService, StreamWebhookService, StreamListener]`,
`controllers: [StreamController, LiveKitWebhookController]`, `exports: [StreamService]`.
Register in `app.module.ts` imports.

## `Stream` entity (`src/modules/streaming/entities/stream.entity.ts`)

Extends `BaseEntity` (UUID id, timestamps, soft delete). Table `streams`.

| Field            | Type                        | Notes                                                                                                                      |
| ---------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `title`          | varchar(255)                | required                                                                                                                   |
| `thumbnailKey`   | varchar, nullable           | S3 key; resolved via `@ResolvePresignedUrls('thumbnailKey')`                                                               |
| `state`          | enum `CREATED\|LIVE\|ENDED` | default `CREATED`, indexed                                                                                                 |
| `visibility`     | enum `PUBLIC\|UNLISTED`     | default `PUBLIC`, indexed                                                                                                  |
| `startedAt`      | timestamptz, nullable       | stamped by `room_started` webhook                                                                                          |
| `endedAt`        | timestamptz, nullable       | stamped by `room_finished` webhook (idempotent)                                                                            |
| `currentViewers` | int                         | default 0 (join/left webhooks)                                                                                             |
| `peakViewers`    | int                         | default 0                                                                                                                  |
| `recordingKey`   | varchar, nullable           | **VOD placeholder** — populated later by `egress_ended`                                                                    |
| `broadcaster`    | ManyToOne → `User`          | `@JoinColumn({ name: 'broadcaster_id' })`, `onDelete: 'CASCADE'` (mirrors existing `ActivityLog`/`RefreshToken` relations) |

Migration: `forge db migrate generate CreateStreamsTable`.

## Endpoints (all under `/api/v1/streaming`)

| Method | Path                         | Auth                                     | Purpose                                                                                     |
| ------ | ---------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------- |
| POST   | `/streams`                   | creator gate                             | Create a `Stream` (`CREATED`); optional thumbnail upload via `FileUploadService`            |
| POST   | `/streams/:id/go-live`       | owner + creator gate                     | Pre-create LiveKit room; mint publish token; return it. State stays `CREATED` until webhook |
| POST   | `/streams/:id/end`           | owner                                    | Intent to end (calls LiveKit `deleteRoom`); webhook confirms `ENDED`                        |
| POST   | `/streams/:id/publish-token` | owner + creator gate                     | Re-mint publish token (reconnect)                                                           |
| POST   | `/streams/:id/viewer-token`  | any logged-in user                       | Mint subscribe-only token (blocks banned users; UNLISTED needs the id)                      |
| GET    | `/streams`                   | any logged-in user                       | Live feed: `state=LIVE AND visibility=PUBLIC`, `startedAt DESC`, paginated                  |
| GET    | `/streams/mine`              | any logged-in user                       | Caller's own streams, all states (VOD library foundation)                                   |
| GET    | `/streams/:id`               | any logged-in user                       | Single stream metadata; `@ResolvePresignedUrls('thumbnailKey')`                             |
| POST   | `/streams/webhooks/livekit`  | `@Public()` + signed + `@SkipThrottle()` | LiveKit event receiver (raw body)                                                           |

**Creator gate** = a guard/service check `registrationStage === COMPLETED && !isBanned && isContentCreator`.
Reuse `@CheckOwnership()` (or an explicit `broadcaster_id === user.sub` check) for owner-only routes.

## Token minting (`LiveKitService`)

- `mintPublishToken(streamId, user)` → `AccessToken` with `VideoGrant { roomJoin, room: streamId, canPublish: true, canSubscribe: true }`, identity = `user.sub`, name/metadata = `fullName` + `profileImageUrl`, TTL 10m.
- `mintViewerToken(streamId, user)` → same but `canPublish: false`.
- `createRoom(streamId, opts)` / `deleteRoom(streamId)` via `RoomServiceClient`.
- Reads `LIVEKIT_URL` / `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` via `ConfigService` (pattern: `S3ClientUtils`).

## Webhook handling

- `StreamWebhookService` uses `WebhookReceiver.receive(rawBody, authHeader)` to verify signature.
- Maps events → emits EventEmitter2 domain events (mirrors `ActivityLogEvent`/`TwoFactorCodeRequestedEvent`):
  `room_started` → confirm `LIVE` + `startedAt`; `participant_joined`/`participant_left` → recompute
  `currentViewers`/`peakViewers`; `room_finished` → `ENDED` + `endedAt` + duration; `egress_ended` →
  set `recordingKey` (**stub now, active when VOD lands**).
- `StreamListener` handlers are **idempotent** (guard transitions; never overwrite a set `endedAt`).
- **`main.ts` change**: enable raw body so the webhook route can verify the signature — create the app
  with `NestFactory.create(AppModule, { rawBody: true, ... })` and read `req.rawBody` in the webhook
  controller. The controller takes the raw payload, **not** a validated DTO (the global
  `forbidNonWhitelisted` ValidationPipe would otherwise reject LiveKit's body).

## `User.isContentCreator` (in the existing `user` module — boundary respected)

- Add `@Column({ default: false }) isContentCreator: boolean;` (indexed) to `user.entity.ts`.
- Migration: `forge db migrate generate AddIsContentCreatorToUser`.
- Admin toggle endpoint (in `src/api/v1/admin/`): `PATCH /api/v1/admin/users/:id/content-creator`
  guarded by `@Roles('superadmin','admin')`, delegating to a `UserService` method. Audit-logged via
  `attachAuditLogMetadata` (existing pattern).
- Streaming module **reads** the flag through `UserService` — never touches the `User` repository directly.

## Env vars + dependencies

- Add to `src/common/config/env.validation.ts` (Joi): `LIVEKIT_URL`, `LIVEKIT_API_KEY`,
  `LIVEKIT_API_SECRET` (start `optional()` to match the AWS convention, or `required()` if streaming
  is always on). Add to `.env.example`.
- New dependency: `livekit-server-sdk` (official Node server SDK — `AccessToken`, `RoomServiceClient`, `WebhookReceiver`).

## Implementation order

1. Add `isContentCreator` to `User` + migration + admin toggle endpoint.
2. Add LiveKit env vars to Joi schema + `.env.example`; install `livekit-server-sdk`.
3. Scaffold `streaming` module (golden template): `Stream` entity + migration, DTOs, barrel, module, register in `app.module.ts`.
4. `LiveKitService` (token minting + room create/delete).
5. `StreamService` lifecycle (create, go-live, end, feed, /mine, single) + creator gate + ownership.
6. `stream.controller.ts` (thin) with all REST endpoints.
7. Webhook path: `main.ts` rawBody, `LiveKitWebhookController`, `StreamWebhookService`, events, idempotent `StreamListener`.
8. `CONTEXT.md` + the two ADRs.

## Roadmap (explicitly deferred — design leaves clean seams)

- **VOD / recording**: enable LiveKit egress worker + activate `egress_ended` → `recordingKey`; replay endpoints (schema already ready).
- **Persisted + moderatable chat & reactions**: new `stream-chat` module consuming `Stream` id + participant data; data channel becomes delivery, Postgres becomes record.
- **Guests / co-hosts**: promote/demote flow, re-issued tokens (token decision is already centralized in `LiveKitService`).
- **RTMP ingress** (OBS/desktop), **anonymous viewing** (public embeds), **search/categories**, **trending sort**.

## Verification

- **Unit**: `LiveKitService` mints tokens with correct grants (decode JWT, assert `canPublish` per role, room name, TTL); creator-gate logic; webhook idempotency (replay `room_finished` twice → single `endedAt`).
- **Integration (e2e)**: create stream → go-live returns publish token → simulate LiveKit `room_started` POST (signed) → `GET /streams` shows it `LIVE` → `viewer-token` for a second user → simulate `room_finished` → state `ENDED`, `endedAt` set. Banned/non-creator users rejected at the gate.
- **Manual end-to-end**: run a self-hosted LiveKit (docker) locally; point `LIVEKIT_URL`/keys at it; use a LiveKit example client (or Meet sample) with our minted tokens to publish from one device and subscribe from another; confirm webhooks hit `/api/v1/streaming/webhooks/livekit` and the DB transitions. Verify `forge db migrate run` applies both migrations cleanly.
