import { runSeed } from "./demo-seed";

// `npm run db:seed` (Step 22): the demo family. Needs SEED_DEMO=true, and a database on this
// computer unless ALLOW_REMOTE_DB=1 is also set.
runSeed().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Seeding failed");
  process.exit(1);
});
