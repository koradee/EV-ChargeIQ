# EV ChargeIQ: production security readiness (Phase 9F)

**Status: not production-ready, and not deployed.** Public authentication is off
by default. The hardening below is implemented and tested, but launching still
needs hosting decisions, real provider setup and a live verification pass
(see [Blocks public launch](#5-blocks-public-launch)). Passing automated tests
does not make a deployment safe.

This audit covered: authentication and sessions, journal ownership, CSRF,
rate limiting, proxy handling, configuration, email delivery, the public
station API, the database, privacy, logging, the frontend, dependencies and
secrets.

## Findings (Phase 9F audit)

Every finding was demonstrated before it was fixed. Each row names the
regression test that now guards it.

| ID | Severity | Affected | Issue (evidence) | Exploit conditions and impact | Fix | Regression test |
|---|---|---|---|---|---|---|
| F1 | **High** | `app/api/auth.py`, `services/auth/rate_limit.py` | Login throttling counted failures **per account only**. An existing test showed the correct password returning 429 after 5 failures from any address. | Anyone who knows a user's email could lock them out of every device for 15 minutes, repeatedly. | Per-account-and-IP limit (5 per 15 min). An account-wide cap (30 per hour) stops distributed guessing; a signed known-device cookie bypasses that cap (10 per 15 min per device). | `test_security_postgres.py::test_an_attacker_locks_out_only_their_own_source`, `…account_wide_cap…known_devices`, `…distributed_guesses…` |
| F2 | Medium | all `/api` bodies | No request-body size limit: a 5 MB login body was fully parsed. | Pre-auth memory and CPU amplification once public. | 16 KiB cap on `/api` bodies, checked before parsing (413), including streamed bodies. | `test_security_hardening.py::test_oversized_bodies…`, `…streamed…` |
| F3 | Medium | `api/stations.py` | Public endpoint with no rate limit and no cache: 50 identical searches made 50 provider calls. | Open Charge Map quota exhaustion, cost or ban; cheap denial of service. | Per-client token bucket (burst 10, 30 per min), 120 s cache of identical searches (at most 256), at most 8 provider calls in flight. | `test_security_hardening.py::test_identical_searches_are_cached…`, `…rate_limited_per_client`, `…concurrent_provider_calls…` |
| F4 | Medium | API responses, `deploy/nginx.conf.template` | No security headers at all: no CSP, nosniff, framing or HSTS. | Clickjacking, MIME sniffing, no HTTPS pinning once deployed. | API middleware headers with HSTS on production HTTPS only; a SPA CSP and headers in the nginx template, verified against maps in a browser. | `test_api_security_headers`, `test_hsts_only_on_production_https`; browser check |
| F5 | Medium | client-IP handling, dev gate | No explicit proxy model. Uvicorn by default trusts `X-Forwarded-*` from 127.0.0.1. Behind a proxy, all users would share one IP, or a misconfigured co-located proxy would make spoofed IPs, and the loopback dev gate, believable. | Shared-IP rate limits (denial of service) or spoofed limit keys, depending on deployment. | `TRUSTED_PROXIES` middleware (empty by default; right-most untrusted `X-Forwarded-For`; strict `X-Forwarded-Proto`). Documented `--no-proxy-headers`. The production policy never relies on loopback. | `test_client_ip_resolution`, `test_forwarded_headers_are_ignored_by_default`, `test_trusted_proxy…`, `…dev_gate_refuses_public_clients…` |
| F6 | Low | `app/main.py` | `/docs` and `/openapi.json` answered with `APP_ENV=production`. | Discloses the full API surface. | Disabled in production. | `test_production_hides_api_docs` |
| F7 | Low | `/api/sessions` | Journal responses had no `Cache-Control`. | Private records could be kept by shared caches or the browser disk cache. | `no-store` on `/api/sessions` (as on `/api/auth`). | `test_private_responses_are_never_cached` |
| F8 | Low | `services/auth/email.py` | A single delivery attempt: one transient provider failure lost a verification or reset email. | The user has to ask again. | Up to 3 attempts for timeouts, 429 and 5xx, honouring `Retry-After` (at most 10 s), with the same `Idempotency-Key` so retries can't duplicate. | `test_temporary_provider_failures…`, `test_retries_are_bounded…` |
| F9 | Low | error handling | No request IDs; unexpected errors were plain text with no correlation. | Hard to investigate incidents safely. | `X-Request-ID` on every response (only safe incoming values reused); sanitized JSON 500s; logs record only the exception type, path and ID. | `test_request_ids`, `test_unexpected_errors_are_sanitized…` |
| F10 | Low | Uvicorn access log | Station query strings (coordinates) were written to access logs. | Location data kept in logs. | Access-log filter drops query strings. | `test_access_log_query_strings_are_redacted` |
| F11 | Info | `forgot-password`, `resend-verification` | Measured timing (25 interleaved pairs, localhost): login and register differ by at most 0.5 ms (noise); forgot and resend take about **1 ms longer** for real accounts (a database write). | Statistical enumeration needs many samples; it is rate-limited per address (3 per hour) and per IP. | Kept (no artificial delays); emails are already sent after the response. | measurement in the Phase 9F report |
| F12 | Info | configuration | Nothing required TLS to a remote production database. | Credentials and data in clear on the network. | Production config requires `sslmode=require/verify-ca/verify-full` for non-local hosts. | `test_incomplete_production_configuration…[DATABASE_URL…]` |
| F13 | Info | operations | Expired sessions and tokens are removed only by the maintenance job (expired ones can't authenticate). | Table growth if never run. | Schedule documented below. | `test_cleanup_removes_expired_rows_only` (9B) |

Checked with no finding:
- **Password hashing:** Argon2id with bounded concurrency.
- **Tokens:** 32-byte random values, stored only as SHA-256, single use, separated by purpose.
- **Sessions:** server-side idle and absolute expiry; revoked on logout, logout-all, password change, reset and deletion.
- **CSRF:** custom header, exact `Origin`, Fetch Metadata; no CORS.
- **Ownership:** journal ownership filtered in SQL; account deletion isolated to the one user.
- **Frontend:** no `dangerouslySetInnerHTML` or `innerHTML`; open-redirect allowlist; fragment tokens removed from history; no credentials in browser storage.

## 1. Completed and verified

- [x] All of the above, covered by automated tests: 496 backend unit, 139 PostgreSQL integration and 452 frontend tests.
- [x] Production access policy (`APP_ENV=production` **and** `AUTH_PRODUCTION_ENABLED=true`). Anything missing or invalid fails closed with 503 before the database: an HTTPS public origin, the `resend` email adapter and its settings, a TLS database URL (unless local), valid `TRUSTED_PROXIES`, and the secrets. Each request must also use the configured Host over HTTPS (403 otherwise).
- [x] **Production profile over real TLS** (isolated uvicorn with a throwaway self-signed certificate, disposable schema): HSTS; `__Host-evciq_session` and `__Host-evciq_device` with `Secure; HttpOnly; SameSite=Strict; Path=/` and no `Domain`; matching deletion on logout; journal create and list; wrong Host refused; forged forwarded headers ignored; plain HTTP refused.
- [x] **Browser check of a production build** under the template's CSP: maps (tiles, sprites, glyphs), MapTiler geocoding, fonts, station search, sign-up, verification, sign-in, journal create, account settings and deletion. No CSP violations, and no horizontal overflow at 320, 375, 768, 1024 or 1440 px.
- [x] Secrets audit: nothing sensitive in tracked files or in **any** commit of the git history; the production bundle contains no backend secrets (only the intentionally public MapTiler key).
- [x] Dependency audits: `npm audit` 0, `pip-audit` none known, `pip check` clean.

## 2. Implemented but not live-tested

- Resend email delivery (mocked only; no account exists and no email has been sent).
- The nginx template (its headers were replayed by a test server; nginx itself was never run).
- Trusted-proxy behaviour behind a real reverse proxy or load balancer (simulated in tests).
- Browser behaviour of `__Host-` cookies over real HTTPS (configuration-level TLS test only; the browser test ran over HTTP).

## 3. Requires hosting configuration

- **HTTPS everywhere.** Terminate TLS at the edge, or run uvicorn with a real certificate.
- **Reverse proxy:**
  - Forward the public `Host`, set `X-Forwarded-For` (overwrite, don't append client values) and `X-Forwarded-Proto`.
  - Run uvicorn with `--no-proxy-headers`, and set `TRUSTED_PROXIES` to the proxy's exact IPs or CIDR. Never `0.0.0.0/0`.
  - Platform proxies (PaaS load balancers) publish their egress ranges; use those, not guesses.
- **Same origin:** serve the SPA and `/api` on one HTTPS origin, set
  `AUTH_APP_ORIGIN=https://<that origin>`, and build the frontend with
  `VITE_ACCOUNTS_ENABLED=true` (UI only).
- **Database:**
  - Use `?sslmode=verify-full` (with the provider's CA) on `DATABASE_URL`.
  - Use two roles: a **migration role** that owns the schema and runs Alembic,
    and an **application role** with only `SELECT, INSERT, UPDATE, DELETE` on
    the tables and `USAGE` on the schema:
    ```sql
    GRANT USAGE ON SCHEMA public TO ev_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ev_app;
    ```
  - The application role must not be able to `CREATE` or `DROP`.
- **Scheduled maintenance:** run
  `python -m app.services.auth.maintenance` (expired sessions, email tokens and
  rate-limit rows) at least daily.
- **Logs:** keep access logs (query strings are already stripped) and app logs
  for at most 30 days. Never enable request-body logging at a proxy (bodies hold
  passwords and tokens).
- **Monitoring:** use `/health` for liveness and `/health/ready` for readiness
  (it checks the database and reveals nothing).
- **Station protection** is per process. With several instances, each enforces
  its own limits; add an edge rate limit or a shared store at that point.

## 4. Requires user approval

- Choosing and paying for hosting, a domain and TLS.
- Creating a Resend account and verifying a sending domain (SPF, DKIM, DMARC),
  plus a send-only API key. Check current pricing, quotas and limits first.
- **API keys:** restrict the MapTiler key to the production origin. Keep the
  Open Charge Map key server-side only, and rotate it if it was ever shared.
- **Turning on production authentication** (`AUTH_PRODUCTION_ENABLED=true`)
  and live email delivery.
- **Backup retention policy (proposed):**
  - Daily encrypted `pg_dump`, kept for **14 days**, then deleted.
  - A deleted account disappears from the live database at once and from
    backups within 14 days.
  - Restore drills are done on a disposable database.
- **A privacy notice before launch** (see Privacy). No legal or regulatory
  compliance is claimed.

## 5. Blocks public launch

1. Hosting, HTTPS, domain and reverse proxy chosen and configured as in section 3.
2. Real email provider configured and **verified with a test send** to an
   address you control.
3. A live verification pass on the deployed stack:
   - headers, CSP with the real `MAP_ORIGIN`, and HSTS;
   - `__Host-` cookies in a real HTTPS browser;
   - trusted-proxy client IPs;
   - `/health/ready`;
   - registration → verification email → login → journal → reset → deletion.
4. Backup, restore and retention in place (section 4); maintenance job scheduled.
5. A privacy notice published.

## Configuration reference (production)

| Variable | Required | Notes |
|---|---|---|
| `APP_ENV=production` | yes | |
| `AUTH_PRODUCTION_ENABLED=true` | yes | Off by default; without it every auth and journal route answers 403 |
| `AUTH_APP_ORIGIN` | yes | `https://` public origin; its host is the only Host accepted |
| `AUTH_RATE_LIMIT_SECRET` | yes | 32+ random characters; also keys known-device cookies |
| `AUTH_EMAIL_ADAPTER=resend`, `AUTH_EMAIL_FROM`, `RESEND_API_KEY` | yes | Development adapters are refused in production |
| `DATABASE_URL` | yes | `sslmode=require` / `verify-ca` / `verify-full` unless the host is local |
| `TRUSTED_PROXIES` | if proxied | Exact proxy IPs or CIDRs |
| `OPEN_CHARGE_MAP_API_KEY`, `OPEN_CHARGE_MAP_TIMEOUT_SECONDS` | yes | Server-side only |
| `AUTH_SESSION_IDLE_DAYS`, `AUTH_SESSION_ABSOLUTE_DAYS` | optional | At most 7 and 30 |
| Frontend: `VITE_ACCOUNTS_ENABLED=true`, `VITE_MAP_STYLE_URL`, `VITE_MAPTILER_API_KEY` | build time | Public values only |

## Rate limits

| Limit | Value | Purpose |
|---|---|---|
| Login per IP | 20 per 15 min | Caps guessing and Argon2 work per source |
| Login failures per account and IP | 5 per 15 min | Targeted guessing; locks out only that source |
| Login failures per account (unknown devices) | 30 per hour | Distributed guessing cap |
| Login failures per account and known device | 10 per 15 min | Lets the real user's browser through the account-wide cap |
| Register / resend / forgot / reset / verify | as documented in `backend/README.md` | |
| Change password / delete account failures | 5 per 15 min per user | |
| Station search | burst 10, 30 per min per client (per process) | Provider quota |
| Argon2 hashing slots | 2 concurrent, 10 s wait, then 503 + `Retry-After` | Bounds CPU and memory under load |

**Design:** fixed-window PostgreSQL counters updated atomically with one
`INSERT … ON CONFLICT … RETURNING` each. Failure slots are reserved before
verifying and refunded on success, so concurrent guesses can't exceed a limit.
All keys are HMAC-keyed (no raw IPs or emails), there are no permanent
lockouts, and expired rows are cleaned up. Redis was not needed.

**Remaining trade-offs:**
- A distributed attacker can still pause sign-ins from **new** devices for up
  to an hour.
- Fixed windows allow short bursts at the boundary.
- Device cookies only help browsers that have signed in before.

## Rollback procedure

1. Keep the previous release artifact (frontend `dist/` and backend version).
2. Before any migration, take a `pg_dump` and test-restore it into a
   disposable database.
3. To roll back the code, redeploy the previous artifact.
4. To roll back the schema, `alembic downgrade <revision>` only where the
   migration allows it; 0003 refuses while owned records exist. Otherwise
   restore the dump.
5. If authentication misbehaves, set `AUTH_PRODUCTION_ENABLED=false`.
   Accounts and the journal close (403) while station search and the planner
   stay up.

## Privacy

- **Collected:**
  - email address, Argon2id password hash and verification timestamp (to run accounts);
  - manually entered charging records (the journal);
  - hashed session and email tokens (for sign-in and recovery);
  - HMAC-keyed rate-limit counters (no raw IPs or emails).
- **Not collected:** device geolocation, analytics or tracking.
- **Third parties:**
  - **MapTiler** receives map, tile and geocoding requests, including typed
    place names, from the browser.
  - **Open Charge Map** receives search coordinates from the server.
  - **Resend** (when enabled) receives recipient addresses and message
    content: verification and reset links, and change notices.
- **Logs:** access logs hold no query strings, and application logs never
  record passwords, hashes, tokens, provider keys, request bodies or journal
  contents.
- **Deletion:** removes the account, its journal, sessions and tokens at once.
  Backups keep earlier copies until they expire (proposed 14 days). The
  unclaimed legacy archive is not linked to any account.
