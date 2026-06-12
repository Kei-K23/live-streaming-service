# 2. Stream state is authoritative from LiveKit webhooks, not our API calls

Date: 2026-06-12

## Status

Accepted

## Context

A Stream moves through `CREATED → LIVE → ENDED`. There are two places we could
treat as the source of truth for those transitions:

1. **Our own API calls** — when the broadcaster calls go-live, flip to `LIVE`;
   when they call end, flip to `ENDED`. Simple and immediate, but it lies when
   reality diverges: a broadcaster whose phone dies never calls end, so the
   Stream would show `LIVE` forever; a go-live that never actually connects would
   show `LIVE` with no media.
2. **LiveKit webhooks** — LiveKit tells us when a room actually starts, when
   participants join/leave, and when a room finishes. This reflects what is
   really happening on the media plane.

The broadcaster is on a phone over a flaky mobile network. Drops, backgrounded
apps, and crashes are normal, not exceptional.

## Decision

LiveKit webhooks are authoritative for Stream state. Our API endpoints express
**intent**, not truth:

- **go-live** prepares the room and returns a publish token, but leaves the
  Stream `CREATED`. The `room_started` webhook flips it to `LIVE` and stamps
  `startedAt`.
- **end** asks LiveKit to delete the room; the `room_finished` webhook flips the
  Stream to `ENDED` and stamps `endedAt`.
- If the broadcaster disconnects without calling end, the broadcaster's
  `participant_left` webhook causes us to delete the room, which produces
  `room_finished` — so the same authoritative path ends the Stream.
- Viewer counts are derived from the participant count carried on each webhook.

Webhook handlers are **idempotent**: state transitions are guarded
(`CREATED → LIVE`, `{CREATED,LIVE} → ENDED`, `endedAt` never overwritten) and
counts are set to a derived absolute value rather than incremented.

## Consequences

- Stream state is **eventually consistent**: there is a brief window between
  intent (go-live/end) and confirmation (the webhook) where state lags reality.
- We must tolerate **at-least-once** webhook delivery — LiveKit retries, so the
  same event can arrive more than once. Idempotency (above) makes this safe
  without a processed-events dedup table.
- We survive broadcaster network drops and crashes: the Stream ends because the
  media plane says so, not because the client politely asked.
- A lost `room_started` webhook can leave a Stream stuck in `CREATED`. LiveKit's
  webhook retries cover transient loss; a reconciliation job is a deferred
  roadmap item, an accepted risk in v1.
