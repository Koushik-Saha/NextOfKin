import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sendSms } from "@/lib/twilio";

const { create, client } = vi.hoisted(() => ({ create: vi.fn(), client: vi.fn() }));
vi.mock("twilio", () => ({
  default: (...login: string[]) => {
    client(...login);
    return { messages: { create } };
  },
}));

const sms = { to: "+12135550147", body: "hello" };
let outbox: string;

beforeEach(() => {
  create.mockReset().mockResolvedValue({});
  client.mockReset();
  outbox = mkdtempSync(path.join(tmpdir(), "nok-sms-"));
  vi.stubEnv("TWILIO_ACCOUNT_SID", "test-sid");
  vi.stubEnv("TWILIO_AUTH_TOKEN", "test-token");
  vi.stubEnv("TWILIO_FROM_NUMBER", "+15555550100");
});
afterEach(() => vi.unstubAllEnvs());

it("sends through Twilio", async () => {
  await sendSms(sms);
  expect(client).toHaveBeenCalledWith("test-sid", "test-token");
  expect(create).toHaveBeenCalledWith({ from: "+15555550100", ...sms });
});

it("writes to the outbox instead, outside production", async () => {
  vi.stubEnv("SMS_OUTBOX_DIR", outbox);
  await sendSms(sms);
  expect(create).not.toHaveBeenCalled();
  expect(JSON.parse(readFileSync(path.join(outbox, readdirSync(outbox)[0]), "utf8"))).toEqual(sms);
});

it("never uses the outbox in production: codes must not be written to disk", async () => {
  vi.stubEnv("SMS_OUTBOX_DIR", outbox);
  vi.stubEnv("NODE_ENV", "production");
  await sendSms(sms);
  expect(create).toHaveBeenCalledOnce();
  expect(readdirSync(outbox)).toEqual([]);
});

it("refuses to pretend when it is not configured", async () => {
  vi.stubEnv("TWILIO_AUTH_TOKEN", "");
  await expect(sendSms(sms)).rejects.toThrow("not configured");
});
