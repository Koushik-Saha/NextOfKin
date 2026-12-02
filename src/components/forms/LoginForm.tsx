"use client";

import { Check, Mail, Send } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { focusRing } from "@/components/ui/cx";
import { Field } from "@/components/ui/Field";
import { emailSchema } from "@/lib/validation/email";
import { useHydrated } from "./useHydrated";

const COOLDOWN_SECONDS = 60;
// Remembered on this device only, so an expired link can be replaced with one tap. The address is
// never put in the URL, and it is never a pending request: nothing is sent without a tap.
const REMEMBERED = "nextofkin:sign-in-email";

const store = {
  read: () => {
    try {
      return localStorage.getItem(REMEMBERED) ?? "";
    } catch {
      return "";
    }
  },
  write: (email: string) => {
    try {
      localStorage.setItem(REMEMBERED, email);
    } catch {
      // Private browsing: one-tap resend is simply not offered.
    }
  },
  subscribe: () => () => {},
};

const problems = {
  offline: "You’re offline, so we didn’t send a link. Connect to the internet, then try again.",
  failed: "We couldn’t send the link just now. Please try again.",
};

type Props = { next: string; expired: boolean };

export function LoginForm({ next, expired }: Props) {
  const ready = useHydrated();
  const remembered = useSyncExternalStore(store.subscribe, store.read, () => "");
  const [email, setEmail] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const [problem, setProblem] = useState<keyof typeof problems>();
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string>();
  const [wait, setWait] = useState(0);
  const [changedEmail, setChangedEmail] = useState(false);

  const waiting = wait > 0;
  useEffect(() => {
    if (!waiting) return;
    const end = Date.now() + COOLDOWN_SECONDS * 1000;
    const timer = setInterval(
      () => setWait(Math.max(0, Math.ceil((end - Date.now()) / 1000))),
      250,
    );
    return () => clearInterval(timer);
  }, [waiting]);

  async function send(address: string) {
    setProblem(undefined);
    if (!navigator.onLine) return setProblem("offline");
    setSending(true);
    try {
      const response = await fetch("/api/v1/auth/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address, next }),
      });
      if (response.status !== 202) return setProblem("failed");
      store.write(address);
      setSentTo(address);
      setWait(COOLDOWN_SECONDS);
    } catch {
      setProblem(navigator.onLine ? "failed" : "offline");
    } finally {
      setSending(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    const parsed = emailSchema.safeParse(email);
    setFieldError(
      parsed.success
        ? undefined
        : email.trim()
          ? "Enter a full email address, like sarah@example.com."
          : "Enter your email address.",
    );
    if (parsed.success) void send(parsed.data);
  }

  function changeEmail() {
    setSentTo(undefined);
    setWait(0);
    setProblem(undefined);
    setChangedEmail(true);
  }

  const problemBanner = problem && <Banner kind="warning">{problems[problem]}</Banner>;
  const different = (
    <button
      type="button"
      onClick={changeEmail}
      className={`type-body-sm min-h-(--target-child) font-bold text-primary-dark underline ${focusRing}`}
    >
      Wrong inbox? Use a different email
    </button>
  );
  const intro = (
    <p className="type-body-sm text-ink-2">
      No password. We email you a sign-in link — it works for 15 minutes, once.
    </p>
  );

  if (sentTo) {
    return (
      <div className="flex flex-col gap-3">
        {intro}
        <div
          role="status"
          className="type-body-sm flex items-start gap-3 rounded-card border-[1.5px] border-call bg-call-bg p-4 text-success-text"
        >
          <Check aria-hidden className="size-[22px] shrink-0 text-call" />
          <p className="min-w-0 break-words">
            Check your inbox — we sent a sign-in link to {sentTo}.
          </p>
        </div>
        {problemBanner}
        <Btn
          variant="secondary"
          icon={<Send />}
          label={waiting ? `Resend link in ${wait}s` : "Resend link"}
          disabled={waiting}
          loading={sending}
          onClick={() => void send(sentTo)}
        />
        {different}
      </div>
    );
  }

  const showExpired = expired && !changedEmail;
  const expiredBanner = showExpired && (
    <Banner kind="warning">This link has expired or was already used.</Banner>
  );

  if (showExpired && remembered) {
    return (
      <div className="flex flex-col gap-3">
        {intro}
        {expiredBanner}
        {problemBanner}
        <Btn
          icon={<Send />}
          label="Email me a new link"
          loading={sending}
          onClick={() => void send(remembered)}
        />
        <p className="type-caption break-words text-muted">We’ll send it to {remembered}.</p>
        {different}
      </div>
    );
  }

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-3">
      <fieldset disabled={!ready} className="contents">
        {intro}
        {expiredBanner}
        {problemBanner}
        <Field
          label="Email address"
          type="email"
          name="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={254}
          placeholder="sarah@example.com"
          value={email}
          error={fieldError}
          onChange={(event) => setEmail(event.target.value)}
        />
        <Btn type="submit" icon={<Mail />} label="Email me a sign-in link" loading={sending} />
        <p className="type-caption text-muted">
          New here? Use the same box — we’ll set up your account from the link.
        </p>
      </fieldset>
    </form>
  );
}
