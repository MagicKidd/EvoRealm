# Security Policy

## Local-First Security Design
EvoRealm is engineered to run safely on loopback (`127.0.0.1`) by default:
- Studio binds strictly to `127.0.0.1` with `TrustedHostMiddleware` and same-origin WebSocket verification.
- Non-loopback WebSocket connections (`--agent-ws`) require `wss://` and explicit host allowlisting via `EVOREALM_ALLOWED_WS_HOSTS`, with HTTP redirects disabled (`DirectConnect`).
- Credentials, tokens, and image query strings are automatically redacted before writing `wire_real.jsonl` or telemetry exports.

## Reporting a Vulnerability
Please **do not** open a public GitHub issue for security vulnerabilities (such as SSRF, origin-check bypass, path traversal, or credential leakage). Instead, use GitHub's **Report a vulnerability** (Private Vulnerability Reporting) tab on the repository so we can validate and ship a fix promptly.
