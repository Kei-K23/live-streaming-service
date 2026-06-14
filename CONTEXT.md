# Context & Glossary

The shared language of this service. Terms here are domain concepts, not
implementation details — when code and this glossary disagree, one of them is
wrong and we resolve it.

## Streaming

- **Stream** — a single broadcast in our system of record. Its live lifecycle
  (`state`: `CREATED → LIVE → ENDED`, where `ENDED` is terminal) corresponds
  one-to-one to a LiveKit room. The unit of discovery, authorization, and replay.
  A new broadcast is a new Stream. A Recorded Stream additionally carries an
  independent recording lifecycle (`recordingState`) that outlives `ENDED`.

- **Ephemeral / Recorded Stream** — `recordable`, the Broadcaster's one-time-vs-
  rewatchable choice, fixed at creation and immutable once LIVE. An *Ephemeral*
  Stream is never recorded (no replay once it ends); a *Recorded* Stream is
  captured by the media plane and becomes replayable.

- **Recording** — the stored media artifact (an MP4 in S3) produced from a
  Recorded Stream by the media plane's egress. Referenced by `recordingKey`. Its
  state (`recordingState`: `NONE → PROCESSING → PUBLISHED ⇄ UNPUBLISHED`, plus
  `FAILED` and `DELETED`) is owned by the control plane.

- **Replay** — watching a Recording after the Stream has `ENDED`. Unlike live
  viewing it needs no access token: the control plane serves a short-lived
  presigned URL, not a LiveKit grant.

- **Publish / Unpublish (a Recording)** — the Broadcaster makes a Recording
  watchable or hides it (reversible). **Permanently delete** removes the media
  for good; the Stream row (metadata, chat, reaction counts) survives. These are
  distinct from **publish (media)**, which is pushing audio/video to the media
  plane.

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

- **Egress worker** — the media-plane process that produces a Recording: it joins
  a room, composites it, encodes one file, and uploads it to S3. The control
  plane starts it and learns the outcome from the `egress_ended` webhook; it owns
  no product state. Provisioned with the rest of the LiveKit cluster (ADR 0001).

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
