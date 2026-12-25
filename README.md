# VLESS WebSocket Node

A minimal Node.js VLESS-over-WebSocket TCP relay and base64 subscription endpoint.

## Railway variables

Set the same `VLESS_UUID` on both services. Set `US_HOST` and `SG_HOST` to the public Railway domains of the US and Singapore services. Railway should route the HTTP service to port `8080` (`PORT=8080`).

Endpoints:
- `GET /` returns `ok`
- `GET /sub` returns base64-encoded VLESS links for both regions
- WebSocket `/ws` handles VLESS TCP requests

Do not commit real UUIDs or credentials to this repository.
