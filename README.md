# Knowledge

Knowledge turns study notes into source-grounded concepts, facts, connections and learning objectives. Tutor helps a student reason through a problem on a shared board. [Practice](docs/Independent-Practice.md) gives them a new problem to solve independently. Recall schedules retrieval practice.

This repository contains the Knowledge applications and shared documentation. It includes the iOS app, account-owned cloud backend, and processing worker. Web and Android clients are future work.

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/ios/` | iOS app, Xcode project, app configuration, and detailed iOS documentation |
| `apps/api/` | Fastify API, Drizzle migrations, and backend documentation |
| `apps/worker/` | Durable source, import, history, and Recall preparation jobs |
| `packages/contracts/` | Versioned JSON API contracts |
| `packages/backend/` | Shared schema, domain services, AI adapters, and scheduling |
| `infra/` | Docker Compose, Caddy, PostgreSQL bootstrap, and deployment scripts |
| `docs/` | Learning design, grading, architecture and deployment |
| `AGENTS.md` | Project-wide instructions for AI development |

Future applications will use `apps/web/` and `apps/android/`.

## Backend

The Node.js 24 backend exposes `/api/status`, `/api/ready`, Knowledge accounts, and authenticated study APIs under `/api/v1`. PostgreSQL owns persistent study data; source files live in private storage. The iOS library requires connectivity and a successful server refresh. Existing device-local development libraries are not migrated. See [cloud ownership and operation](docs/Cloud-Library.md). From the repository root, `npm run dev:up` builds and starts the local Docker stack. See the [API README](apps/api/README.md), [user accounts](docs/User-Accounts.md), and [Pi deployment and Cloudflare setup](docs/Backend-Deployment.md).

## Open the iOS app

From the repository root:

```sh
open apps/ios/Knowledge.xcodeproj
```

Use Xcode 27 and the shared **Knowledge** scheme. See the [iOS README](apps/ios/README.md) for app behavior, setup, and build instructions.

## Shared documentation

- [What an imported subject should become](docs/Subject-Resources.md) and [examples of finished resources](docs/Subject-Resource-Examples.md)
- [How Knowledge reads documents and prepares subject resources](docs/Import-Architecture.md)
- [Import comparison and current limitations](docs/Import-Results.md)
- [Tutor and the first session](docs/Tutor-First-Session.md)
- [What we learned building Tutor and what to do next](docs/Tutor-Lessons-Learned.md)
- [Tutor iteration history through 21 December 2026](docs/Tutor-Iteration-History-2026-12-21.md)
- [How Tutor receives its instructions](docs/Tutor-Instructions.md)
- [How to review material selection, voice delivery and assessment](docs/Tutor-Material-Diagnostics.md)
- [Tutor improvement plan after four first lessons](docs/Tutor-Improvement-Plan-2026-12-23.md)
- [Live voice and board sharing](docs/Tutor-Live-Feasibility.md)
- [Recall question system](docs/Recall-Question-System.md)
- [Recall grading instructions](docs/Recall-Grading-Instructions.md)

## Development policy

Follow [AGENTS.md](AGENTS.md) throughout the repository. Do not add tests or test infrastructure. Manual and automated UI testing in the iOS Simulator is allowed. All other testing requires an explicit user request.
