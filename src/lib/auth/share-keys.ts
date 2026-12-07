import { createHash } from "node:crypto";

/** A share link's token is shown once; only this hash is stored (rule 4). */
export const hashShareToken = (token: string) =>
  createHash("sha256").update(`share:${token}`).digest("base64url");
