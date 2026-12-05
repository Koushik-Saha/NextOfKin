import { describe, expect, it } from "vitest";
import {
  deadline,
  graceLine,
  missAlertsLine,
  personLine,
  promptLine,
  timeLine,
  type Schedule,
} from "@/components/checkin/consequences";

const on: Schedule = {
  first: "Margaret",
  checkinTime: "09:00",
  graceMinutes: 120,
  missAlertsEnabled: true,
};
const sarah = {
  name: "Sarah Ellis",
  phone: "+12135550101",
  email: "sarah@example.com",
  hasPush: false,
  channels: { push: true, sms: true, email: true },
};

describe("S13 consequence lines, from the values on screen", () => {
  it("work out the deadline on the senior's clock, past midnight too", () => {
    expect(deadline("09:00", 120)).toBe("11:00 AM");
    expect(deadline("11:30", 60)).toBe("12:30 PM");
    expect(deadline("23:00", 240)).toBe("3:00 AM");
  });

  it("say what the schedule means", () => {
    expect(timeLine(on)).toBe("Margaret’s check-in is at 9:00 AM, Margaret’s time.");
    expect(timeLine({ ...on, checkinTime: null })).toBe(
      "There is no daily check-in yet. Choose a time to start one.",
    );
    expect(graceLine(on)).toBe("If there’s no check-in by 11:00 AM, the people below are told.");
    expect(graceLine({ ...on, graceMinutes: 240 })).toBe(
      "If there’s no check-in by 1:00 PM, the people below are told.",
    );
    expect(graceLine({ ...on, missAlertsEnabled: false })).toBe(
      "If there’s no check-in by 11:00 AM, nobody is told: miss alerts are off.",
    );
    expect(missAlertsLine({ ...on, missAlertsEnabled: false })).toBe(
      "If Margaret misses a check-in, nobody will be told.",
    );
  });

  it("say whether the morning text can go out", () => {
    expect(promptLine(on, true, true)).toBe(
      "Margaret gets a text at 9:00 AM with a link to tap, and can reply OK instead.",
    );
    expect(promptLine(on, true, false)).toBe(
      "Margaret has no phone number yet, so no text can go out. The link page still works.",
    );
    expect(promptLine(on, false, true)).toBe("No text. Margaret checks in from the link page.");
  });

  it("name only the ways that can really reach each person", () => {
    expect(personLine(on, sarah)).toBe(
      "Sarah will get a text and an email if there’s no check-in by 11:00 AM.",
    );
    expect(personLine(on, { ...sarah, hasPush: true })).toBe(
      "Sarah will get a phone alert, a text and an email if there’s no check-in by 11:00 AM.",
    );
    expect(personLine(on, { ...sarah, phone: null })).toBe(
      "Sarah will get an email if there’s no check-in by 11:00 AM. Texts need a phone number.",
    );
    expect(personLine(on, { ...sarah, channels: { push: false, sms: false, email: false } })).toBe(
      "Sarah won’t be told: nothing that can reach them is on.",
    );
    expect(personLine({ ...on, missAlertsEnabled: false }, sarah)).toBe(
      "Sarah won’t be told: miss alerts are off.",
    );
    expect(
      personLine(on, {
        name: "Ana",
        phone: "+12135550111",
        email: null,
        notifyOnMiss: false,
        channels: { sms: true, email: true },
      }),
    ).toBe("Ana won’t be told.");
  });
});
