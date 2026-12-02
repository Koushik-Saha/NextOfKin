import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const OWNER = "nextofkin-owner.pid";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Stops and removes throwaway servers whose test run has ended without cleaning up (a killed run,
 * for example). A server whose owner is still running is never touched.
 */
function sweepOrphans() {
  for (const name of readdirSync(tmpdir())) {
    if (!name.startsWith("nok-pg-")) continue;
    const dir = path.join(tmpdir(), name);
    const ownerFile = path.join(dir, OWNER);
    if (!existsSync(ownerFile) || alive(Number(readFileSync(ownerFile, "utf8")))) continue;
    try {
      execFileSync("pg_ctl", ["-D", dir, "-m", "immediate", "-w", "stop"], { stdio: "ignore" });
    } catch {
      // Already stopped.
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Uses TEST_DATABASE_URL's server (CI), or starts a private Postgres in a temp folder. */
async function startServer(): Promise<{ url: string; stop: () => void }> {
  const given = process.env.TEST_DATABASE_URL;
  if (given) {
    if (!isLocalDatabase(given)) throw new Error("TEST_DATABASE_URL must be on this computer");
    return { url: given, stop: () => {} };
  }
  sweepOrphans();
  const dir = mkdtempSync(path.join(tmpdir(), "nok-pg-"));
  const port = await freePort();
  const run = (command: string, args: string[]) =>
    execFileSync(command, args, { stdio: ["ignore", "ignore", "pipe"] });
  try {
    run("initdb", ["-D", dir, "-U", "tester", "-A", "trust", "-E", "UTF8", "--locale=C"]);
    writeFileSync(path.join(dir, OWNER), String(process.pid));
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

const PREFIX = "nok_scratch_";

async function onServer(url: string, statement: string): Promise<{ datname: string }[]> {
  const client = new Client({ connectionString: url });
  await client.connect();
  return client
    .query<{ datname: string }>(statement)
    .then((result) => result.rows)
    .finally(() => client.end());
}

const withDatabase = (url: string, name: string) =>
  Object.assign(new URL(url), { pathname: `/${name}` }).toString();

/** A new, empty database with every migration applied. It never looks at DATABASE_URL or .env. */
export async function startScratchDb(): Promise<ScratchDb> {
  const server = await startServer();
  const name = PREFIX + randomBytes(6).toString("hex");
  const stop = async () => {
    try {
      // Copies are named after the original, so this removes them too.
      const all = await onServer(
        server.url,
        `select datname from pg_database where datname like '${name}%'`,
      );
      for (const { datname } of all)
        await onServer(server.url, `drop database ${datname} with (force)`);
    } finally {
      server.stop();
    }
  };
  try {
    await onServer(server.url, `create database ${name}`);
    const url = withDatabase(server.url, name);
    const client = new Client({ connectionString: url });
    await client.connect();
    await migrate(drizzle(client), { migrationsFolder: "src/db/migrations" }).finally(() =>
      client.end(),
    );
    return { url, stop };
  } catch (error) {
    // A failing migration must not leave a server running.
    await stop();
    throw error;
  }
}

/** A private copy, so test files running side by side can never see or disturb each other's data. */
export async function copyScratchDb(url: string): Promise<string> {
  const original = new URL(url).pathname.slice(1);
  const copy = `${original}_${randomBytes(4).toString("hex")}`;
  await onServer(withDatabase(url, "postgres"), `create database ${copy} template ${original}`);
  return withDatabase(url, copy);
}
