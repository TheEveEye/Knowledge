# Knowledge account foundation

Knowledge owns each user's identity. A permanent `knowledge.users.id` UUID owns study data and AI usage independently of login methods. Email/password is the current login method. Apple, Google, and other identity providers are deferred and can later become additional ways to sign in to that same user. AI-provider access is a separate permission and never determines ownership of application data.

## Implemented scope

Better Auth 1.7.14 runs inside Fastify at `/api/auth/`, using the Drizzle PostgreSQL adapter and the runtime `knowledge_api` database role. Migration `0001_account_foundation` adds:

| Table | Purpose |
| --- | --- |
| `knowledge.users` | Permanent user UUID, profile, verified email status, timestamps |
| `knowledge.accounts` | Credential password hashes, linked provider identity, and future provider credentials; unique provider/account pair |
| `knowledge.sessions` | Revocable sessions with expiry, user reference, and device metadata |
| `knowledge.verifications` | Expiring verification and OAuth transaction records |
| `knowledge.auth_rate_limits` | Shared authentication request counters |

The adapter's model names (`user`, `account`, `session`, `verification`, `rateLimit`) map to these Drizzle tables. PostgreSQL generates UUID defaults, including for adapter-created verification and rate-limit records. Foreign keys cascade sessions and linked identities when a user is deleted. Only the migration owner can change the schema; existing default grants give the API data access.

New accounts require email verification. Existing email-code users keep their UUID and use password recovery to add a password. Existing sessions remain valid until expiry or revocation. Knowledge has no seeded users, developer login bypass, social sign-in, account deletion or identity linking endpoints. The [cloud library](Cloud-Library.md#ownership-and-contracts) remains account-scoped and does not migrate old device-local libraries.

## HTTP contract

For registration, sign-in, verification codes and password recovery, see the [email endpoint contracts](Email-Sign-In.md#http-contract). The [authentication routes](../apps/api/src/auth/routes.ts) also expose the following profile and session operations.

| Endpoint | Method | Behavior |
| --- | --- | --- |
| `/api/me` | GET | Current Knowledge profile, or 401 `{"error":"Unauthorized"}` |
| `/api/auth/get-session` | GET | Better Auth session contract; no active session returns its standard null response |
| `/api/auth/list-sessions` | GET | List the authenticated user's active sessions |
| `/api/auth/sign-out` | POST | End the current session and clear its cookie |
| `/api/auth/revoke-session` | POST | Revoke an owned session using Better Auth's `token` body field |
| `/api/auth/revoke-sessions` | POST | Revoke all of the authenticated user's sessions |
| `/api/auth/revoke-other-sessions` | POST | Revoke other sessions while retaining the current session |

The `/api/auth/*` bridge explicitly allows session methods and paths; dedicated email routes validate their bodies and require a trusted Origin. Adding a provider or account-management feature requires extending those routes alongside its implementation. Requests use the configured public origin, preserve separate `Set-Cookie` headers, and forward session-renewal headers. Session request bodies are limited to 16 KiB and email requests to 2 KiB. Responses use `Cache-Control: no-store`. Status and readiness remain public.

`/api/me` returns only `{ user: { id, name, email, emailVerified, image, createdAt } }`. The ID is a UUID, image is nullable, and creation time is an ISO timestamp. Tokens, provider credentials, IP addresses, and device metadata are excluded. The `/api/auth/` endpoints retain Better Auth's client contracts, including session tokens needed for its session-management operations; clients must treat those responses as credentials.

Future application routes must resolve their Knowledge session on the server, require verified email where appropriate, and filter every data access by that authenticated user's UUID. Never authorize requests using a submitted user ID, email, AI-provider token, or decoded but unverified identity claim.

## Sessions and credentials

- Sessions expire after seven days and renew after one day of use. Sensitive account actions will require a session created within five minutes. Cookie session caching is disabled so revocations take effect on the next database-backed check.
- Browser sessions use host-only, HttpOnly, SameSite=Lax cookies. HTTPS origins require Secure cookies. Cookie and CSRF protections stay enabled; no credentialed wildcard CORS is configured.
- Native clients can use the signed bearer token returned in `set-auth-token`, including its signature and original encoding. Raw unsigned database session tokens are rejected as bearer credentials. Store credentials in iOS Keychain or Android storage protected by Keystore. Web clients should use cookies rather than JavaScript-accessible persistent token storage.
- Protect database access and backups as credentials. The database holds session identifiers and some verification records in their library-defined form. See [password handling](Email-Sign-In.md#account-flows) and [code storage](Email-Sign-In.md#limits-and-privacy). Any future provider integration must encrypt access and refresh tokens.
- Account linking is disabled. When social sign-in is implemented, add explicit linking with recent Knowledge authentication and proof of the provider identity. Support different emails, including Apple relay addresses, preserve the permanent user UUID, and prevent removal of the last login method. Never merge existing users solely on matching emails.
- Session endpoints are limited to 100 requests per minute per client IP and path, using PostgreSQL storage. Email endpoints have stricter limits and dedicated delivery budgets described in the [email setup guide](Email-Sign-In.md#limits-and-privacy). `/api/me` uses the internal session API; Better Auth's HTTP rate limiter does not apply to that internal call.
- The bridge overwrites `x-knowledge-client-ip`. In the Cloudflare deployment it derives that value from a valid, single `CF-Connecting-IP`; development uses the socket address. Production API ports must remain private and reachable only through the controlled proxy path. Never enable Cloudflare header trust on a directly public API.
- Query strings, headers, and bodies remain excluded from request logging. Better Auth's logger is disabled to prevent upstream exceptions from printing credentials; Fastify records sanitized failures.

## Configuration and deployment

`AUTH_SECRET_FILE` supplies a private secret file; `AUTH_SECRET` is supported for host development. The value must have at least 32 characters. `init-secrets.sh` generates a random 32-byte hex secret once as `.secrets/auth-secret`; the API alone receives its read-only mount. PostgreSQL and the migrator do not receive it.

`AUTH_BASE_URL` is an explicit origin without a path, credentials, query, or fragment. Production defaults to `https://knowledge.kiwiapps.dev`. HTTP is permitted only for loopback development. `AUTH_TRUSTED_ORIGINS` accepts a comma-separated list of exact HTTPS origins, with the same loopback exception. No wildcard patterns are accepted. This setting governs authentication trust; it does not enable browser CORS or register native callback schemes.

`AUTH_TRUST_CLOUDFLARE=true` is the production Compose default. The development override sets it to false and selects `http://127.0.0.1:8088` as the origin. A directly running host process should use `http://127.0.0.1:3000`.

The [deployment process](Backend-Deployment.md#deploy-a-source-release) keeps the existing authentication secret, runs pending migrations and waits for readiness. Application rollback leaves the account tables and users in place.

Keep `auth-secret` in the protected configuration backup together with the database passwords and tunnel token. Replacing it invalidates signed sessions and affects encrypted provider credentials; rotate it with an explicit migration plan rather than deleting the file. Release archives and Git must never include these files.

## Before public release

Implement account deletion before releasing account creation to App Store users. Apple and Google sign-in remain deferred. Provider configuration, token verification, client integration and explicit linking would need to ship together. No social-login SDKs, credentials or entitlements are configured.

References: [Fastify integration](https://better-auth.com/docs/integrations/fastify), [Drizzle adapter](https://better-auth.com/docs/adapters/drizzle), [sessions](https://better-auth.com/docs/concepts/session-management), [account linking](https://better-auth.com/docs/concepts/users-accounts), [bearer tokens](https://better-auth.com/docs/plugins/bearer), [rate limits](https://better-auth.com/docs/concepts/rate-limit).
