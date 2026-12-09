# Running the QuietLedger services

For the complete, pre-wired stack, use the repository-root instructions in [README.md](../README.md) and run `docker compose up --build`.

The compose stack initializes six independent PostgreSQL databases and Redis. Start-up seeds a local-only Platform Admin account. Services are reachable at ports 4001-4006; the client is at 5173.

For running services directly on your machine, see the non-Docker setup in [README.md](../README.md). Configure environment files from the `.env.example` files first. The JWT secret must match in Identity, Intake, and Communication; the internal service token must match in Identity, Intake, Privacy, Routing, Case Management, and Communication. Keep both secrets private.
