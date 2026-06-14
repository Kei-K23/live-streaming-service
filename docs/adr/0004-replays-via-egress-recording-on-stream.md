# 4. Replays via egress, with the recording lifecycle on the Stream

Date: 2026-06-14

## Status

Accepted

## Context

A Stream was single-use: once it `ENDED`, the media was gone. We want a
Broadcaster to optionally make a broadcast rewatchable, and to control that
replay afterwards (hide it, or delete it permanently). Three design choices had
real alternatives:

1. **Where the recording lives.** A separate `Recording`/`VOD` entity with its
   own lifecycle, versus fields on the existing `Stream`.
2. **Recording format & delivery.** HLS (adaptive, segmented) versus a single
   MP4 file, and how viewers play it back.
3. **When the recording becomes watchable.** Auto-publish on egress completion
   versus requiring an explicit publish step.

The plumbing was already half-scaffolded for this: `Stream.recordingKey`, the
`egress_ended` webhook, the `STREAM_EGRESS_ENDED` event, and a stub service
method — and the glossary already named a Stream "the unit of ... replay."

## Decision

- **The recording lives on the Stream.** No new entity. We add `recordable`
  (`EPHEMERAL | RECORDED`, chosen at creation, immutable once LIVE) and
  `recordingState` (`NONE → PROCESSING → PUBLISHED ⇄ UNPUBLISHED`, plus `FAILED`
  and `DELETED`). An `ENDED` Stream with a `recordingKey` and
  `recordingState=PUBLISHED` *is* the replayable artifact.
- **RoomComposite egress → a single MP4 in S3**, played back via a short-lived
  **presigned URL** served on the stream-detail response (reusing the existing
  presign machinery). A recording's key is deterministic from the Stream id, so
  the control plane knows it up front; the `egress_ended` webhook confirms it.
- **Auto-publish on egress completion.** `egress_ended` with `EGRESS_COMPLETE`
  flips `PROCESSING → PUBLISHED`; failure/abort flips it to `FAILED`.
- Recording state stays **webhook-authoritative** and **idempotent**, consistent
  with ADR 0002 (guarded transitions). The Broadcaster's publish/unpublish/delete
  are explicit control-plane actions on top.

## Consequences

- One aggregate (the Stream) carries both the live and replay lifecycles. Simpler
  to reason about and matches the glossary; the cost is two state fields on one
  row instead of a dedicated entity — acceptable while a Stream has at most one
  recording.
- MP4 + presigned URL is the least infrastructure: no segment serving or CDN, and
  it reuses the thumbnail presign path. The trade-off is no adaptive bitrate and
  large single files for long streams; moving to HLS later is a format/egress
  change behind the same `recordingState`/`recordingUrl` surface.
- "Permanently delete" removes only the media (S3 object + `recordingKey`), so
  post-mortem metadata, chat, and reaction counts survive. Deleting a whole Stream
  remains the separate existing soft-delete.
- A recording can get stuck in `PROCESSING` if `egress_ended` is lost. As in ADR
  0002, a reconciliation job is a deferred roadmap item and an accepted v1 risk.
- The egress workers themselves are devops-provisioned and out of this repo
  (ADR 0001); this repo only starts egress and reacts to its webhooks.
