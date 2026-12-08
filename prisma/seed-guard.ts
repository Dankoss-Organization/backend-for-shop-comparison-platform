const ALLOWED_SEED_ENVS = new Set(["development", "test"]);
const LOCAL_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "host.docker.internal",
]);
const DOCKER_SERVICE_NAME_REGEX = /^[a-z0-9][a-z0-9_-]*$/;

export function isSafeLocalOrDockerHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!normalized) {
    return false;
  }

  if (LOCAL_HOSTS.has(normalized)) {
    return true;
  }

  // Single-label hostname without dots (e.g. "postgres", "db", "postgres-test")
  return !normalized.includes(".") && DOCKER_SERVICE_NAME_REGEX.test(normalized);
}

/**
 * Prevents `prisma/seed.ts` from wiping shared, staging, or production databases.
 * Allows execution only when:
 *   1) `SEED_ALLOW_REMOTE=true` is explicitly set, OR
 *   2) `APP_ENV`/`NODE_ENV` is `development` or `test` AND the DB host is
 *      `localhost`, `127.0.0.1`, `::1`, `host.docker.internal`, or a Docker service name.
 */
export function assertSafeSeedTarget(
  databaseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.SEED_ALLOW_REMOTE === "true") {
    return;
  }

  const currentEnv = (env.APP_ENV ?? env.NODE_ENV ?? "").trim().toLowerCase();
  if (!ALLOWED_SEED_ENVS.has(currentEnv)) {
    throw new Error(
      `Refusing to run destructive seed: APP_ENV/NODE_ENV is "${currentEnv || "unset"}" (must be "development" or "test"). ` +
        `prisma/seed.ts wipes all database tables including users. ` +
        `Set APP_ENV=development (or test) with a local database, or set SEED_ALLOW_REMOTE=true to explicitly override.`,
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(databaseUrl);
  } catch {
    throw new Error(
      "Refusing to run destructive seed: DATABASE_URL is not a valid URL.",
    );
  }

  const host = parsedUrl.hostname;
  if (!isSafeLocalOrDockerHost(host)) {
    throw new Error(
      `Refusing to run destructive seed against remote database host "${host}". ` +
        `prisma/seed.ts deletes all rows from every table (including users) and is restricted to local/Docker hosts ` +
        `(localhost, 127.0.0.1, ::1, host.docker.internal, or a Docker service name). ` +
        `To intentionally wipe and seed this remote database, re-run with SEED_ALLOW_REMOTE=true.`,
    );
  }
}
