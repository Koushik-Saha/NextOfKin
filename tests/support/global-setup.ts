import type { TestProject } from "vitest/node";
import { startScratchDb } from "./scratch-db";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

export default async function setup(project: TestProject) {
  const db = await startScratchDb();
  project.provide("databaseUrl", db.url);
  return () => db.stop();
}
