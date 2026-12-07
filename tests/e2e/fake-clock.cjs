/* eslint-disable @typescript-eslint/no-require-imports */
// Step 21: the e2e server's clock, for the golden path only. Loaded into `next dev` with
// NODE_OPTIONS=--require (tests/e2e/server.ts); never part of the app. The server's time is the
// real time plus the offset (ms) written to NOK_CLOCK_FILE, so a test moves the server to "the
// next day at 11:00" without waiting. No file, or 0, is the real time. Every server process reads
// the same file, so they all agree.
const { readFileSync } = require("node:fs");

const FILE = process.env.NOK_CLOCK_FILE;
if (FILE) {
  const RealDate = Date;
  const realNow = RealDate.now.bind(RealDate);
  let offset = 0;
  let readAt = -Infinity;
  const now = () => {
    const real = realNow();
    // Re-read at most every 25 ms: the test waits a little longer than that after a change.
    if (real - readAt > 25) {
      readAt = real;
      try {
        offset = Number(readFileSync(FILE, "utf8")) || 0;
      } catch {
        offset = 0;
      }
    }
    return real + offset;
  };

  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(now());
      else super(...args);
    }
    static now() {
      return now();
    }
    // A Date made before this loaded, or by code that kept the real one, is still a Date.
    static [Symbol.hasInstance](value) {
      return value instanceof RealDate;
    }
  }
  // Its own copies of parse and UTC: Next's dev server rebuilds Date from its own properties.
  for (const name of Object.getOwnPropertyNames(RealDate)) {
    if (!Object.hasOwn(FakeDate, name)) {
      Object.defineProperty(FakeDate, name, Object.getOwnPropertyDescriptor(RealDate, name));
    }
  }
  // Date() called without `new` gives a string, as the real one does.
  globalThis.Date = new Proxy(FakeDate, {
    apply: () => new RealDate(now()).toString(),
  });
}
