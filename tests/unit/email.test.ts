import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sendEmail } from "@/lib/email";

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
  },
}));

const email = { to: "a@example.com", subject: "Hi", text: "t", html: "<p>t</p>" };
let outbox: string;

beforeEach(() => {
  send.mockReset().mockResolvedValue({ data: { id: "1" }, error: null });
  outbox = mkdtempSync(path.join(tmpdir(), "nok-outbox-"));
  vi.stubEnv("RESEND_API_KEY", "test");
  vi.stubEnv("EMAIL_FROM", "NextOfKin <hello@example.com>");
});
afterEach(() => vi.unstubAllEnvs());

it("sends through Resend", async () => {
  await sendEmail(email);
  expect(send).toHaveBeenCalledWith({ from: "NextOfKin <hello@example.com>", ...email });
});

it("treats an error answer as a failure", async () => {
  send.mockResolvedValue({ data: null, error: { name: "invalid_to", message: "a@example.com" } });
  await expect(sendEmail(email)).rejects.toThrow("invalid_to");
});

it("writes to the outbox instead of sending, outside production", async () => {
  vi.stubEnv("EMAIL_OUTBOX_DIR", outbox);
  await sendEmail(email);
  expect(send).not.toHaveBeenCalled();
  expect(JSON.parse(readFileSync(path.join(outbox, readdirSync(outbox)[0]), "utf8"))).toEqual(
    email,
  );
});

it("never uses the outbox in production: links must not be written to disk", async () => {
  vi.stubEnv("EMAIL_OUTBOX_DIR", outbox);
  vi.stubEnv("NODE_ENV", "production");
  await sendEmail(email);
  expect(send).toHaveBeenCalledOnce();
  expect(readdirSync(outbox)).toEqual([]);
});

it("refuses to pretend when it is not configured", async () => {
  vi.stubEnv("RESEND_API_KEY", "");
  await expect(sendEmail(email)).rejects.toThrow("must be set");
});
