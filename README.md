# Knowledge

Knowledge helps students work through a problem with Tutor, practise independently and remember what they learn with Recall. The [Tutor vision](docs/Tutor-Experience.md) describes the agreed learning experience. The [import reference](docs/Import-Architecture.md) explains the current implementation, including the separate paths for saved readings and assessed lessons.

The repository includes the iOS app, a web client for browsing subjects and concepts, the account-owned cloud backend and a processing worker.

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/ios/` | iOS app, Xcode project, app configuration, and detailed iOS documentation |
| [`apps/web/`](apps/web/package.json) | React and Vite client for sign-in and library browsing |
| `apps/api/` | Fastify API, Drizzle migrations, and backend documentation |
| `apps/worker/` | Durable import, objective preparation, history, Recall and Tutor review jobs |
| `packages/contracts/` | Versioned JSON API contracts |
| `packages/backend/` | Shared schema, domain services, AI adapters, and scheduling |
| `infra/` | Docker Compose, Caddy, PostgreSQL bootstrap, and deployment scripts |
| `docs/` | Learning design, grading, architecture and deployment |
| [`AGENTS.md`](AGENTS.md) | Local setup notes for coding agents |

## Web client

The root build and typecheck cover the backend and shared packages. Run `npm run build --workspace @knowledge/web` to typecheck and build the web client separately after building the contracts. Use `npm run dev --workspace @knowledge/web` for the local Vite server.

The [Vite configuration](apps/web/vite.config.ts) serves `http://localhost:15173` and proxies `/api/` to `127.0.0.1:18281`. The [local Docker stack](apps/api/README.md#development) uses a different port by default. To run the two together, set `KNOWLEDGE_HTTP_PORT=18281` and include `http://localhost:15173` in `AUTH_TRUSTED_ORIGINS` in the local `.env` before starting the stack. Keep the default port for the Knowledge Local iOS scheme.

## Backend

The Node.js 24 backend exposes `/api/status`, `/api/ready`, Knowledge accounts, and authenticated study APIs under `/api/v1`. PostgreSQL owns persistent study data; source files live in private storage. The iOS library requires connectivity and a successful server refresh. Existing device-local development libraries are not migrated. See [cloud ownership and operation](docs/Cloud-Library.md). From the repository root, `npm run dev:up` builds and starts the local Docker stack. See the [API README](apps/api/README.md), [user accounts](docs/User-Accounts.md), and [Pi deployment and Cloudflare setup](docs/Backend-Deployment.md).

## Open the iOS app

From the repository root:

```sh
open apps/ios/Knowledge.xcodeproj
```

Use Xcode 27 and the shared **Knowledge** scheme. See the [iOS README](apps/ios/README.md) for app behavior, setup, and build instructions.

## Shared documentation

Start with the [documentation index](docs/README.md) or go directly to [import](docs/Import-Architecture.md), [Tutor](docs/Tutor-Experience.md), [Practice](docs/Independent-Practice.md) or [Recall](docs/Recall-Question-System.md).
