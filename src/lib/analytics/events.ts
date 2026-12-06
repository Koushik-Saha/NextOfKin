// Step 20: every custom analytics event, by name, with the only data each may carry. Nothing here
// can hold a name, a medical detail or a message. docs/analytics-events.md lists the same events.

export type AnalyticsEvents = {
  /** A new account's first sign-in (the magic link created it). */
  signup_completed: undefined;
  /** A wizard step saved (1 Profile … 5 Family). */
  wizard_step_completed: { step: 1 | 2 | 3 | 4 | 5 };
  /** A share link made for the emergency card. */
  card_shared: undefined;
  /** Today's check-in answered for the first time: the I'M OK button ("link") or a text ("sms"). */
  checkin_responded: { method: "link" | "sms" };
  /** A missed check-in alert marked resolved. */
  alert_resolved: undefined;
  /** The card PDF or the full JSON export made for a family member. */
  export_downloaded: undefined;
};

export type AnalyticsEvent = keyof AnalyticsEvents;

export const ANALYTICS_EVENTS = [
  "signup_completed",
  "wizard_step_completed",
  "card_shared",
  "checkin_responded",
  "alert_resolved",
  "export_downloaded",
] as const satisfies readonly AnalyticsEvent[];
