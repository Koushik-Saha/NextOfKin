"use client";

import { Copy, Home, Link2, UserPlus } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState, useSyncExternalStore } from "react";
import { send, SAVE_PROBLEMS, type SaveResult } from "@/components/forms/api";
import { Segmented } from "@/components/forms/Segmented";
import { WizardFrame, stepUrl } from "@/components/forms/WizardFrame";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { SectionLabel } from "@/components/ui/CardSection";
import { Field } from "@/components/ui/Field";
import { fieldErrors, inviteSchema } from "@/lib/validation/parent";
import { displayPhone, firstName, seniorLinkKey, type WizardParent } from "./shared";

const ROLES = [
  {
    value: "viewer",
    label: "Viewer",
    description:
      "Can see the emergency card, medications and documents, but can’t change anything.",
  },
  {
    value: "admin",
    label: "Admin",
    description: "Can see and change everything, and invite or remove people.",
  },
] as const;
const GRACE = [
  { value: "60", label: "1 hour" },
  { value: "120", label: "2 hours" },
  { value: "240", label: "4 hours" },
] as const;

function CopyButton({ text, what }: { text: string; what: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Btn
      variant="secondary"
      icon={<Copy />}
      label={copied ? "Copied" : `Copy ${what}`}
      onClick={() =>
        void navigator.clipboard.writeText(text).then(
          () => setCopied(true),
          () => setCopied(false),
        )
      }
    />
  );
}

/** The QR code in the page's own ink and card colors, so no color is written here. */
function QrCode({ text, label }: { text: string; label: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    void QRCode.toString(text, { type: "svg", margin: 1 }).then((code) =>
      setSvg(
        code
          .replace(/fill="[^"]*"/, 'fill="none"')
          .replace(/stroke="[^"]*"/, 'stroke="currentColor"'),
      ),
    );
  }, [text]);
  return (
    <div
      role="img"
      aria-label={label}
      className="mx-auto size-48 bg-card p-2 text-ink"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

const noStore = () => () => {};

/** Step 5: invite family, set the daily check-in, and give the senior their personal link. */
export function FamilyStep({ parent }: { parent: WizardParent }) {
  const name = firstName(parent.fullName);
  const stashed = useSyncExternalStore(
    noStore,
    () => sessionStorage.getItem(seniorLinkKey(parent.id)),
    () => null,
  );
  const [madeLink, setMadeLink] = useState<string | null>(null);
  const seniorLink = madeLink ?? stashed;
  const [invite, setInvite] = useState({
    name: "",
    relationship: "",
    role: null as "viewer" | "admin" | null,
  });
  const [inviteErrors, setInviteErrors] = useState<Record<string, string>>({});
  const [inviteProblem, setInviteProblem] = useState<keyof typeof SAVE_PROBLEMS>();
  const [invites, setInvites] = useState<{ name: string; url: string }[]>([]);
  const [busy, setBusy] = useState<"invite" | "link">();
  const [linkProblem, setLinkProblem] = useState<keyof typeof SAVE_PROBLEMS>();
  const [checkin, setCheckin] = useState({
    phone: displayPhone(parent.phone),
    checkinTime: parent.checkinTime?.slice(0, 5) ?? "",
    graceMinutes: String(parent.graceMinutes) as "60" | "120" | "240",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function createInvite() {
    setInviteProblem(undefined);
    const parsed = inviteSchema.safeParse({ ...invite, role: invite.role ?? undefined });
    if (!parsed.success) {
      const fields = fieldErrors(parsed.error);
      if (!invite.role) fields.role = "Please choose what they can do.";
      return setInviteErrors(fields);
    }
    setInviteErrors({});
    setBusy("invite");
    const made = await send<{ url: string }>(
      `/api/v1/parents/${parent.id}/invites`,
      "POST",
      parsed.data,
    );
    setBusy(undefined);
    if (!made.ok) {
      if (made.fields) setInviteErrors(made.fields);
      return setInviteProblem(made.problem);
    }
    setInvites((list) => [...list, { name: parsed.data.name, url: made.data.url }]);
    setInvite({ name: "", relationship: "", role: null });
  }

  async function makeLink() {
    setBusy("link");
    setLinkProblem(undefined);
    const made = await send<{ seniorLink: string }>(
      `/api/v1/parents/${parent.id}/senior-link`,
      "POST",
    );
    setBusy(undefined);
    if (!made.ok) return setLinkProblem(made.problem);
    sessionStorage.setItem(seniorLinkKey(parent.id), made.data.seniorLink);
    setMadeLink(made.data.seniorLink);
  }

  async function save(): Promise<SaveResult<string>> {
    setErrors({});
    const saved = await send(`/api/v1/parents/${parent.id}`, "PATCH", {
      phone: checkin.phone,
      checkinTime: checkin.checkinTime || null,
      graceMinutes: Number(checkin.graceMinutes),
    });
    if (!saved.ok) {
      if (saved.fields) setErrors(saved.fields);
      return saved;
    }
    // Setup is done: the link is not kept in this tab any longer.
    sessionStorage.removeItem(seniorLinkKey(parent.id));
    return { ok: true, data: stepUrl(parent.id, 6) };
  }

  return (
    <WizardFrame
      step={5}
      parentId={parent.id}
      title="Family & check-in"
      onSave={save}
      saveLabel="Finish"
    >
      <section className="flex flex-col gap-3">
        <SectionLabel icon={<UserPlus />}>Invite family</SectionLabel>
        <p className="type-caption text-ink-2">
          Invites are a link you copy and share — there is no email field.
        </p>
        {inviteProblem && <Banner kind="warning">{SAVE_PROBLEMS[inviteProblem]}</Banner>}
        <Field
          label="Their name"
          maxLength={60}
          value={invite.name}
          error={inviteErrors.name}
          onChange={(e) => setInvite((i) => ({ ...i, name: e.target.value }))}
        />
        <Field
          label="Relationship (optional)"
          maxLength={50}
          value={invite.relationship}
          error={inviteErrors.relationship}
          hint="For example: son."
          onChange={(e) => setInvite((i) => ({ ...i, relationship: e.target.value }))}
        />
        <Segmented
          label="What can they do?"
          options={ROLES}
          value={invite.role}
          error={inviteErrors.role}
          onChange={(role) => setInvite((i) => ({ ...i, role }))}
        />
        <Btn
          variant="secondary"
          icon={<Link2 />}
          label="Create invite link"
          loading={busy === "invite"}
          onClick={() => void createInvite()}
        />
        {invites.map((made) => (
          <div key={made.url} className="flex flex-col gap-2 rounded-card bg-primary-bg p-3">
            <p className="type-body-sm text-primary-dark">
              Invite for {made.name}. It works for 7 days. Send it to them yourself, by text or
              email.
            </p>
            <p className="type-caption break-all text-ink">{made.url}</p>
            <CopyButton text={made.url} what="invite link" />
          </div>
        ))}
      </section>

      <section className="flex flex-col gap-3">
        <SectionLabel icon={<Home />}>Daily check-in</SectionLabel>
        <Field
          label={`${name}’s mobile number`}
          type="tel"
          autoComplete="off"
          value={checkin.phone}
          error={errors.phone}
          hint={`Check-in texts go here, in ${name}’s own time zone.`}
          onChange={(e) => setCheckin((c) => ({ ...c, phone: e.target.value }))}
        />
        <Field
          label="Check-in time"
          type="time"
          value={checkin.checkinTime}
          error={errors.checkinTime}
          onChange={(e) => setCheckin((c) => ({ ...c, checkinTime: e.target.value }))}
        />
        <Segmented
          label="Grace window — how long before alerts"
          options={GRACE}
          value={checkin.graceMinutes}
          onChange={(graceMinutes) => setCheckin((c) => ({ ...c, graceMinutes }))}
        />
      </section>

      <section className="flex flex-col gap-3">
        <SectionLabel icon={<Link2 />}>{name}’s personal link</SectionLabel>
        {seniorLink ? (
          <>
            <p className="type-body-sm text-ink-2">
              Open this link on {name}’s phone. It’s shown only here: keep it to yourself and {name}
              .
            </p>
            <p className="type-caption break-all text-ink">{seniorLink}</p>
            <CopyButton text={seniorLink} what="link" />
            <QrCode text={seniorLink} label={`QR code for ${name}’s personal link`} />
            <div className="type-body-sm flex flex-col gap-1 text-ink-2">
              <p className="font-bold text-ink">Add it to {name}’s home screen</p>
              <p>iPhone: open the link in Safari, tap Share, then “Add to Home Screen”.</p>
              <p>Android: open the link in Chrome, tap the ⋮ menu, then “Add to Home screen”.</p>
            </div>
          </>
        ) : (
          <>
            <p className="type-body-sm text-ink-2">
              For safety, the link is only shown right after it’s made. Make a new one to see it.
              Any link you sent before will stop working.
            </p>
            {linkProblem && <Banner kind="warning">{SAVE_PROBLEMS[linkProblem]}</Banner>}
            <Btn
              variant="secondary"
              icon={<Link2 />}
              label={`Make ${name}’s link`}
              loading={busy === "link"}
              onClick={() => void makeLink()}
            />
          </>
        )}
      </section>
    </WizardFrame>
  );
}
