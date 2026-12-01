import { ConfigService } from "@nestjs/config";
import { BetterAuthService } from "./better-auth.service";

describe("BetterAuthService", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it("throws startup error when BETTER_AUTH_API_URL is missing", () => {
    const configMock = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService;

    expect(() => new BetterAuthService(configMock)).toThrow(
      "BETTER_AUTH_API_URL is not configured",
    );
  });

  it("throws startup error when BETTER_AUTH_API_URL is blank", () => {
    const configMock = {
      get: jest.fn().mockReturnValue("   "),
    } as unknown as ConfigService;

    expect(() => new BetterAuthService(configMock)).toThrow(
      "BETTER_AUTH_API_URL is not configured",
    );
  });

  it("validates token via configured auth provider endpoint", async () => {
    const configMock = {
      get: jest.fn((key: string) => {
        if (key === "BETTER_AUTH_API_URL") return "https://auth.example.com/introspect";
        if (key === "BETTER_AUTH_API_KEY") return "provider-key";
        return undefined;
      }),
    } as unknown as ConfigService;

    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ active: true, id: "acc-1", email: "a@b.com" }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const service = new BetterAuthService(configMock);
    const result = await service.validateToken("valid-token");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://auth.example.com/introspect",
      expect.objectContaining({
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer provider-key",
        },
        body: JSON.stringify({ token: "valid-token" }),
      }),
    );
    expect(result).toEqual({ active: true, id: "acc-1", email: "a@b.com" });
  });

  it("returns null when provider marks token inactive", async () => {
    const configMock = {
      get: jest.fn((key: string) =>
        key === "BETTER_AUTH_API_URL" ? "https://auth.example.com/introspect" : undefined,
      ),
    } as unknown as ConfigService;

    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ active: false, id: "acc-1" }),
    }) as unknown as typeof fetch;

    const service = new BetterAuthService(configMock);
    await expect(service.validateToken("revoked-token")).resolves.toBeNull();
  });
});
