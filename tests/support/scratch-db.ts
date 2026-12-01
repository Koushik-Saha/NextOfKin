import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { isLocalDatabase } from "../../src/db/target";

export type ScratchDb = { url: string; stop: () => Promise<void> };

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

/** Uses TEST_DATABASE_URL's server (CI), or starts a private Postgres in a temp folder. */
async function startServer(): Promise<{ url: string; stop: () => void }> {
  const given = process.env.TEST_DATABASE_URL;
  if (given) {
    if (!isLocalDatabase(given)) throw new Error("TEST_DATABASE_URL must be on this computer");
    return { url: given, stop: () => {} };
  }
  const dir = mkdtempSync(path.join(tmpdir(), "nok-pg-"));
  const port = await freePort();
  const run = (command: string, args: string[]) =>
    execFileSync(command, args, { stdio: ["ignore", "ignore", "pipe"] });
  try {
    run("initdb", ["-D", dir, "-U", "tester", "-A", "trust", "-E", "UTF8", "--locale=C"]);
    const options = `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c fsync=off`;
    run("pg_ctl", ["-D", dir, "-o", options, "-l", path.join(dir, "log"), "-w", "start"]);
  } catch (cause) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error("Tests need Postgres: install it locally, or set TEST_DATABASE_URL", { cause });
  }
  return {
    url: `postgresql://tester@127.0.0.1:${port}/postgres`,
    stop: () => {
      run("pg_ctl", ["-D", dir, "-m", "immediate", "-w", "stop"]);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** A new, empty database with every migration applied. It never looks at DATABASE_URL or .env. */
export async function startScratchDb(): Promise<ScratchDb> {
  const server = await startServer();
  const name = `nok_scratch_${randomBytes(6).toString("hex")}`;
  const admin = async (statement: string) => {
    const client = new Client({ connectionString: server.url });
    await client.connect();
    await client.query(statement).finally(() => client.end());
  };
  await admin(`create database ${name}`);
  const url = new URL(server.url);
  url.pathname = `/${name}`;

  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  await migrate(drizzle(client), { migrationsFolder: "src/db/migrations" }).finally(() =>
    client.end(),
  );

  return {
    url: url.toString(),
    stop: async () => {
      await admin(`drop database if exists ${name} with (force)`);
      server.stop();
    },
  };
}
