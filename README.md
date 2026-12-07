# QuietLedger

QuietLedger is a local multi-service reporting and case-management prototype based on the Team 9 DDBMS proposal. It includes a React client and six Node.js services. Services own separate PostgreSQL databases; Redis supports privacy-service rate limiting.

## Run the complete project (recommended)

Requirements: Docker Desktop with Docker Compose, and a free port for 4001-4006, 5050, 5173, and 5432.

To configure the Platform Admin account, copy the root `.env.example` to `.env` and set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` before starting Compose. The admin web password must be separate from the email provider's app password. On an existing database, the seed script adds the configured email if it does not exist and does not change existing accounts/passwords.

Communication Service loads SMTP settings from `services/communication-service/.env`. Copy `services/communication-service/.env.example` there and set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `EMAIL_FROM`. For Gmail, use `smtp.gmail.com`, port `587`, the sender address for `SMTP_USER` and `EMAIL_FROM`, and a newly generated Google App Password for `SMTP_PASS`. Without SMTP credentials, the service uses an Ethereal test preview when available; preview acceptance is not delivery to the real recipient. Keep both `.env` files uncommitted.

From the project directory:

```powershell
docker compose up --build
```

Wait for the services to finish building and starting, then open:

- Client: http://localhost:5173
- Identity API: http://localhost:4001/health
- Intake API: http://localhost:4002/health
- Communication API: http://localhost:4003/health
- Privacy API: http://localhost:4004/health
- Routing API: http://localhost:4005/health
- Case Management API: http://localhost:4006/health
- pgAdmin: http://localhost:5050 (email `admin@quietledger.local`, password `admin`)

Local demo platform administrator:

- Email: `admin@quietledger.local`
- Password: `quietledgerAdmin_ChangeMe123`

This account is seeded only by Docker Compose and must be replaced with a secure credential outside local development. Do not expose the compose defaults, PostgreSQL, or pgAdmin to the public internet.

Stop the stack with `Ctrl+C`, or run `docker compose down`. The named PostgreSQL volume keeps your data. To intentionally reset the local demo database, use `docker compose down --volumes` and then start the stack again.

## Run the client and services without Docker

Install Node.js 20 or newer, PostgreSQL 15, and Redis 7. Create these databases: `identity_db`, `intake_db`, `communication_db`, `privacy_db`, `routing_db`, and `case_db`. Run `services/identity-service/sql/init.sql` in `identity_db` and `services/intake-service/sql/init.sql` in `intake_db`. Case Management initializes its own schema on startup and needs a PostgreSQL admin URL with permission to create `case_db` when it does not exist.

In PowerShell, copy the example env files, set your local PostgreSQL connection strings and a shared `JWT_SECRET`, and set the same high-entropy `SERVICE_TOKEN` in identity-service, intake-service, privacy-service, routing-service, case-management-service, and communication-service. Also configure privacy-service `REDIS_URL` and intake-service URLs for the other services:

```powershell
Copy-Item services\identity-service\.env.example services\identity-service\.env
Copy-Item services\intake-service\.env.example services\intake-service\.env
Copy-Item services\communication-service\.env.example services\communication-service\.env
Copy-Item services\privacy-service\.env.example services\privacy-service\.env
Copy-Item services\routing-service\.env.example services\routing-service\.env
Copy-Item services\case-management-service\.env.example services\case-management-service\.env
Copy-Item client\.env.example client\.env
```

Open a terminal for each service and run:

```powershell
cd services\identity-service
npm ci
npm run seed:admin
npm run dev
```

Set `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` (at least 12 characters), and optionally `SEED_ADMIN_NAME` in `services\identity-service\.env` before seeding. Repeat in separate terminals:

```powershell
cd services\intake-service
npm ci
npm run dev
```

```powershell
cd services\privacy-service
npm install
npm start
```

```powershell
cd services\routing-service
npm install
npm start
```

```powershell
cd services\case-management-service
npm ci
npm start
```

```powershell
cd services\communication-service
npm ci
npm run prisma:generate
npm run prisma:push
npm run dev
```

Then start the client:

```powershell
cd client
npm ci
npm run dev
```

## Services and architecture

| Service | Port | Owns | Responsibility |
|---|---:|---|---|
| Client | 5173 | — | React/Vite shared sign-in and role-based dashboards |
| Identity | 4001 | `identity_db` | Accounts, JWT roles, tenant approval, append-only governance audit |
| Intake | 4002 | `intake_db` | Report narratives, tenant-scoped authorization, secure messaging and orchestration |
| Communication | 4003 | `communication_db` | Notifications, email/SMS delivery, chat APIs, WebSocket events |
| Privacy | 4004 | `privacy_db`, Redis | Per-report anonymity/token registry, description scrubbing, disclosure records and rate limiting |
| Routing | 4005 | `routing_db` | Approved-tenant validation, nearest-station routing using geographic distance, assignment records |
| Case Management | 4006 | `case_db` | Case lifecycle, priority/SLA, handler assignment, append-only timeline, evidence files and hashes |

Intake orchestrates Privacy, Routing and Case Management over service-token-protected internal APIs and remains the user-facing JWT/access-control gateway. Identity remains the source of truth for users, organisations and stations. Anonymous tracking tokens are generated by the Privacy service; handlers' case queues omit anonymous reporter IDs and tokens. Break-glass is restricted to Platform Admin JWTs, requires a reason, and records the disclosure in both Intake's append-only audit log and the Case Management timeline. Evidence files are capped at 2 MiB and receive SHA-256 hashes linked into a per-report hash chain owned by Case Management.

Reporters do not choose case priority. New cases begin without a priority or SLA deadline; an authorised handler in the assigned police station or organisation sets priority during triage. The response target starts when the handler sets priority: low 7 days, medium 3 days, high 24 hours, or critical 4 hours. A later priority change recalculates the target from the time of that change and is recorded in the case timeline.

Existing evidence rows in an older Intake database remain available as read-only legacy evidence; all new uploads and case lifecycle data are stored by Case Management.

The local state machine is `submitted → assigned → under_investigation → resolved`, with `escalated` transitions from assignment and investigation. Existing `under_review`/`closed` statuses are retained for older local data. External reports can select an approved station or provide coordinates for nearest-station routing. Internal reports require an approved organisation.

## Useful commands

```powershell
docker compose ps
docker compose logs -f intake-service
docker compose logs -f communication-service
docker compose down
```

If the notification bell says notifications are temporarily unavailable, check that `communication-service` is running and healthy:

```powershell
docker compose up --build -d communication-service
docker compose ps communication-service
```

Test privacy/routing unit checks with `npm test` from each service directory. Build the client with `npm run build` in `client` and compile Communication Service with `npm run build` in its service directory.
