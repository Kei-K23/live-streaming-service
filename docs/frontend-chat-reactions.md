# Frontend Integration — Live Chat & Reactions

How a client wires up real-time chat and reactions for a live Stream.

The model in one sentence: **the backend is authoritative** — you `POST` a message
or reaction to our REST API, we persist it and fan it out to everyone in the room
over the **LiveKit data channel**. You never publish chat/reaction data peer-to-peer.
(See [ADR 0003](adr/0003-backend-authoritative-chat-and-reactions.md).)

So a client has two jobs:

1. **Send** via REST (`POST .../messages`, `POST .../reactions`).
2. **Receive** by listening to LiveKit `DataReceived` events on the room you're
   already connected to for media.

No second socket, no extra connection — it rides the LiveKit connection you open
for video.

---

## 1. Prerequisites

You must already have:

- An **app JWT** (from `/api/v1/auth/...`) — sent as `Authorization: Bearer <jwt>`
  on every REST call below.
- A **LiveKit connection** to the room. Get a token from
  `POST /api/v1/streaming/streams/:id/viewer-token` (viewers) or `.../go-live` /
  `.../publish-token` (broadcaster), then connect with the LiveKit client SDK.
  The room name is the Stream id.

All chat/reaction REST endpoints require an authenticated **application user**
(not an admin) who is **not banned**, and the stream must be **LIVE**.

---

## 2. REST API reference

Base: `/api/v1/streaming`. All require `Authorization: Bearer <app-jwt>`.

### Post a message
```
POST /streams/:id/messages
Body: { "body": "hello world" }     // 1–500 chars, trimmed server-side
→ 201 ChatMessageView
```

### Get message backlog (newest-first, keyset paginated)
```
GET /streams/:id/messages?limit=50&cursor=<ISO createdAt>
→ 200 { items: ChatMessageView[], nextCursor: string | null }
```
- `items` are **newest-first**. Reverse them for a bottom-anchored chat view.
- Omit `cursor` on first load. To load older messages, pass the `createdAt` of the
  oldest message you currently hold (or the returned `nextCursor`).
- `nextCursor` is `null` when you've reached the end.

### Delete a message (broadcaster only)
```
DELETE /streams/:id/messages/:messageId
→ 204
```
Only the stream's broadcaster may delete. A `chat.message.deleted` tombstone is
fanned out to the room.

### Send a reaction (batched delta)
```
POST /streams/:id/reactions
Body: { "type": "HEART", "count": 5 }   // count 1–50, default 1
→ 200 ReactionCounts   (full per-type totals after applying)
```

### Get current reaction totals
```
GET /streams/:id/reactions
→ 200 ReactionCounts
```
Also embedded as `reactionCounts` on `GET /streams/:id`.

---

## 3. TypeScript contracts

Mirror these exactly — they are the wire contract.

```ts
export type ReactionType = 'HEART' | 'LIKE' | 'LAUGH' | 'WOW' | 'CLAP';

export interface ChatMessageView {
  id: string;
  streamId: string;
  senderId: string;
  isBroadcaster: boolean;   // derived server-side (senderId === stream.broadcasterId)
  body: string;
  createdAt: string;        // ISO 8601
}

export type ReactionCounts = Record<ReactionType, number>; // every type present

// ─── Data-channel envelopes (received over LiveKit) ───
export type RealtimeEnvelope =
  | { kind: 'chat.message'; id: string; streamId: string; senderId: string;
      isBroadcaster: boolean; body: string; createdAt: string }
  | { kind: 'chat.message.deleted'; streamId: string; messageId: string }
  | { kind: 'reaction.aggregate'; streamId: string; counts: ReactionCounts };
```

---

## 4. Receiving real-time updates (LiveKit data channel)

Subscribe to `DataReceived` on the room. Payload is a `Uint8Array` of UTF-8 JSON.

```ts
import { RoomEvent, type RemoteParticipant } from 'livekit-client';

room.on(RoomEvent.DataReceived, (payload: Uint8Array, _participant?: RemoteParticipant) => {
  let envelope: RealtimeEnvelope;
  try {
    envelope = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    return; // ignore anything that isn't our JSON
  }

  switch (envelope.kind) {
    case 'chat.message':
      upsertMessage(envelope);            // dedupe by id (see §5)
      break;
    case 'chat.message.deleted':
      removeMessage(envelope.messageId);
      break;
    case 'reaction.aggregate':
      setReactionCounts(envelope.counts); // authoritative totals
      break;
  }
});
```

Notes:
- These envelopes are delivered **RELIABLE** and only to participants connected
  **at send time**. Anything sent before you joined is not replayed over the
  channel — that's what the backlog endpoint is for (§6).
- The backend is the only data publisher, so you can trust the payload shape; still
  guard the `JSON.parse` since other LiveKit traffic may share the channel.

---

## 5. Sending a message (with echo dedupe)

The fan-out reaches **everyone in the room — including the sender**. So after you
`POST` a message, you'll also receive it back as a `chat.message` envelope. Render
optimistically on send, then reconcile by `id` when the echo arrives.

```ts
async function sendMessage(streamId: string, body: string) {
  // optimistic: render a pending bubble keyed by a temp id
  const tempId = `pending-${crypto.randomUUID()}`;
  addPendingMessage({ tempId, body });

  try {
    const saved: ChatMessageView = await api.post(
      `/streaming/streams/${streamId}/messages`, { body },
    );
    // replace pending with the real row; dedupe if the echo already landed
    reconcilePending(tempId, saved);
  } catch (err) {
    markPendingFailed(tempId, err); // offer retry
  }
}

// keep a Set<string> of seen message ids; upsert is idempotent
function upsertMessage(m: ChatMessageView) {
  if (seenIds.has(m.id)) return;
  seenIds.add(m.id);
  appendMessage(m);
}
```

Render `isBroadcaster: true` messages with streamer styling (badge/highlight) —
this is how you distinguish the streamer's messages from viewers'.

---

## 6. Join sequence (backlog + then live)

On entering a live room, do this **in order** so you don't miss messages in the gap:

```ts
async function enterChat(streamId: string) {
  // 1. attach the live listener FIRST so nothing sent during load is lost
  attachDataChannelListener(room);

  // 2. load recent history (newest-first → reverse for display)
  const { items } = await api.get(`/streaming/streams/${streamId}/messages?limit=50`);
  prependHistory(items.reverse());   // upsertMessage dedupes against any live echoes

  // 3. seed reaction totals
  const counts = await api.get(`/streaming/streams/${streamId}/reactions`);
  setReactionCounts(counts);
}
```

Because `upsertMessage` dedupes by `id`, a message that arrives over the channel
*during* the backlog fetch is harmless — whichever path lands second is ignored.

**Infinite scroll up:** when the user scrolls to the top, fetch older with
`?cursor=<oldest createdAt held>&limit=50`, `reverse()`, and prepend. Stop when
`nextCursor` is `null`.

---

## 7. Reactions (the hot path)

Reactions are ambient and high-frequency. Two independent concerns:

**a) Instant local animation.** When the user taps, float a heart immediately —
do **not** wait for the server. This is pure client-side visual feedback.

**b) Batched count flush.** Accumulate taps per type and `POST` a delta every
~1–2s (or on a small threshold). The server returns/fans out the new aggregate;
update the displayed totals from the `reaction.aggregate` envelope (or the POST
response), never by locally guessing the global total.

```ts
const pending: Partial<Record<ReactionType, number>> = {};

function onReactionTap(type: ReactionType) {
  floatHeartLocally(type);              // (a) instant, optimistic visual
  pending[type] = (pending[type] ?? 0) + 1;
}

// (b) flush loop — every ~1500ms
setInterval(async () => {
  for (const [type, count] of Object.entries(pending)) {
    if (!count) continue;
    delete pending[type as ReactionType];
    try {
      await api.post(`/streaming/streams/${streamId}/reactions`, { type, count });
    } catch (err) {
      if (err.status !== 429) pending[type as ReactionType] = count; // re-queue unless throttled
    }
  }
}, 1500);
```

Constraints: `count` per request is **1–50**. Keep your flush window small enough
that a normal user never exceeds 50 between flushes. Expect the visible total to
lag taps by up to ~1–2s — that's by design (ADR 0003).

Other viewers' reactions arrive only as aggregate counts (no per-event signal), so
you can animate "someone reacted" off count *increases* if you want ambient hearts
from the crowd, but you won't get per-tap fidelity for remote users.

---

## 8. Error handling

| Status | Meaning | Client action |
| --- | --- | --- |
| `400` | Validation (empty/>500 char body, bad reaction type, count >50) | Fix input; don't retry as-is |
| `403` | Not an app user / banned | Hide composer; user cannot chat |
| `404` | Stream not found | Leave chat |
| `409` | Stream not `LIVE` (e.g. ended mid-session) | Disable composer; show "stream ended" |
| `429` | Rate limited (throttler) | Back off; for reactions just drop the batch, for messages show "slow down" |

Rate limits today: messages ~20 / 10s, reactions ~60 / 60s (per client IP). Debounce
the message composer and batch reactions as above to stay well under.

**Reconnect:** if the LiveKit connection drops and re-establishes, re-run the join
sequence (§6) — re-fetch the backlog from your newest held `createdAt` forward and
re-seed reaction totals, since you may have missed channel events while offline.

---

## 9. Lifecycle summary

```
enter room ──▶ attach DataReceived listener
            ──▶ GET messages backlog  (reverse, dedupe)
            ──▶ GET reactions (seed totals)

user types  ──▶ POST /messages ──▶ (server persists + fans out)
                                 ──▶ echo arrives on data channel ──▶ dedupe by id

user taps   ──▶ float heart locally
            ──▶ batch ──▶ POST /reactions every ~1.5s ──▶ reaction.aggregate ──▶ set totals

broadcaster ──▶ DELETE /messages/:id ──▶ chat.message.deleted ──▶ remove from view

stream ends ──▶ POSTs return 409 ──▶ disable composer
```

Messages remain readable after the stream ends via the same backlog endpoint
(foundation for future VOD replay); reactions persist as final per-type totals on
the Stream.
