# Context & Glossary

The shared language of this service. Terms here are domain concepts, not
implementation details — when code and this glossary disagree, one of them is
wrong and we resolve it.

## Streaming

- **Stream** — a single broadcast in our system of record. It has a single-use
  lifecycle (`CREATED → LIVE → ENDED`, where `ENDED` is terminal) and corresponds
  one-to-one to a LiveKit room. The unit of discovery, authorization, and (future)
  replay. A new broadcast is a new Stream.

- **Broadcaster** — the one User who publishes media to a Stream. The Stream's
  creator and a Content Creator. Exactly one per Stream (this is a pure
  one-to-many broadcast).

- **Viewer** — a logged-in User who subscribes to a Stream's media. Never
  publishes. Always an application user, never an Admin. Unbounded in number.

- **Content Creator** — a User granted the right to broadcast. Admin-granted.

- **Control plane** — our backend: it owns the Stream lifecycle, mints access
  tokens, authorizes who may broadcast or watch, exposes discovery, and keeps
  Stream state in sync with reality.

- **Media plane** — LiveKit: WebRTC ingest, SFU fan-out, and the actual
  audio/video bytes. It owns no product state.

- **Access token** — a short-lived LiveKit credential we mint, distinct from the
  app's auth token. It tells the media plane what one participant may do in one
  room (publish, or subscribe only).

- **Go-live** — the Broadcaster's intent to start. It yields a publish token and
  prepares the room. A Stream only becomes `LIVE` once the media plane confirms
  the room has started.

## Chat

- **Chat message** — a text message a User contributes to a Stream's chat. Stored
  individually in our system of record and attached to the Stream. The author's
  role (Broadcaster vs Viewer) is *derived* from who they are, never stored on the
  message.

- **Reaction** — an ephemeral, lightweight signal (one of a fixed set: HEART,
  LIKE, LAUGH, WOW, CLAP) a User sends to a Stream. Individual reactions are never
  stored — only an **aggregate per-type count** per Stream is kept.

- **Post** / **React** — a User *posts* a chat message and *reacts* to a Stream.
  These are deliberately distinct from **publish**, which is reserved for pushing
  *media* to the media plane. A Viewer posts and reacts, but still never publishes
  media — the control plane is the authority for both (see ADR 0003): it persists
  the message or count, then fans it out to the room over the media plane's data
  channel.
