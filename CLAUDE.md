# NextOfKin: project brief

This file guides all work in this repository. If a mock-up, a doc, or existing
code conflicts with a rule here, this file wins: follow it and report the conflict.

## 1. Product and non-negotiable rules

**"Everything your family needs about Mom or Dad — in 60 seconds."**

An adult child sets up a parent's emergency card, medication list, and key
contacts once. The senior does almost nothing: one big "I'm OK" button, or an
SMS reply. The family gets a quiet daily all-good signal, and an alert only when
a check-in is missed.

These rules are non-negotiable. If a task seems to require breaking one, stop
and ask.

1. **No passwords anywhere in the system.**
   - Children sign in by email magic link.
   - Seniors use a personal link or an SMS code.
   - Never add a password field, a senior login form, or an auth vendor.
2. **Seniors never see jargon or blame.**
   - "dashboard", "sync", "token", "profile", and "settings" are banned on
     senior screens.
   - A senior never sees an error that blames them or requires action.
3. **Senior removal of a family member is REQUEST-ONLY (decision Q3).** The
   senior asks, an Admin acts. Never build a direct senior revoke.
4. **Share links expire 30 days after creation by default and are revocable
   anytime (decision Q5).** Only the token hash is ever stored.
5. **Medical data is never silently queued offline.** A failed save keeps the
   user's input on screen with an explicit retry. One exception: an alert
   resolution may queue visibly (see the alert spec).
6. **Every view of an emergency card via a public share link is written to the
   audit log.**
7. **There are no ads and no data selling, ever.**
8. **Disclaimers appear wherever the docs require them:** not a medical device,
   not a 911 substitute, not medical advice.

## 2. Tech stack (fixed)

| Area | Choice |
| --- | --- |
| Framework | Next.js App Router + TypeScript (`strict`) |
| Styling | Tailwind CSS v4 |
| Database | PostgreSQL + Drizzle ORM |
| Auth | Hand-rolled: magic link + Twilio OTP |
| SMS | Twilio |
| Email | Resend |
| File storage | S3 with signed URLs |
| PDF | `@react-pdf/renderer` |
| Push | Web Push (VAPID) |
| App delivery | PWA |
| Tests | Vitest + Playwright |

- Do not swap or add to this stack without asking.
- Stripe is phase 5. **Never add billing code unless I ask.**

## 3. Architecture conventions (Spec §6)

Request path: component → route handler → service (`src/server`) → DB and
`src/lib` wrappers.

- **Components never call the DB.**
- **Route handlers call services in `src/server`.**
- **Services own business rules and audit writes.**
- **`src/lib` wraps every third party** (auth, db, twilio, email, storage, pdf)
  so vendors are swappable.
- **Every `/parents/:id` route checks circle membership server-side.** Never
  trust the client.
- **One parent per circle in v1.**

## 4. Design system

Sources of truth: `docs/design-system.md` and `docs/tokens.css`. If either is
missing, ask for it before building UI. Do not guess values or sample them from
mock-ups.

- **Font:** Public Sans.
- **Color:** use the token palette in `tokens.css`. Never hardcode a color.
- **Status is never conveyed by color alone.** Pair it with text or an icon.

| | Child screens | Senior screens |
| --- | --- | --- |
| Touch target | ≥ 48px | ≥ 56px |
| Body text | per `design-system.md` | ≥ 24px |
| "I'M OK" label | n/a | 40px |
| "I'M OK" button height | n/a | ≥ 120px |

Mock-ups show layout and copy; the minimums above still apply when a mock-up
draws something smaller.

## 5. Working rules for Claude

1. **Small steps.** One focused change at a time.
2. **Tests with every feature**, in the same task.
3. **Before declaring a task done, run:**

   ```sh
   npm run typecheck && npm run lint && npm test
   ```

   If it fails or cannot run, say so and show the output.
4. **End every task with a summary of the files changed.**
