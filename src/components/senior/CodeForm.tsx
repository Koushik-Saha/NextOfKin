"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Btn } from "@/components/ui/Btn";
import { Field } from "@/components/ui/Field";
import { useHydrated } from "@/components/forms/useHydrated";
import { otpCodeSchema, phoneSchema } from "@/lib/validation/phone";

const RESEND_AFTER_MS = 60_000;

// Never red, never "wrong" or "invalid", and nothing typed is ever cleared (senior rules).
const notes = {
  phone: "We need the whole phone number, with the area code.",
  code: "The code is the 6 numbers in our text message.",
  wrong: "That code didn’t work. We can text you a new one.",
  locked: "Let’s take a short break. We can text you a new code in about 10 minutes.",
  later: "We couldn’t reach NextOfKin just now. It’s fine to try again in a little while.",
};

type Person = { id: string; name: string };

async function post(path: string, body: object): Promise<{ status: number; people?: Person[] }> {
  try {
    const response = await fetch(`/api/v1/auth/phone/otp/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.status !== 409) return { status: response.status };
    const { choose } = (await response.json()) as { choose: Person[] };
    return { status: 409, people: choose };
  } catch {
    return { status: 0 };
  }
}

/** S03b: the way to "Who can see my info?" without the personal link. It never opens check-in (D9). */
export function CodeForm() {
  const ready = useHydrated();
  const [step, setStep] = useState<"phone" | "code" | "choose" | "locked">("phone");
  const [people, setPeople] = useState<Person[]>([]);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [note, setNote] = useState<keyof typeof notes>();
  const [busy, setBusy] = useState(false);
  const [codesSent, setCodesSent] = useState(0);
  const [canResend, setCanResend] = useState(false);

  useEffect(() => {
    if (!codesSent) return;
    const timer = setTimeout(() => setCanResend(true), RESEND_AFTER_MS);
    return () => clearTimeout(timer);
  }, [codesSent]);

  async function sendCode() {
    const parsed = phoneSchema.safeParse(phone);
    if (!parsed.success) return setNote("phone");
    setNote(undefined);
    setBusy(true);
    const { status } = await post("request", { phone: parsed.data });
    setBusy(false);
    if (status !== 202) return setNote("later");
    setCanResend(false);
    setCodesSent((count) => count + 1);
    setStep("code");
  }

  async function enterCode(person?: string) {
    const parsed = otpCodeSchema.safeParse(code);
    if (!parsed.success) return setNote("code");
    setNote(undefined);
    setBusy(true);
    const answer = await post("verify", { phone, code: parsed.data, person });
    const { status } = answer;
    // A full page load, so the page is drawn with the new session.
    if (status === 200) {
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      return window.location.assign("/senior/who-can-see");
    }
    setBusy(false);
    if (status === 409 && answer.people) {
      setPeople(answer.people);
      return setStep("choose");
    }
    if (status === 429) return setStep("locked");
    setNote(status === 401 ? "wrong" : "later");
  }

  const submit = (run: () => Promise<void>) => (event: FormEvent) => {
    event.preventDefault();
    if (!busy) void run();
  };
  const message = (
    <p role="status" className="type-senior-body text-ink-2 empty:hidden">
      {note && notes[note]}
    </p>
  );
  const title = <h1 className="type-senior-greeting">Get a text code</h1>;

  if (step === "locked") {
    return (
      <div className="flex flex-col gap-6">
        {title}
        <p role="status" className="type-senior-body text-ink-2">
          {notes.locked}
        </p>
      </div>
    );
  }

  if (step === "choose") {
    return (
      <div className="flex flex-col gap-6">
        <h1 className="type-senior-greeting">Who are you?</h1>
        <p className="type-senior-body text-ink-2">
          This phone is set up for more than one person.
        </p>
        {people.map((person) => (
          <Btn
            key={person.id}
            variant="secondary"
            surface="senior"
            label={person.name}
            disabled={busy}
            onClick={() => void enterCode(person.id)}
          />
        ))}
        {message}
      </div>
    );
  }

  if (step === "code") {
    return (
      <form noValidate onSubmit={submit(() => enterCode())} className="flex flex-col gap-6">
        <fieldset disabled={!ready} className="contents">
          {title}
          <p className="type-senior-body text-ink-2">
            If your family set up this number, we sent you a text. It can take a minute.
          </p>
          <Field
            surface="senior"
            label="Enter the code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={12}
            value={code}
            hint="Codes last 10 minutes. 5 tries, then a 10-minute wait."
            onChange={(event) => setCode(event.target.value)}
          />
          {message}
          <Btn type="submit" surface="senior" label="Enter code" loading={busy} />
          {canResend && (
            <Btn
              variant="secondary"
              surface="senior"
              label="Text me a new code"
              disabled={busy}
              onClick={() => void sendCode()}
            />
          )}
        </fieldset>
      </form>
    );
  }

  return (
    <form noValidate onSubmit={submit(sendCode)} className="flex flex-col gap-6">
      <fieldset disabled={!ready} className="contents">
        {title}
        <p className="type-senior-body text-ink-2">
          Use this if you don’t have your personal link. We text a 6-number code to the phone your
          family set up.
        </p>
        <Field
          surface="senior"
          label="Phone number"
          type="tel"
          autoComplete="tel"
          maxLength={32}
          value={phone}
          hint="Enter the phone number your family used to set this up."
          onChange={(event) => setPhone(event.target.value)}
        />
        {message}
        <Btn type="submit" surface="senior" label="Text me a code" loading={busy} />
      </fieldset>
    </form>
  );
}
