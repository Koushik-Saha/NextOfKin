import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { inject } from "vitest";
import { copyScratchDb } from "./scratch-db";

// Everything the code under test reads is set here, so no real service can be reached.
process.env.DATABASE_URL = await copyScratchDb(inject("databaseUrl"));
process.env.APP_URL = "http://localhost:3000";
process.env.SESSION_SECRET = "test-only-session-secret-0123456789abcdef";
process.env.CRON_SECRET = "test-only-cron-secret-0123456789abcdefghij";
process.env.MAGIC_LINK_SECRET = "test-only-magic-link-secret-0123456789abc";
delete process.env.RESEND_API_KEY;
delete process.env.EMAIL_OUTBOX_DIR;
delete process.env.SMS_OUTBOX_DIR;
delete process.env.TWILIO_ACCOUNT_SID;
// Uploaded files go to a private temp folder instead of S3.
process.env.STORAGE_LOCAL_DIR = mkdtempSync(path.join(tmpdir(), "nok-files-"));
