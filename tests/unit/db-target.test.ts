import { describe, expect, it } from "vitest";
import { assertSafeTarget, isLocalDatabase, resolveDatabaseUrl } from "@/db/target";

const REAL = "postgresql://user@db.example.com:5432/app";
const LOCAL = "postgresql://localhost:5432/app";

describe("which database a command uses", () => {
  const file = (url: string) => ({ DATABASE_URL: url });

  it(".env.local wins over .env, even though drizzle-kit loads .env first", () => {
    expect(resolveDatabaseUrl(file(REAL), file(REAL), file(LOCAL))).toBe(LOCAL);
  });
  it("the shell wins over both files", () => {
    expect(resolveDatabaseUrl(file("postgresql://127.0.0.1/x"), file(REAL), file(LOCAL))).toBe(
      "postgresql://127.0.0.1/x",
    );
  });
  it("an empty shell value means none, and never falls through to .env", () => {
    expect(resolveDatabaseUrl(file(""), file(REAL), {})).toBeUndefined();
    expect(resolveDatabaseUrl(file(""), file(REAL), file(LOCAL))).toBeUndefined();
  });
  it("uses .env when nothing else is set", () => {
    expect(resolveDatabaseUrl({}, file(REAL), {})).toBe(REAL);
    expect(resolveDatabaseUrl({}, {}, {})).toBeUndefined();
  });
});

describe("the safety lock", () => {
  it.each([LOCAL, "postgres://me@127.0.0.1/app", "postgresql://[::1]:5432/app"])(
    "allows %s",
    (url) => {
      expect(isLocalDatabase(url)).toBe(true);
      expect(assertSafeTarget(url, {})).toBe(url);
    },
  );

  it.each([
    REAL,
    "postgresql://localhost.example.com/app",
    "postgresql://localhost@db.example.com/app",
    "postgresql://localhost/app?host=db.example.com",
    "postgresql://localhost/app?hostaddr=10.0.0.1",
    "postgresql:///app",
    "mysql://localhost/app",
    "not a url",
  ])("blocks %s", (url) => {
    expect(isLocalDatabase(url)).toBe(false);
    expect(() => assertSafeTarget(url, {})).toThrow("Refusing to run");
    expect(() => assertSafeTarget(url, { ALLOW_REMOTE_DB: "true" })).toThrow("Refusing to run");
  });

  it("opens only on purpose, and never repeats the URL, which holds a login", () => {
    expect(assertSafeTarget(REAL, { ALLOW_REMOTE_DB: "1" })).toBe(REAL);
    expect(() => assertSafeTarget(REAL, {})).not.toThrow("example.com");
    expect(() => assertSafeTarget(undefined, { ALLOW_REMOTE_DB: "1" })).toThrow("not set");
  });
});
