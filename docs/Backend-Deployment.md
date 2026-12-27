# Backend deployment

The Knowledge backend runs independently of Shrimp and Portainer on the Raspberry Pi. Its Docker Compose project is named `knowledge`. For development on a Mac, use the [local stack](../apps/api/README.md#development).

## Services

| Service | Responsibility |
| --- | --- |
| `db` | PostgreSQL 18; persistent `knowledge_pgdata` volume |
| `migrate` | One-shot Drizzle migration process using the database owner credential |
| `api` | Fastify application API and interactive AI using the application role |
| `worker` | Durable source, import, objective, Recall and Tutor review jobs. Shares private `knowledge_source_files` storage with the API. |
| `backup` | Operations-profile database and source archive under the cleanup lock |
| `caddy` | Forwards `/api/*` to Fastify without stripping the prefix and serves the Password AutoFill association file |
| `cloudflared` | Optional dedicated Knowledge tunnel, enabled after its token is installed |

Email sign-in uses Resend's HTTPS API rather than a separate mail container. The `email.yaml` overlay is included only after the private sending key is installed. See [email delivery configuration](Email-Sign-In.md#delivery-configuration) for domain verification and the activation command; the API remains ready while email delivery is disabled.

Only Caddy is published on the Pi, at `127.0.0.1:8088`. The API and database are private to the Knowledge network. The public origin is `https://knowledge.kiwiapps.dev`; Cloudflare supplies public HTTPS and the encrypted outbound tunnel. The connector uses HTTP to reach Caddy on the private Docker network.

The site root currently returns 404. A future web application will use `/`, while application endpoints retain `/api/`.

## Deploy a source release

Use a clean checkout of the intended release on the Mac. The script archives the files on disk, including unstaged and untracked files under the server directories. Check `git status --short --untracked-files=all` and review the archive inputs in [deploy.sh](../infra/scripts/deploy.sh) before deploying.

```sh
./infra/scripts/deploy.sh knowledge-pi
```

The deployment scripts perform these steps automatically.

1. The Mac archives the backend, shared packages, infrastructure and root build files. The archive excludes the iOS app, installed dependencies, build output, `.secrets`, `.data`, backups and environment files.
2. The Pi verifies the checksum and creates a timestamped release under `/opt/knowledge/releases/`.
3. The script records the source checksum, base Git revision and image tag in `.env.release`. A dirty working tree adds `dirty` and a checksum prefix to the revision.
4. It generates missing database passwords, the authentication secret and the AI encryption key. Existing credentials stay in place.
5. Before migrating an existing deployment, it backs up the database and sources. Earlier account-only releases need just the database backup. The Pi builds the ARM64 image for the API and worker, including contracts and shared backend code, and applies pending migrations.
6. It starts the API, worker and Caddy and waits for API readiness and the worker heartbeat.
7. After successful startup, it updates `/opt/knowledge/current` and preserves the previous release for application rollback.

The Pi build requires no registry. A future release could pull a published image while keeping the same Compose layout and release records.

The Pi must provide Docker, Compose, SSH, `flock`, and OpenSSL. Initial creation of `/opt/knowledge` requires sudo; routine deployments use the existing directory and the Docker group. Release application is serialized with a filesystem lock.

The database and gateway images follow supported major tags and are pulled if absent. Updating existing infrastructure images is a separate maintenance action (`docker compose pull db caddy` with the documented release environment), rather than an automatic side effect of deploying API code. API releases have unique local image tags and recorded image IDs. Images and previous releases are retained for recovery.

The Pi retains its database bootstrap script at `/opt/knowledge/config/postgres-init.sh`. Its bind source remains stable across API releases so changing the release directory does not unnecessarily recreate PostgreSQL. Changes to an existing database belong in migrations, not in that first-install script.

## Operations

```sh
./infra/scripts/status.sh knowledge-pi
./infra/scripts/logs.sh knowledge-pi api
./infra/scripts/logs.sh knowledge-pi db
./infra/scripts/backup.sh knowledge-pi
./infra/scripts/rollback.sh knowledge-pi
```

Backups default to `~/Backups/knowledge` on the Mac, include a SHA-256 sidecar, and contain `database.dump` (PostgreSQL custom format) plus `sources/`. Cleanup is blocked while the archive is created. A separate protected `.config.tar.gz` includes `.secrets`, `.env`, and configuration; retain both archives and their checksums together. Deployment backups also remain under `/opt/knowledge/backups/` on the Pi.

Application rollback switches to the previous image and configuration; it does not reverse migrations or restore database contents. Automatic startup-failure recovery also retains migrations. Data restoration is a separate operation, with an explicit backup and recovery plan.

Runtime credentials live under `/opt/knowledge/.secrets/`, whose directory permissions are `0700`. Individual mounted files are readable to their containers' different user IDs. Keep the containing directory private and include credentials in an appropriately protected disaster-recovery backup; a database dump alone does not preserve the application's external credentials.

The API mounts `auth-secret` for Knowledge session signatures. The API and worker mount `ai-encryption-key` for encrypted AI credentials. Keep both keys stable during releases. See [account configuration](User-Accounts.md#configuration-and-deployment) for trusted origins and Cloudflare client-IP handling.

Do not use `docker compose down --volumes` or prune named volumes. Compose definitions remain in Git and on disk; Portainer provides visibility into the externally managed stack.

## Tutor audio review

Migration `0018_temporary_tutor_audio` adds a nullable capture owner to the tables from `0017_tutor_recordings`. Keep the credential vault key consistent between API and worker. Existing recordings retain their original expiry and can still be processed by the separate worker. The [review guide](Tutor-Audio-Review.md) covers the written review’s seven-day lifetime and paid replay for legacy recordings.

Each API process runs one review at a time for new recordings. It holds encrypted media in RAM only, capped at 128 MiB per lesson and 256 MiB per process. Allow additional memory for the decoded tracks, JSON and HTTP request. Verify host headroom, swap and process dump settings before working with sensitive data. The application cannot control host snapshots or the provider’s retention.

The supplied Compose project runs one API. A multi-instance deployment needs affinity from lesson creation through the final voice connection. Switching instances, restarting during capture or losing the observation lease can interrupt review. Finish recorded trials before updating both services together. Rolling back to a build before this migration restores that build’s database recording behavior.

The [backup script](../infra/scripts/backup-archive.sh) excludes data from `knowledge.tutor_recording*` and `knowledge.tutor_diagnostic_batches` while retaining the schema. Keep those exclusions for pre-migration backups and after an application rollback. The newer tables remain in the database.

## Cloud processing and funding

See [Cloud library](Cloud-Library.md) for server ownership, worker leases, funding, operational metrics, and private storage. `CHATGPT_SELF_HOSTED_ENABLED=true` is restricted to personal self-hosting; leave it disabled for broader hosted service use. The optional `ai-api.yaml` overlay is selected only when the private `.secrets/openai-api-key` file exists. Set `AI_API_DAILY_REQUEST_LIMIT` explicitly in `/opt/knowledge/.env` before allowing API-funded inference; the default is zero. Funding is selected per operation and never falls back automatically.

Source storage is a named volume, mounted only into API, worker, and the backup service. Caddy has no mount or file-serving route for sources. Preserve both `knowledge_pgdata` and `knowledge_source_files`. Restore the protected configuration alongside the database and source archive so encrypted provider grants remain readable. Stop API and worker before a restoration, restore into the existing volumes with their ownership preserved, then resume the matching release. Restoration is a separate explicit operation.

## Cloudflare and Name.com

The authoritative nameservers observed for `kiwiapps.dev` are:

```text
harlee.ns.cloudflare.com
walt.ns.cloudflare.com
```

Cloudflare manages DNS in this setup. Name.com is the registrar. No registrar DNS or nameserver change is needed for this hostname.

The recorded `knowledge` tunnel ID is `122e8f85-0262-4422-a3e4-47e5a04aae94`. At setup, its published route and DNS record were configured for `knowledge.kiwiapps.dev` and the Pi connector registered four connections.

For a token replacement, open the existing tunnel and follow steps 2 and 3. For initial setup, open **Networking → Tunnels** or **Zero Trust → Networks → Connectors / Cloudflare Tunnels** and follow all six steps.

1. Create a remotely managed **Cloudflared** tunnel named `knowledge`.
2. Open that tunnel's **Overview** and select **Docker** under the connector installation instructions. Leave the **Copy to clipboard** button available.
3. From the Mac repository root, run:

   ```sh
   ./infra/scripts/configure-tunnel.sh knowledge-pi
   ```

   At the hidden terminal prompt, click Cloudflare's **Copy to clipboard** button, then paste the complete Docker connector command into the prompt and press Enter. A token alone is also accepted. The script extracts the token without executing the pasted command and sends it through SSH standard input. It is stored in the Pi's private credential directory and mounted as a file; it is not put into Git, command arguments, or this chat. The script starts the existing Compose connector definition. Do not separately run the dashboard's example Docker command.

4. Add a **Published application route / Public hostname** on that tunnel:

   | Field | Value |
   | --- | --- |
   | Subdomain | `knowledge` |
   | Domain | `kiwiapps.dev` |
   | Path | Leave empty |
   | Service type | `HTTP` |
   | Service URL | `knowledge-caddy:80` |

   The complete service address is `http://knowledge-caddy:80`. This name resolves inside the Knowledge Docker network; `localhost` in the connector would refer to the connector itself.

5. Allow Cloudflare to create the hostname's proxied DNS record. If manual creation is required, use a proxied CNAME from `knowledge` to `<TUNNEL_ID>.cfargotunnel.com`, with automatic TTL. Do not create an A record pointing to the Pi's private IP.
6. The public endpoints will be `https://knowledge.kiwiapps.dev/api/status` and `https://knowledge.kiwiapps.dev/api/ready` once the connector is healthy and DNS and the edge certificate are active.

No router port forwarding is required. Shrimp's tunnel, Portainer, and their DNS records do not need changing. Do not put an interactive Cloudflare Access login in front of the entire API if native clients are expected to connect; Knowledge manages its own application sessions.

The web page root can be published through the same hostname later, without another API hostname or a cross-origin browser configuration.

Official references: [Cloudflare Tunnel setup](https://developers.cloudflare.com/tunnel/get-started/), [tunnel run parameters](https://developers.cloudflare.com/tunnel/reference/run-parameters/).

## Reach the Pi without public DNS

This tunnel reaches the deployed Pi. Run it from the Mac with local port 8088 free.

```sh
ssh -N -L 8088:127.0.0.1:8088 knowledge-pi
```

Open `http://127.0.0.1:8088/api/status` in a browser. This reads the deployed service through SSH. For isolated verification, follow the [project rules](../AGENTS.md#verification) and use the [local stack](../apps/api/README.md#development).
