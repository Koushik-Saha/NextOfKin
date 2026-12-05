/**
 * The all-clear after a late check-in (Step 13, Wires §4 note 6), kept as its own module so the
 * check-in answer does not depend on the whole escalation engine. Called at most once per day, by
 * whichever answer flipped the missed day to okay.
 */
export { sendAllClear } from "./escalation";
