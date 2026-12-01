import { tmpdir } from "node:os";
import path from "node:path";

export const PORT = 3100;
export const OUTBOX = path.join(tmpdir(), "nextofkin-e2e-outbox");
