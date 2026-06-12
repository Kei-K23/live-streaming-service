# 1. Self-host LiveKit rather than use LiveKit Cloud

Date: 2026-06-12

## Status

Accepted

## Context

Live streaming needs a WebRTC media server (an SFU) to ingest a broadcaster's
camera/mic and fan it out to many viewers. LiveKit offers two deployment models
with an identical server SDK and API:

- **LiveKit Cloud** — managed SFU, TURN, and scaling. Lower operational burden,
  usage-based cost, less control over data residency and network topology.
- **Self-hosted** — we run the SFU, TURN, and the Redis that LiveKit needs (and,
  later, egress workers for recording). More control and predictable cost at
  scale, but we own the operational weight.

Our NestJS backend is hosting-agnostic: it talks to LiveKit only through
`LIVEKIT_URL` / `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET`. The code is identical
for Cloud and self-hosted — only environment variables differ.

## Decision

We self-host LiveKit. The cluster (SFU, TURN, Redis-for-LiveKit, future egress)
is provisioned and operated by devops, separate from this repository.

## Consequences

- We take on the operational responsibility for the media infrastructure:
  scaling the SFU, running TURN for restrictive networks, and the Redis LiveKit
  depends on.
- We gain control over cost, network topology, and data residency.
- This is hard to reverse **operationally** (standing up / tearing down a
  cluster), but cheap to reverse **in code**: switching to LiveKit Cloud is an
  environment-variable change, because no application code assumes self-hosting.
- The streaming module must not embed any assumption about where LiveKit runs.
