# Backend — Shop Comparison Platform

This repository contains the backend services for the Shop Comparison Platform: API, background workers, and database schema.

Full developer and API documentation is published as web docs in the `docs/` folder.

- Documentation index: [docs/index.html](docs/index.html)
- API docs: [docs/api/index.html](docs/api/index.html)

Quick start

```bash
# install deps
npm install

# run locally (dev)
npm run start:dev

# or using Docker
docker compose up --build
```

For detailed guides (testing, logging, architecture, search, multithreading, database, and full API reference) see the web documentation linked above.

## Database Seeding Safety

`npx prisma db seed` (`prisma/seed.ts`) wipes **all tables** (including `users`) before inserting sample data. To prevent accidental data loss on shared or production databases (e.g. Neon), the seed script refuses to run unless:

- `APP_ENV` / `NODE_ENV` is `development` or `test`, **and**
- `DATABASE_URL` points to a local or Docker host (`localhost`, `127.0.0.1`, `::1`, `host.docker.internal`, or a single-label Docker service name such as `postgres`).

To intentionally wipe and seed a remote database, pass `SEED_ALLOW_REMOTE=true` explicitly:

```bash
SEED_ALLOW_REMOTE=true npx prisma db seed
```

See [docs/database.md](docs/database.md) for details.
