"use client";

import { AlarmClock, BellRing, Send, Users, WifiOff } from "lucide-react";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { send } from "@/components/forms/api";
import { Segmented } from "@/components/forms/Segmented";
import { useHydrated } from "@/components/forms/useHydrated";
import { useOnline } from "@/components/emergency-card/OnlineState";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { SectionLabel } from "@/components/ui/CardSection";
import { cx } from "@/components/ui/cx";
import { Dialog } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import type { VerbObject } from "@/components/ui/verb-object";
import { formatTime } from "@/components/meds/format";
import type { CheckinSettings } from "@/server/checkin-settings";
import {
  graceLine,
  missAlertsLine,
  personLine,
  promptLine,
  timeLine,
  type Schedule,
} from "./consequences";
import { statusText, useAutoSave, type SaveOutcome, type SaveState } from "./useAutoSave";

const GRACE = [
  { value: "60", label: "1 hour" },
  { value: "120", label: "2 hours" },
  { value: "240", label: "4 hours" },
] as const;

type Ask = { consequence: string; confirmLabel: VerbObject; run: () => Promise<unknown> };
type Props = { parentId: string; isAdmin: boolean; settings: CheckinSettings };

/** Sends one change; 409 means "nobody would be told", which the screen asks about first. */
async function save(url: string, method: string, body: object): Promise<SaveOutcome> {
  if (!navigator.onLine) return "offline";
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!response) return navigator.onLine ? "failed" : "offline";
  if (response.status === 409) return "confirm";
  return response.ok ? "ok" : "failed";
}

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const noSubscribe = () => () => {};

function Status({ status }: { status: SaveState }) {
  const text = statusText(status);
  if (!text) return null;
  return (
    <p
      role={status.state === "error" ? "alert" : "status"}
      className={cx(
        "type-caption font-bold",
        status.state === "error" ? "text-alert-text" : "text-ink-2",
      )}
    >
      {text}
    </p>
  );
}

function Consequence({ children }: { children: ReactNode }) {
  return <p className="type-body-sm text-ink-2">{children}</p>;
}

function Toggle({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={cx(
        "type-body flex min-h-(--target-child) items-center gap-3",
        disabled && "text-disabled-text",
      )}
    >
      <input
        type="checkbox"
        className="size-6 shrink-0 accent-primary"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}

/**
 * S13 (Wires S13, decision D7: notification preferences live here, nowhere else). Each control
 * saves itself and says what it means. Turning things off so that nobody would hear about a missed
 * check-in asks first.
 */
export function CheckinSettingsScreen({ parentId, isAdmin, settings }: Props) {
  const online = useOnline();
  const ready = useHydrated();
  const locked = !isAdmin || !online || !ready;
  const first = settings.fullName.trim().split(/\s+/)[0] ?? settings.fullName;
  const url = `/api/v1/parents/${parentId}/checkin-settings`;
  const prefsUrl = `/api/v1/parents/${parentId}/notification-preferences`;
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);

  const time = useAutoSave(
    settings.checkinTime ?? "",
    (checkinTime) => save(url, "PATCH", { checkinTime, browserTimezone: browserZone() }),
    (value) => (value ? formatTime(value) : "no time"),
  );
  // Typed here, saved when the field is left, so a half-typed time is never sent.
  const [timeDraft, setTimeDraft] = useState(time.value);
  async function commitTime() {
    if (!/^\d{2}:\d{2}$/.test(timeDraft) || timeDraft === time.lastSaved()) return;
    if ((await time.commit(timeDraft)) !== "ok") setTimeDraft(time.lastSaved());
  }
  const grace = useAutoSave(
    String(settings.graceMinutes) as (typeof GRACE)[number]["value"],
    (value) => save(url, "PATCH", { graceMinutes: Number(value) }),
    (value) => GRACE.find((g) => g.value === value)!.label,
  );
  const prompt = useAutoSave(
    settings.smsPromptEnabled,
    (smsPromptEnabled) => save(url, "PATCH", { smsPromptEnabled }),
    (on) => (on ? "on" : "off"),
  );
  const alerts = useAutoSave(
    settings.missAlertsEnabled,
    (missAlertsEnabled, confirmed) =>
      save(url, "PATCH", {
        missAlertsEnabled,
        ...(confirmed ? { confirmNoAlerts: true } : {}),
      }),
    (on) => (on ? "on" : "off"),
  );

  const schedule: Schedule = {
    first,
    checkinTime: (/^\d{2}:\d{2}$/.test(timeDraft) ? timeDraft : time.value) || null,
    graceMinutes: Number(grace.value),
    missAlertsEnabled: alerts.value,
  };

  /** Asks before a change that would leave nobody to tell; on yes, saves it again, confirmed. */
  function confirmOff(retry: () => Promise<unknown>) {
    setAsk({
      consequence: `If ${first} misses a check-in, nobody will be told. Turn this off anyway?`,
      confirmLabel: "Turn off alerts",
      run: retry,
    });
  }

  async function toggleAlerts(on: boolean) {
    if (!on) {
      // The master switch always asks first (Wires S13).
      setAsk({
        consequence: `If ${first} misses a check-in, nobody will be told — not you, not the family, not the emergency contacts. Turn off miss alerts?`,
        confirmLabel: "Turn off alerts",
        run: () => alerts.commit(false, true),
      });
      return;
    }
    await alerts.commit(true);
  }

  // The browser's zone is only known once the page runs here, never on the server.
  const mine = useSyncExternalStore(noSubscribe, browserZone, () => null);
  const zone = settings.seniorTimezone ?? settings.setupTimezone;

  return (
    <div className="flex flex-col gap-6">
      {isAdmin && !online && (
        <p role="status" className="type-caption flex items-start gap-2 font-bold text-ink-2">
          <WifiOff aria-hidden className="size-4 shrink-0" />
          You’re offline, so changes are paused until you’re connected.
        </p>
      )}

      {mine && settings.seniorTimezone && settings.seniorTimezone !== mine && (
        <Banner kind="info">
          Times here are {first}’s time ({settings.seniorTimezone}). Your device is on {mine}.
        </Banner>
      )}
      {mine && !settings.seniorTimezone && (
        <Banner kind="warning">
          {settings.setupTimezone
            ? `${first}’s phone hasn’t told us its time zone yet, so times use ${settings.setupTimezone}, where this was set up, until ${first} opens their link.`
            : `${first}’s phone hasn’t told us its time zone yet. Choose a check-in time here and times will use yours (${mine}) until ${first} opens their link.`}
        </Banner>
      )}

      <section aria-label="Schedule" className="flex flex-col gap-4">
        <SectionLabel icon={<AlarmClock />}>Schedule</SectionLabel>
        <div className="flex flex-col gap-2 rounded-card bg-card p-4 shadow-card">
          <Field
            label={`Check-in time (${first}’s time${zone ? `, ${zone}` : ""})`}
            type="time"
            value={timeDraft}
            disabled={locked}
            onChange={(e) => setTimeDraft(e.target.value)}
            onBlur={() => void commitTime()}
            onKeyDown={(e) => e.key === "Enter" && void commitTime()}
          />
          <Consequence>{timeLine(schedule)}</Consequence>
          <Status status={time.status} />
        </div>
        <div className="flex flex-col gap-2 rounded-card bg-card p-4 shadow-card">
          <fieldset disabled={locked}>
            <Segmented
              label="How long to wait before telling anyone"
              options={GRACE}
              value={grace.value}
              onChange={(value) => void grace.commit(value)}
            />
          </fieldset>
          <Consequence>{graceLine(schedule)}</Consequence>
          <Status status={grace.status} />
        </div>
        <div className="flex flex-col gap-2 rounded-card bg-card p-4 shadow-card">
          <Toggle
            label="Send a text with a link to tap, and the link page"
            checked={prompt.value}
            disabled={locked}
            onChange={(on) => void prompt.commit(on)}
          />
          <Consequence>{promptLine(schedule, prompt.value, Boolean(settings.phone))}</Consequence>
          <Status status={prompt.status} />
        </div>
      </section>

      <section aria-label="Who is told" className="flex flex-col gap-4">
        <SectionLabel icon={<BellRing />}>Who is told about a missed check-in</SectionLabel>
        <div className="flex flex-col gap-2 rounded-card bg-card p-4 shadow-card">
          <Toggle
            label="Miss alerts"
            checked={alerts.value}
            disabled={locked}
            onChange={(on) => void toggleAlerts(on)}
          />
          <Consequence>{missAlertsLine(schedule)}</Consequence>
          <Status status={alerts.status} />
        </div>
        {settings.admins.map((admin) => (
          <AdminRow
            key={admin.membershipId}
            admin={admin}
            schedule={schedule}
            locked={locked}
            prefsUrl={prefsUrl}
            confirmOff={confirmOff}
          />
        ))}
        {settings.contacts.length > 0 && (
          <SectionLabel icon={<Users />}>Emergency contacts</SectionLabel>
        )}
        {settings.contacts.map((contact) => (
          <ContactRow
            key={contact.id}
            contact={contact}
            schedule={schedule}
            locked={locked}
            prefsUrl={prefsUrl}
            confirmOff={confirmOff}
          />
        ))}
        <p className="type-caption text-muted">
          Viewers are never sent alerts. Emergency contacts can get texts and email, not phone
          alerts.
        </p>
      </section>

      {isAdmin && <TestAlert parentId={parentId} disabled={locked} />}

      <Dialog
        open={ask !== null}
        variant="confirm-destructive"
        consequence={ask?.consequence ?? ""}
        confirmLabel={ask?.confirmLabel ?? "Turn off alerts"}
        loading={busy}
        onConfirm={() => {
          if (!ask) return;
          setBusy(true);
          void ask.run().finally(() => {
            setBusy(false);
            setAsk(null);
          });
        }}
        onCancel={() => setAsk(null)}
      />
    </div>
  );
}

type RowProps = {
  schedule: Schedule;
  locked: boolean;
  prefsUrl: string;
  confirmOff: (retry: () => Promise<unknown>) => void;
};

/** One channel switch in the matrix; asks first when it would leave nobody to be told. */
function useChannel(
  prefsUrl: string,
  target: "member" | "contact",
  id: string,
  channel: "push" | "sms" | "email" | "master",
  saved: boolean,
  confirmOff: RowProps["confirmOff"],
) {
  const control = useAutoSave(
    saved,
    (enabled, confirmed) =>
      save(prefsUrl, "PUT", {
        target,
        id,
        channel,
        enabled,
        ...(confirmed ? { confirmNoAlerts: true } : {}),
      }),
    (on) => (on ? "on" : "off"),
  );
  async function change(enabled: boolean) {
    if ((await control.commit(enabled)) === "confirm")
      confirmOff(() => control.commit(enabled, true));
  }
  return { ...control, change };
}

function AdminRow({ admin, ...row }: RowProps & { admin: CheckinSettings["admins"][number] }) {
  const push = useChannel(
    row.prefsUrl,
    "member",
    admin.membershipId,
    "push",
    admin.channels.push,
    row.confirmOff,
  );
  const sms = useChannel(
    row.prefsUrl,
    "member",
    admin.membershipId,
    "sms",
    admin.channels.sms,
    row.confirmOff,
  );
  const email = useChannel(
    row.prefsUrl,
    "member",
    admin.membershipId,
    "email",
    admin.channels.email,
    row.confirmOff,
  );
  const [phone, setPhone] = useState(admin.phone);
  const statuses = [push.status, sms.status, email.status];
  return (
    <div className="flex flex-col gap-1 rounded-card bg-card p-4 shadow-card">
      <p className="type-body font-bold">
        {admin.name}
        {admin.isYou && <span className="font-normal text-muted"> (you)</span>}
        <span className="type-caption font-normal text-muted"> · Admin</span>
      </p>
      <Toggle
        label="Phone alert"
        checked={push.value}
        disabled={row.locked}
        onChange={(on) => void push.change(on)}
      />
      <Toggle
        label="Text"
        checked={sms.value}
        disabled={row.locked}
        onChange={(on) => void sms.change(on)}
      />
      <Toggle
        label="Email"
        checked={email.value}
        disabled={row.locked}
        onChange={(on) => void email.change(on)}
      />
      <Consequence>
        {personLine(row.schedule, {
          name: admin.name,
          phone,
          email: admin.email,
          hasPush: admin.hasPush,
          channels: { push: push.value, sms: sms.value, email: email.value },
        })}
      </Consequence>
      {statuses.map((status, index) => (
        <Status key={index} status={status} />
      ))}
      {admin.isYou && <OwnPhone phone={phone} disabled={row.locked} onSaved={setPhone} />}
    </div>
  );
}

function ContactRow({
  contact,
  ...row
}: RowProps & { contact: CheckinSettings["contacts"][number] }) {
  const master = useChannel(
    row.prefsUrl,
    "contact",
    contact.id,
    "master",
    contact.notifyOnMiss,
    row.confirmOff,
  );
  const sms = useChannel(
    row.prefsUrl,
    "contact",
    contact.id,
    "sms",
    contact.channels.sms,
    row.confirmOff,
  );
  const email = useChannel(
    row.prefsUrl,
    "contact",
    contact.id,
    "email",
    contact.channels.email,
    row.confirmOff,
  );
  const first = contact.name.trim().split(/\s+/)[0] ?? contact.name;
  return (
    <div className="flex flex-col gap-1 rounded-card bg-card p-4 shadow-card">
      <p className="type-body font-bold">
        {contact.name}
        <span className="type-caption font-normal text-muted"> · {contact.relationship}</span>
      </p>
      <Toggle
        label={`Tell ${first} about a missed check-in`}
        checked={master.value}
        disabled={row.locked}
        onChange={(on) => void master.change(on)}
      />
      {master.value && (
        <div className="flex flex-col pl-9">
          <Toggle
            label="Text"
            checked={sms.value}
            disabled={row.locked}
            onChange={(on) => void sms.change(on)}
          />
          <Toggle
            label={contact.email ? "Email" : "Email (no address on file)"}
            checked={email.value && Boolean(contact.email)}
            disabled={row.locked || !contact.email}
            onChange={(on) => void email.change(on)}
          />
        </div>
      )}
      <Consequence>
        {personLine(row.schedule, {
          name: contact.name,
          phone: contact.phone,
          email: contact.email,
          notifyOnMiss: master.value,
          channels: { sms: sms.value, email: email.value },
        })}
      </Consequence>
      {[master.status, sms.status, email.status].map((status, index) => (
        <Status key={index} status={status} />
      ))}
    </div>
  );
}

/** The Admin's own number, so alert texts can reach them. Saved with its own button. */
function OwnPhone({
  phone,
  disabled,
  onSaved,
}: {
  phone: string | null;
  disabled: boolean;
  onSaved: (phone: string | null) => void;
}) {
  const [value, setValue] = useState(phone ?? "");
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<SaveState>({ state: "idle" });
  async function submit() {
    setStatus({ state: "saving" });
    setError(undefined);
    const result = await send("/api/v1/me", "PATCH", { phone: value });
    if (!result.ok) {
      setStatus({ state: "idle" });
      if (result.fields?.phone) return setError(result.fields.phone);
      return setStatus({
        state: "error",
        message:
          result.problem === "offline"
            ? "You’re offline, so your number didn’t save."
            : "Your number didn’t save. Please try again.",
      });
    }
    setStatus({ state: "saved" });
    onSaved(value.trim() ? value : null);
  }
  return (
    <div className="mt-2 flex flex-col gap-2">
      <Field
        label="Your phone, for alert texts"
        type="tel"
        autoComplete="tel"
        value={value}
        error={error}
        disabled={disabled}
        onChange={(e) => setValue(e.target.value)}
      />
      <Btn
        variant="secondary"
        label="Save your phone"
        disabled={disabled}
        loading={status.state === "saving"}
        onClick={() => void submit()}
      />
      <Status status={status} />
    </div>
  );
}

/** S13: proves the alert path works, to the person pressing it and nobody else. */
function TestAlert({ parentId, disabled }: { parentId: string; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ kind: "info" | "warning"; text: string } | null>(null);
  async function run() {
    setBusy(true);
    setResult(null);
    const response = await fetch(`/api/v1/parents/${parentId}/checkin-settings/test-alert`, {
      method: "POST",
    }).catch(() => null);
    setBusy(false);
    if (response?.status === 429)
      return setResult({
        kind: "warning",
        text: "You’ve sent 3 tests this hour. Please try again later.",
      });
    if (!response?.ok)
      return setResult({ kind: "warning", text: "The test didn’t send. Please try again." });
    const sent = (await response.json()) as { sms: boolean; email: boolean };
    setResult({
      kind: "info",
      text: sent.sms
        ? "Sent a test text and a test email to you, and nobody else."
        : "Sent a test email to you, and nobody else. Add your phone above to test texts too.",
    });
  }
  return (
    <section aria-label="Test" className="flex flex-col gap-3">
      <SectionLabel icon={<Send />}>Test</SectionLabel>
      {result && <Banner kind={result.kind}>{result.text}</Banner>}
      <Btn
        variant="secondary"
        icon={<Send />}
        label="Send a test alert"
        disabled={disabled}
        loading={busy}
        onClick={() => void run()}
      />
    </section>
  );
}
