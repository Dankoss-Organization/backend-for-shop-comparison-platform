import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

@Injectable()
export class BetterAuthService {
  private readonly apiUrl: string;
  private readonly apiKey?: string;

  constructor(private config: ConfigService) {
    const apiUrl = this.config.get<string>("BETTER_AUTH_API_URL")?.trim();
    if (!apiUrl) {
      throw new Error(
        "BETTER_AUTH_API_URL is not configured. Refusing to start without an auth provider.",
      );
    }

    this.apiUrl = apiUrl;
    this.apiKey =
      this.config.get<string>("BETTER_AUTH_API_KEY")?.trim() || undefined;
  }

  /**
   * Validate a raw token against the configured auth provider and return a user
   * payload or null. Posts `{ token }` to `BETTER_AUTH_API_URL` with an optional
   * `Authorization: Bearer <BETTER_AUTH_API_KEY>` header.
   */
  async validateToken(token?: string): Promise<Record<string, any> | null> {
    if (!token) return null;

    try {
      const fetchFn = (globalThis as any).fetch;
      if (typeof fetchFn !== "function") return null;
      const res = await fetchFn(this.apiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
        },
        body: JSON.stringify({ token }),
      });

      if (!res.ok) return null;
      const data = await res.json();

      // If the provider returns an `active` flag, require it to be true.
      if (typeof data.active === "boolean") {
        if (!data.active) return null;
        return data;
      }

      // Otherwise, accept any object containing an `id` or `email`.
      if (data && (data.id || data.email)) return data;

      return null;
    } catch {
      return null;
    }
  }
}

