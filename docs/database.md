# Database

Overview of the database schema and Prisma usage.

Sections:

- Schema reference and links to `prisma/schema.prisma`
- Migrations and seed scripts
- Backups and restore procedures
- Test DB setup for CI

TODO: reference specific Prisma models and common queries.

## Product Category Slugs (`pr_categories.slug`)

### Ownership Decision: PostgreSQL `BEFORE INSERT` Trigger

Product categories are created not only by the backend/seed scripts, but also directly in PostgreSQL by external scraper/parser jobs that only populate `name` and `parent_id`.

To guarantee every category always has a valid, unique URL slug regardless of which service inserted the row, **PostgreSQL owns slug generation via a `BEFORE INSERT OR UPDATE OF slug` trigger** (`pr_categories_set_slug_trigger`):

- **Transliteration standard:** Official 2010 Ukrainian transliteration table (Cabinet of Ministers of Ukraine Resolution No. 55), implemented identically in PostgreSQL (`uk_transliterate_slug`) and TypeScript (`apps/backend/src/products/category-slug.util.ts`). Example: `Молочні продукти` → `molochni-produkty`.
- **Uniqueness:** Enforced by the `pr_categories_slug_key` unique index on `pr_categories(slug)`. On collision, `generate_unique_category_slug` automatically appends numeric suffixes (`-2`, `-3`, ...).
- **Parser behavior:** The parser does **not** need to compute or pass `slug` when inserting into `pr_categories`. Leaving `slug` omitted, `NULL`, or empty triggers automatic generation.
- **Backend behavior:** `ProductsService` reads the persisted `pr_categories.slug` column directly when resolving `/api/v1/categories/:categorySlug`, `/products`, and `/facets`, falling back to the TypeScript transliteration helper only if a slug is absent in mocked unit tests.
- **Backfill:** Migration `20261207114500_add_unique_slug_to_product_categories` backfills unique slugs for all pre-existing rows before applying `NOT NULL` and the unique index.

## Database Seeding Safety (`prisma/seed.ts`)

`prisma/seed.ts` runs `clearDatabase()` before inserting fixture data, deleting all rows from every table (including `users`).

To prevent accidental wipes of shared, staging, or production databases (such as Neon), `prisma/seed-guard.ts` enforces the following rules before connecting or clearing any data:

1. `APP_ENV` (or fallback `NODE_ENV`) **must** be `development` or `test`.
2. The hostname parsed from `DATABASE_URL` (or `DATABASE_TEST_URL`) **must** be local (`localhost`, `127.0.0.1`, `::1`, `host.docker.internal`) or a single-label Docker Compose service name (e.g. `postgres`, `db`).
3. If either condition is not met, seeding exits immediately with an explicit error message explaining why it refused.

### Intentional Remote Override

If you explicitly want to wipe and re-seed a remote/non-local database, set `SEED_ALLOW_REMOTE=true`:

```bash
SEED_ALLOW_REMOTE=true npx prisma db seed
```
