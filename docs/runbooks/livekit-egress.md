# Runbook: LiveKit Egress workers (recording → S3)

Egress is the media-plane worker that turns a **Recorded Stream** into a stored
**Recording**: it joins the room, renders a RoomComposite layout in headless
Chrome, encodes one MP4, and uploads it to S3. The control plane only *starts*
egress (`LiveKitService.startRecordingEgress`) and reacts to the `egress_ended`
webhook (`EGRESS_COMPLETE → PUBLISHED`, otherwise `FAILED`). See ADR 0001
(self-host LiveKit) and ADR 0004 (replays via egress).

This repo ships only the **local-dev** egress setup. Production LiveKit infra
(SFU/TURN/Redis/egress) is devops-owned and out of this repo (ADR 0001); the
production section below is the requirements handoff, not committed IaC.

## How the pieces connect

```
NestJS app (host)  --startRoomCompositeEgress(S3Upload)-->  SFU ──jobs via Redis──> Egress worker
        ▲                                                                                │
        └────────────────── egress_ended webhook ◄───────────────────────────  uploads MP4 → S3
```

- **Shared Redis is mandatory.** The SFU and egress worker find each other only
  through a shared Redis (worker registration + job dispatch). Locally this is
  the host's Redis (`host.docker.internal:6379` for the bridged SFU,
  `localhost:6379` for the host-networked egress) — the same instance the app
  uses for BullMQ; LiveKit namespaces its own keys.
- **Keys must match** across `.env`, `livekit.local.yaml`, and `egress.yaml`
  (`devkey` / `devkeysecretdevkeysecretdevkey32`; secret ≥ 32 chars).
- **S3 destination is chosen per request** by the app (`S3Upload` in
  `LiveKitService`), not baked into the worker. The endpoint must be reachable
  *from the worker* — see the endpoint note below.

## Local dev (docker/docker-compose.local.yml)

```bash
cd docker
docker compose -f docker-compose.local.yml up -d        # starts SFU + egress
docker compose -f docker-compose.local.yml logs -f egress
```

Expected on a healthy start: the egress log shows it connecting to Redis and
`registered worker`. When a RECORDED stream goes live, the app calls
`startRoomCompositeEgress`; on stream end the worker uploads the MP4 and LiveKit
POSTs `egress_ended`, flipping `recordingState` to `PUBLISHED`.

### The 127.0.0.1 / host-networking caveat (why Linux vs macOS differ)

The SFU advertises `node_ip: 127.0.0.1` so the **host browser** can connect to
the localhost-mapped media ports. The egress worker is just another WebRTC
participant and receives those same `127.0.0.1` ICE candidates.

- **Linux:** the egress container uses `network_mode: host`, so `127.0.0.1` is
  the host and media flows. Capture works end-to-end. ✅
- **macOS Docker Desktop:** host networking can't carry the UDP media range, so
  the worker registers and the job starts but media never arrives — egress ends
  in failure and the app records `recordingState=FAILED`. This still verifies
  the entire control-plane path (start → webhook → FAILED). For real capture,
  run on the Linux dev server.

### Verifying without/with capture

| What | macOS (control-plane only) | Linux (full) |
|------|----------------------------|--------------|
| egress registers with SFU | ✅ check `logs egress` | ✅ |
| `startRecordingEgress` accepted, state → `PROCESSING` | ✅ | ✅ |
| MP4 appears in S3 (`streams/recordings/<id>.mp4`) | ❌ | ✅ |
| `egress_ended` webhook → state | `FAILED` | `PUBLISHED` |

## Production (devops handoff — not in this repo)

Provision an egress worker alongside the SFU with:

- **Image** `livekit/egress:latest`; **≥ 4 vCPU and ≥ 4 GB RAM per instance**
  (RoomComposite runs Chrome + encoding); `shm_size ≥ 1g`; `--cap-add SYS_ADMIN`
  (Chrome sandbox, egress ≥ v1.7.6) with the LiveKit chrome-sandboxing seccomp
  profile (prefer it over `seccomp:unconfined`, which is local-dev only).
- **Config** (`EGRESS_CONFIG_FILE` or `EGRESS_CONFIG_BODY`): `api_key`,
  `api_secret`, `ws_url`, and `redis.address` — all matching the production SFU.
- **Networking:** the worker must reach the SFU's RTC media and the S3 endpoint.
  With real AWS S3 or any endpoint reachable identically by app and worker, leave
  `LIVEKIT_EGRESS_S3_ENDPOINT` unset (falls back to `AWS_ENDPOINT`). Set it only
  when the worker needs a different address than the app.
- **Scaling:** one egress job ≈ one Chrome instance; size worker count to peak
  concurrent recordings. Egress autoscaling/limits are a deferred roadmap item.

## Known follow-ups

- No reconciler yet for a lost `egress_ended` webhook — a recording can hang in
  `PROCESSING` (same deferred risk noted in ADR 0002 / ADR 0004).
