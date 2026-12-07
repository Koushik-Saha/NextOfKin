import { readdirSync } from "node:fs";
import path from "node:path";
import { PORT } from "./env";

// Step 21: `next dev` compiles each page and route the first time it is asked for. Under a full
// parallel run, a request that arrives while its route is still compiling can be dropped (seen on
// the first POST to /documents: logged, never answered). So every page and route is asked for
// once, one at a time, before any test starts. Any answer will do: this only compiles them.

const APP = path.join(process.cwd(), "src/app");
const SAMPLE_ID = "00000000-0000-4000-8000-000000000000";

function addresses(dir = APP): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return addresses(full);
    if (!/^(page\.tsx|route\.ts|route\.dev\.ts)$/.test(entry.name)) return [];
    const address = path
      .dirname(full)
      .slice(APP.length)
      .split(path.sep)
      .filter((part) => !/^\(.*\)$/.test(part))
      .map((part) =>
        part.startsWith("[...")
          ? "x"
          : part.startsWith("[")
            ? part === "[step]"
              ? "1"
              : SAMPLE_ID
            : part,
      )
      .join("/");
    return [address || "/"];
  });
}

export default async function warmUp() {
  const base = `http://localhost:${PORT}`;
  for (const address of [...new Set(addresses())].sort()) {
    // HEAD compiles the route without running anything that writes; redirects are not followed.
    await fetch(base + address, { method: "HEAD", redirect: "manual" }).catch(() => undefined);
  }
}
