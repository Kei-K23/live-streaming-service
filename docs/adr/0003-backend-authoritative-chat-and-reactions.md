# 3. Chat and reactions flow through the backend, not peer-to-peer

Date: 2026-06-13

## Status

Accepted

## Context

Live streams now carry text chat and lightweight reactions. A message or reaction
has to do two things: reach everyone in the room in near-real-time, and be
recorded (messages individually; reactions as aggregate per-type counts attached
to the Stream).

LiveKit already gives every participant a peer-to-peer **data channel**. The
original roadmap note (LIVE-STREAMING-PLAN.md) assumed "the data channel becomes
delivery, Postgres becomes record" — i.e. clients publish chat/reactions directly
over the data channel for delivery, and the backend persists on the side. Three
shapes were on the table:

1. **P2P data channel + side-write** — clients publish to the data channel for
   delivery and also POST to the backend to persist. Lowest latency, but delivery
   and the record can diverge, and the backend cannot gate a message it never saw
   before it was delivered.
2. **Dedicated WebSocket gateway** — a second real-time channel parallel to
   LiveKit. Full control, but clients hold two live connections and we take on
   socket scaling (Redis adapter, sticky sessions) the service does not have today.
3. **Backend-authoritative** — clients send to our API; the backend persists, then
   fans out to the room over the LiveKit data channel using the server SDK.

This mirrors the choice already made for Stream state (see ADR 0002): the control
plane is the authority and the media plane carries bytes.

## Decision

Chat and reactions are **backend-authoritative**. The client never publishes
chat/reaction data peer-to-peer. Instead:

- **Messages**: client `POST`s to the backend → we write one `chat_messages` row →
  we fan out a `chat.message` envelope to the room via
  `RoomServiceClient.sendData` (RELIABLE).
- **Reactions**: the client batches taps and `POST`s a delta (~1–2s cadence) → we
  atomically upsert-and-increment the per-type counter in `stream_reaction_counts`
  → we fan out the new `reaction.aggregate`. Individual reactions are never stored.
- **Moderation**: message soft-delete fans out a `chat.message.deleted` tombstone.
- Posting/reacting requires an authenticated, non-banned application user and a
  Stream in the `LIVE` state.

Because the backend does the fan-out, viewer tokens keep `canPublish: false` and
need no data-publish grant — a Viewer still never publishes *media* (CONTEXT.md).
The data-channel envelope shape is the wire contract clients build against.

## Consequences

- **Single source of truth**: the record and what was delivered cannot diverge —
  a message is fanned out only after it is persisted.
- **Server-side gate**: rate limiting, length caps, the LIVE-state check, and
  moderation all run before delivery, because every message passes through us.
- **No new infrastructure**: we reuse the existing LiveKit connection and server
  SDK; no second socket layer, no sticky sessions.
- **Added latency**: a message costs one HTTP round-trip plus a fan-out before it
  appears for others, versus instant P2P. For text chat this is imperceptible; for
  reactions we accept a ~1–2s batched aggregate instead of crisp per-tap
  animation. If instant per-tap visuals become a requirement, reactions can move
  to P2P delivery while keeping this counting path — a clean, isolated change.
- **Reaction counts are approximate by design**: deltas are batched and capped, so
  the stored total is a faithful aggregate, not a per-event audit log.
- This **reverses** the roadmap's "data channel becomes delivery" assumption; the
  data channel is delivery *transport*, but the backend is delivery *authority*.
