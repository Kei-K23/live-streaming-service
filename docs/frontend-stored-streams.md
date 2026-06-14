# Frontend Integration — Stored Streams (Replays / VOD)

How a client lets a broadcaster record a stream, and lets viewers rewatch it
afterwards.

The model in one sentence: a **Recorded** stream is captured by the media plane
while it's live; once it ends and processing finishes, it becomes a **published
replay** — a plain MP4 you play from a presigned URL, with **no LiveKit token and
no room connection**. (See [ADR 0004](adr/0004-replays-via-egress-recording-on-stream.md)
and the [egress runbook](runbooks/livekit-egress.md).)

Two independent lifecycles live on one Stream:

- `state` — the **live** lifecycle: `CREATED → LIVE → ENDED` (terminal).
- `recordingState` — the **replay** lifecycle, only meaningful for a Recorded
  stream: `NONE → PROCESSING → PUBLISHED ⇄ UNPUBLISHED`, plus `FAILED` and
  `DELETED`.

So replay is **not** the live path. Live viewing uses a LiveKit viewer token
(see the chat/reactions guide). Replay is just an HTML5 `<video>` pointed at
`recordingUrl`.

---

## 1. Prerequisites

- An **app JWT** (`/api/v1/auth/...`) sent as `Authorization: Bearer <jwt>` on
  every call below.
- Creating a stream requires a **Content Creator** account; recording-management
  actions (publish/unpublish/delete) require you to be **the broadcaster** of
  that stream. Watching a published replay requires only a logged-in,
  non-banned user.

---

## 2. Response envelope

Every response is wrapped:

```jsonc
{
  "success": true,
  "statusCode": 200,
  "message": "Data retrieved successfully",
  "data": { /* the payload shown below */ },
  "meta": { "total": 42, "page": 1, "limit": 10, "totalPages": 5 }, // lists only
  "apiVersion": "v1",
  "timestamp": "2026-06-14T09:00:00.000Z"
}
```

For list endpoints, `data` is the array and `meta` carries pagination. Errors are
`{ success: false, statusCode, message, error, details? }`. Payload shapes below
are the contents of `data`.

---

## 3. REST API reference

Base: `/api/v1/streaming`. All require `Authorization: Bearer <app-jwt>`.

### Create a stream (choose recordable)
```
POST /streams              (multipart if sending a thumbnail)
Body: { "title": "My show", "visibility": "PUBLIC", "recordable": "RECORDED" }
→ 201 Stream
```
- `recordable`: `"EPHEMERAL"` (default, one-time, never replayable) or
  `"RECORDED"`. **Immutable once the stream goes live** — surface it as a choice
  at creation time.

### Go live
```
POST /streams/:id/go-live
→ 200 { token, url, room }
```
For a `RECORDED` stream the backend starts egress here and moves
`recordingState` to `PROCESSING`. Nothing extra for the client to do — connect
with the publish token as usual.

### Browse published replays (public feed)
```
GET /streams/replays?page=1&limit=10
→ 200 Stream[]   (+ meta pagination)
```
Returns `ENDED` + `recordingState=PUBLISHED` + `PUBLIC` streams, newest-ended
first. `thumbnailKey` is returned as a ready-to-use presigned URL. **Note:** the
feed does *not* include `recordingUrl` — fetch the detail endpoint to get a
playback URL when the user opens one.

### Get stream detail (includes playback URL)
```
GET /streams/:id
→ 200 StreamDetail
```
`recordingUrl` is a short-lived presigned MP4 URL, present only when the caller
may watch:
- `PUBLISHED` → any logged-in user
- `UNPUBLISHED` → the broadcaster only
- otherwise (`NONE`/`PROCESSING`/`FAILED`/`DELETED`) → `null`

### Manage the recording (broadcaster only)
```
POST   /streams/:id/recording/unpublish   → 200 Stream   (PUBLISHED → UNPUBLISHED)
POST   /streams/:id/recording/publish     → 200 Stream   (UNPUBLISHED → PUBLISHED)
DELETE /streams/:id/recording             → 200 Stream   (media deleted; state DELETED)
```
- Guarded: unpublish requires `PUBLISHED`, publish requires `UNPUBLISHED`, delete
  requires an existing recording — otherwise `409 Conflict`.
- Delete is **permanent** (the MP4 is removed); the stream row, chat history, and
  reaction counts survive. Confirm destructively in the UI.

### My streams (library, all states)
```
GET /streams/mine?page=1&limit=10
→ 200 Stream[]   (+ meta)
```
Use this for a creator's "my recordings" view — it includes every state, so you
can show `PROCESSING`, `FAILED`, and `UNPUBLISHED` items the public feed hides.

---

## 4. TypeScript contracts

Mirror these exactly — they are the wire contract.

```ts
export type Recordable = 'EPHEMERAL' | 'RECORDED';

export type RecordingState =
  | 'NONE'        // ephemeral, or recorded but not yet ended
  | 'PROCESSING'  // ended; egress finalizing the MP4
  | 'PUBLISHED'   // watchable
  | 'UNPUBLISHED' // hidden by the broadcaster (reversible)
  | 'FAILED'      // egress failed/aborted; no replay
  | 'DELETED';    // media permanently removed

export type StreamState = 'CREATED' | 'LIVE' | 'ENDED';
export type StreamVisibility = 'PUBLIC' | 'UNLISTED';

export interface Stream {
  id: string;
  title: string;
  thumbnailKey: string | null;   // presigned URL on read responses
  state: StreamState;
  visibility: StreamVisibility;
  recordable: Recordable;
  recordingState: RecordingState;
  startedAt: string | null;
  endedAt: string | null;
  currentViewers: number;
  peakViewers: number;
  broadcasterId: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReactionCounts {
  HEART: number; LIKE: number; LAUGH: number; WOW: number; CLAP: number;
}

// GET /streams/:id
export interface StreamDetail extends Stream {
  reactionCounts: ReactionCounts;
  recordingUrl: string | null;   // presigned MP4; null if not watchable by caller
}
```

---

## 5. Broadcaster flow

1. **Create** with the recordable choice:
   ```ts
   await api.post('/streaming/streams', { title, visibility, recordable: 'RECORDED' });
   ```
   Present this as a clear toggle, e.g. *"Save a replay of this stream"* (on =
   `RECORDED`, off = `EPHEMERAL`). Make it read-only once live.
2. **Go live** with the returned publish token (unchanged from today). Recording
   starts automatically server-side; you can show a "● REC" indicator by reading
   `recordingState === 'PROCESSING'` once live.
3. **End** the stream as usual. `recordingState` stays `PROCESSING` while egress
   finalizes and uploads.
4. **Wait for processing → published.** Poll `GET /streams/:id` (or `/mine`)
   until `recordingState` is `PUBLISHED` (success) or `FAILED`. There's no push
   signal to the client; a few polls a minute on the creator's library screen is
   plenty.
5. **Manage** the replay: offer Unpublish / Publish / Delete mapped to the three
   endpoints above, gated on the current `recordingState`.

## 6. Viewer flow

1. **Browse** `GET /streams/replays` and render cards from the `Stream[]`
   (use `thumbnailKey` as the image src, `title`, `endedAt`).
2. **Open** a replay → `GET /streams/:id`, read `recordingUrl`.
3. **Play** it — no LiveKit, just video:
   ```tsx
   <video src={detail.recordingUrl!} controls playsInline />
   ```
4. **Handle URL expiry.** `recordingUrl` is presigned and expires (~1 hour). For
   long sessions, re-fetch `GET /streams/:id` to mint a fresh URL if playback
   errors or the user returns later. Don't cache it long-term.

## 7. Rendering by recordingState

| `recordingState` | Public feed? | `recordingUrl` | Suggested UI |
|------------------|--------------|----------------|--------------|
| `NONE`           | no           | `null`         | nothing (ephemeral, or still live) |
| `PROCESSING`     | no           | `null`         | "Processing replay…" spinner (owner view) |
| `PUBLISHED`      | yes          | URL            | Play button / `<video>` |
| `UNPUBLISHED`    | no           | URL for owner  | Owner: "Hidden — Publish to share"; others: not found |
| `FAILED`         | no           | `null`         | "Recording failed" (owner view) |
| `DELETED`        | no           | `null`         | "Recording deleted" / hide |

## 8. Errors

Standard envelope with `success: false`:

- `403 Forbidden` — not the broadcaster on a manage action.
- `409 Conflict` — illegal transition (e.g. publish when not `UNPUBLISHED`, or
  delete with no recording).
- `404 Not Found` — unknown stream id.

---

## 9. Notes & gotchas

- **Ephemeral is truly one-time.** An `EPHEMERAL` stream never produces a replay;
  `recordingState` stays `NONE`. Don't show replay affordances for it.
- **The feed omits `recordingUrl` by design** (one presign per card would be
  wasteful and the URLs expire) — always resolve playback via the detail call.
- **macOS dev caveat:** with the local egress setup, recordings end in `FAILED`
  on macOS (media can't be captured there); use the Linux dev server to see the
  `PUBLISHED` path. See the [egress runbook](runbooks/livekit-egress.md).
- **Processing is eventually consistent** — there's a window after a stream ends
  before the replay is ready; design the creator UI for the `PROCESSING` state
  rather than assuming instant availability.
