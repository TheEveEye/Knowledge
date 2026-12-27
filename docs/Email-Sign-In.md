# Email accounts

Knowledge uses Better Auth email/password authentication. Creating an account requires a name, email, and password; email ownership must be verified before password sign-in succeeds. Email codes are used only for verification and password recovery. The retired `/api/auth/sign-in/email-otp` endpoint returns 404. See [account identity and sessions](User-Accounts.md) for ownership, renewal and revocation.

## Account flows

- **Create account:** submit name/email/password, then request an email-verification code only if registration succeeds. Enter the code; the iOS app then signs in automatically using the password entered during signup. The password is retained only in memory during this flow and discarded on completion or exit. Signup and verification endpoints do not themselves create sessions; automatic sign-in still requires the correct password. Duplicate signup returns `409 EMAIL_ALREADY_REGISTERED`, keeps the signup form visible, and offers Log in and Forgot password? actions. No verification code is requested, and the existing account and password are unchanged.
- **Sign in:** submit email/password. A successful response issues the existing signed native bearer header and browser cookie. Unverified users are directed to email verification.
- **Set or reset password:** request a recovery code, then submit that code and a new password. This also adds a credential identity to an existing email-code account, preserving the permanent user UUID. Recovery proves email ownership, marks the email verified, revokes all previous sessions, and requires password sign-in afterwards.
- Existing sessions remain valid until revoked or expired. No data or schema migration is needed: the existing accounts table already has a password-hash field. Never invent passwords or replace user identities during migration.

Passwords must be 10–128 characters, may contain spaces, and have no forced composition rules. Better Auth uses its built-in salted scrypt hashing. The production app sends passwords over HTTPS. The app never persists passwords in Keychain, preferences, logs, or the library. The app stores signed session credentials in the existing device-only Keychain service. Password fields use native password-manager content types.

Login uses `.username` with the email keyboard and a separate `.password` secure field. Signup and reset use `.newPassword` for both password fields. The system Passwords picker can be used without Associated Domains. Apple documents automatic app-specific credential suggestions through associated domains; correct field content types alone do not establish that association. No authorization request is added to force a password suggestion.

The reset form includes the fixed account email in a `.username` text field alongside the new-password fields so AutoFill can recognize the password-change form. Strong-password suggestions can appear in the current Personal Team signup flow; their appearance is controlled by iOS. Associated Domains remains separate from this form-recognition hint.

Draft objects are replaced on flow transitions rather than clearing bindings belonging to fields still being removed, so outgoing credential fields keep their original values through teardown. The app does not provide reveal/copy controls or a manual password-saving step and does not claim to save passwords automatically.

Personal Team builds do not support the Associated Domains capability. `Configuration/Knowledge.entitlements` therefore remains empty, and the target does not enable that capability. Caddy already publishes `/.well-known/apple-app-site-association` as JSON for `5KP38NQP6R.dev.kiwiapps.Knowledge`; this file alone does not associate the app. If paid developer membership is enabled later, add `webcredentials:knowledge.kiwiapps.dev` to the entitlement and ensure the signed provisioning profile includes Associated Domains. Keep the hostname, signing team, and bundle identifier aligned with the association file.

## Delivery configuration

The existing deployment uses the verified Resend sending domain `auth.kiwiapps.dev` and a private sending key. Emails are sent through the official Resend Node SDK as purpose-specific HTML and plain text. The published `knowledge-sign-in-code` template is no longer used: verification and recovery now have different subjects and instructions. `EMAIL_TEMPLATE_ID` is obsolete and ignored; there is no new template setup required.

For a fresh deployment:

1. Add the sending domain to Resend, install its exact DNS records, and wait for verification. Keep verification records DNS-only and preserve unrelated DNS/mail records.
2. Create a Sending access key restricted to that domain. Disable open/click tracking for authentication emails. Keep the key out of chat and Git.
3. Run `./infra/scripts/configure-email.sh knowledge-pi` from the Mac repository and paste the key into its hidden prompt. The script installs `/opt/knowledge/.secrets/email-api-key` via SSH stdin and restarts the API with the email overlay. No email is sent on startup.

The default sender is `Knowledge <signin@auth.kiwiapps.dev>`. `EMAIL_FROM` and `EMAIL_DAILY_LIMIT` can be set in `/opt/knowledge/.env`. Keep the sending key in the protected configuration backup. Without delivery enabled, new registration and sending endpoints return 503; password sign-in for verified users remains available. Verification/reset submission can complete while delivery is disabled if a valid code has already been delivered.

## HTTP contract

| Endpoint | JSON body | Result |
| --- | --- | --- |
| `GET /api/auth/methods` | None | `emailPassword: true`, `emailOTP: false`, delivery availability, password bounds, code timing |
| `POST /api/auth/sign-up/email` | `{ email, name, password }` | New unverified account, or `409 EMAIL_ALREADY_REGISTERED`; no session |
| `POST /api/auth/sign-in/email` | `{ email, password }` | Verified user and session cookie/signed bearer header |
| `POST /api/auth/email-otp/send-verification-otp` | `{ email, type: "email-verification" }` | Generic success for unknown email; provider acceptance for an eligible account |
| `POST /api/auth/email-otp/verify-email` | `{ email, otp }` | Email verified; no session |
| `POST /api/auth/email-otp/request-password-reset` | `{ email }` | Generic success for unknown email; provider acceptance for an existing account |
| `POST /api/auth/email-otp/reset-password` | `{ email, otp, password }` | Password saved and old sessions revoked; no session |

POSTs require JSON, a body no larger than 2 KiB, and an explicit trusted Origin. The production app uses `https://knowledge.kiwiapps.dev`. See [origin configuration](User-Accounts.md#configuration-and-deployment) for local development. Redirects and arbitrary callback URLs are not accepted by these dedicated routes. Plain-code retrieval, OTP login, email change, default reset links, and other unimplemented auth operations remain inaccessible.

Use the signed `set-auth-token` header for native requests and the HttpOnly cookie in browsers. See [sessions and credentials](User-Accounts.md#sessions-and-credentials) for token handling, renewal and revocation.

## Limits and privacy

- Cryptographically random six-digit codes expire after five minutes, permit five attempts, and are consumed once. Verification and recovery use separate namespaces; their codes are not interchangeable. Stored codes use keyed HMAC hashes.
- Database-backed limits per IP/path: five sign-ins, five verification attempts, five reset submissions, three signups, and three code requests per minute. These are in addition to the default auth limiter.
- Before code generation, shared PostgreSQL delivery budgets enforce a 60-second recipient cooldown, five requests per recipient per hour, and 90 globally per UTC day. Recipient keys use HMACs. Rejected resends do not rotate a delivered code. Unknown-address requests also reserve a budget to avoid bypassing the limiter through account discovery.
- Accepted resends rotate codes. Resend retries retain the same code, content, and idempotency key, with at most three attempts, bounded backoff, and respect for Retry-After. Provider failures may consume the application budget.
- Provider acceptance logs contain only the email ID. Passwords, recipients, codes, auth bodies, headers, and raw provider errors are excluded from logs. Resend debug logging remains disabled. Successful recovery requests do not confirm whether an account exists; this does not guarantee identical response timing.

## iOS behavior and data ownership

A Knowledge account is required to enter the app. Session restoration completes before the library appears. Sign-out closes the library on this device. Password and code fields clear when the flow changes or the view closes. **Account → AI connections → ChatGPT** remains independent.

The server stores the active library under the Knowledge account. Queued and running server jobs can continue after sign-out. Use the job controls to pause or cancel work before signing out. See [Cloud library](Cloud-Library.md) for storage, account ownership and processing.

References: [Better Auth email/password](https://better-auth.com/docs/authentication/email-password), [email verification](https://better-auth.com/docs/concepts/email), [email OTP verification and recovery](https://better-auth.com/docs/plugins/email-otp), [Resend sending API](https://resend.com/docs/api-reference/emails/send-email).
