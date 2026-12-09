import { HelmetOptions } from "helmet";

export const DEFAULT_DEV_CORS_ORIGINS = ["http://localhost:3001"];

export function isProductionEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const appEnv = (env.APP_ENV ?? env.NODE_ENV ?? "").trim().toLowerCase();
  return appEnv === "production";
}

/**
 * Parses comma-separated `CLIENT_URL` into an explicit CORS origin allowlist.
 * - In production, missing/blank `CLIENT_URL` or wildcard `*` causes a startup failure.
 * - Outside production, falls back to `http://localhost:3001` (never `*`).
 */
export function resolveCorsOrigins(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const isProd = isProductionEnvironment(env);
  const raw = (env.CLIENT_URL ?? "").trim();

  const origins = raw
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  if (isProd) {
    if (origins.length === 0) {
      throw new Error(
        "CLIENT_URL must be configured in production (comma-separated list of allowed origins). Refusing to start.",
      );
    }

    if (origins.includes("*")) {
      throw new Error(
        'Wildcard CORS origin "*" is not allowed in production. Specify explicit origins in CLIENT_URL.',
      );
    }

    return origins;
  }

  return origins.length > 0 ? origins : [...DEFAULT_DEV_CORS_ORIGINS];
}

/**
 * Builds Helmet security header options.
 * - When Swagger UI is enabled (non-production), uses a Swagger-UI-compatible CSP.
 * - In production (where Swagger UI is disabled), enforces Helmet's strict default CSP.
 */
export function buildHelmetOptions(swaggerEnabled: boolean): HelmetOptions {
  return {
    contentSecurityPolicy: swaggerEnabled
      ? {
          directives: {
            defaultSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            scriptSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:", "https:"],
          },
        }
      : true,
    crossOriginResourcePolicy: { policy: "cross-origin" },
  };
}
