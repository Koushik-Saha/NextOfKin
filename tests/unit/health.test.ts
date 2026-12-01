import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";
import { isDbConfigured, pingDb } from "@/lib/db";

vi.mock("@/lib/db", () => ({ isDbConfigured: vi.fn(), pingDb: vi.fn() }));

describe("GET /api/health", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  it("returns ok without touching the database when none is configured", async () => {
    vi.mocked(isDbConfigured).mockReturnValue(false);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(pingDb).not.toHaveBeenCalled();
  });

  it("pings the database when one is configured", async () => {
    vi.mocked(isDbConfigured).mockReturnValue(true);
    vi.mocked(pingDb).mockResolvedValue();
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(pingDb).toHaveBeenCalledOnce();
  });

  it("returns 503 without leaking details when the ping fails", async () => {
    vi.mocked(isDbConfigured).mockReturnValue(true);
    vi.mocked(pingDb).mockRejectedValue(new Error("connect ECONNREFUSED db.internal:5432"));
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false });
  });

  it("is never cached", async () => {
    vi.mocked(isDbConfigured).mockReturnValue(false);
    expect((await GET()).headers.get("Cache-Control")).toBe("no-store");
  });
});
