"use client";

import { Clock, Heart, UserPlus, Users, WifiOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { send, SAVE_PROBLEMS } from "@/components/forms/api";
import { CopyButton } from "@/components/forms/CopyButton";
import { Segmented } from "@/components/forms/Segmented";
import { useHydrated } from "@/components/forms/useHydrated";
import { useOnline } from "@/components/emergency-card/OnlineState";
import { Banner } from "@/components/ui/Banner";
import { Btn } from "@/components/ui/Btn";
import { SectionLabel } from "@/components/ui/CardSection";
import { Dialog } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import type { VerbObject } from "@/components/ui/verb-object";

type Role = "admin" | "viewer";
export type FamilyView = {
  parentName: string;
  people: { id: string; role: Role; name: string; relationship: string | null; isYou: boolean }[];
  invites: {
    id: string;
    role: Role;
    name: string | null;
    relationship: string | null;
    expired: boolean;
  }[];
  senior: { id: string; name: string } | null;
  removalRequests: { id: string; targetId: string; targetName: string }[];
};

/** What each role can do, said plainly on every card (Wires S12). */
export const ROLE_COPY: Record<Role, { label: string; canSee: string }> = {
  admin: { label: "Admin", canSee: "Everything, including inviting and deleting" },
  viewer: { label: "Viewer", canSee: "Card, medications, documents" },
};
const ROLES = [
  { value: "viewer", label: "Viewer" },
  { value: "admin", label: "Admin" },
] as const;

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

type Ask = {
  consequence: string;
  confirmLabel: VerbObject;
  run: () => Promise<boolean>;
};

/**
 * S12. Everyone in the circle with what their role lets them see, the senior set apart, and the
 * invites still waiting. Admins invite, change roles and remove, each behind a Dialog that says
 * what will change. The senior can only ask for someone to be removed (decision Q3): their row
 * never offers removal, and their requests wait here for an Admin.
 */
export function FamilyScreen({
  parentId,
  isAdmin,
  view,
}: {
  parentId: string;
  isAdmin: boolean;
  view: FamilyView;
}) {
  const router = useRouter();
  const online = useOnline();
  const ready = useHydrated();
  const canChange = isAdmin && online && ready;
  const parentFirst = firstName(view.parentName);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [newLink, setNewLink] = useState<{ forName: string; url: string } | null>(null);
  const [inviting, setInviting] = useState(false);
  const [role, setRole] = useState<Role | null>(null);
  const [name, setName] = useState("");
  const [roleError, setRoleError] = useState<string>();

  async function confirm() {
    if (!ask) return;
    setBusy(true);
    const done = await ask.run();
    setBusy(false);
    if (done) setAsk(null);
  }

  /**
   * Sends one change. A refusal the person can act on (such as removing the last Admin) comes back
   * as 409 with its reason, shown as it is; nothing is ever retried later on its own.
   */
  async function change(url: string, method: string, body?: unknown, leaving = false) {
    setProblem(null);
    if (!navigator.onLine) {
      setProblem(SAVE_PROBLEMS.offline);
      return false;
    }
    const response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch(() => null);
    if (response?.status === 409) {
      setProblem(((await response.json()) as { message: string }).message);
      return true;
    }
    if (!response?.ok) {
      setProblem(SAVE_PROBLEMS.failed);
      return false;
    }
    if (leaving) router.push("/dashboard");
    else router.refresh();
    return true;
  }

  function askRole(person: FamilyView["people"][number]) {
    const next: Role = person.role === "admin" ? "viewer" : "admin";
    const whom = person.isYou ? "yourself" : person.name;
    const they = person.isYou ? "You’ll" : "They’ll";
    setAsk({
      consequence:
        next === "viewer"
          ? `Make ${whom} a Viewer? ${they} still see the card, medications and documents, but won’t be able to change anything, invite people or delete anything.`
          : `Make ${whom} an Admin? ${they} be able to change everything, invite and remove people, and delete documents.`,
      confirmLabel: `Make ${person.isYou ? "yourself" : firstName(person.name)} ${next === "admin" ? "an Admin" : "a Viewer"}`,
      run: () => change(`/api/v1/members/${person.id}`, "PATCH", { role: next }),
    });
  }

  function askRemove(id: string, personName: string, isYou: boolean) {
    setAsk({
      consequence: isYou
        ? `Leave ${parentFirst}’s circle? You lose access right away. An Admin can invite you again later.`
        : `Remove ${personName} from ${parentFirst}’s circle? They lose access right away. You can invite them again later.`,
      confirmLabel: isYou ? "Leave circle" : `Remove ${firstName(personName)}`,
      run: () => change(`/api/v1/members/${id}`, "DELETE", undefined, isYou),
    });
  }

  function askRevoke(invite: FamilyView["invites"][number]) {
    setAsk({
      consequence: `Revoke the invite${invite.name ? ` for ${invite.name}` : ""}? Its link stops working right away.`,
      confirmLabel: "Revoke invite",
      run: () => change(`/api/v1/members/${invite.id}`, "DELETE"),
    });
  }

  function askRequest(request: FamilyView["removalRequests"][number]) {
    setAsk({
      consequence: `Remove ${request.targetName} from ${parentFirst}’s circle, as ${parentFirst} asked? They lose access right away.`,
      confirmLabel: `Remove ${firstName(request.targetName)}`,
      run: () =>
        change(`/api/v1/parents/${parentId}/removal-requests/${request.id}`, "PATCH", {
          decision: "remove",
        }),
    });
  }

  async function resend(invite: FamilyView["invites"][number]) {
    setProblem(null);
    const made = await send<{ inviteUrl: string }>(`/api/v1/members/${invite.id}/resend`, "POST");
    if (!made.ok) return setProblem(SAVE_PROBLEMS[made.problem]);
    setNewLink({ forName: invite.name ?? "them", url: made.data.inviteUrl });
    router.refresh();
  }

  async function invite() {
    if (!role) return setRoleError("Please choose Viewer or Admin.");
    setRoleError(undefined);
    setBusy(true);
    setProblem(null);
    const made = await send<{ inviteUrl: string }>(`/api/v1/parents/${parentId}/invites`, "POST", {
      role,
      name: name.trim(),
    });
    setBusy(false);
    if (!made.ok) return setProblem(SAVE_PROBLEMS[made.problem]);
    setNewLink({ forName: name.trim() || "them", url: made.data.inviteUrl });
    setInviting(false);
    setRole(null);
    setName("");
    router.refresh();
  }

  const alone = view.people.length <= 1 && view.invites.length === 0;

  return (
    <div className="flex flex-col gap-6">
      {isAdmin && !online && (
        <p role="status" className="type-caption flex items-start gap-2 font-bold text-ink-2">
          <WifiOff aria-hidden className="size-4 shrink-0" />
          You’re offline. You can see who is here, but inviting and changing people is paused until
          you’re connected.
        </p>
      )}
      {problem && <Banner kind="warning">{problem}</Banner>}

      {isAdmin &&
        view.removalRequests.map((request) => (
          <Banner
            key={request.id}
            kind="warning"
            actions={
              canChange
                ? [
                    {
                      label: `Remove ${firstName(request.targetName)}`,
                      onClick: () => askRequest(request),
                    },
                    {
                      label: "Dismiss",
                      onClick: () =>
                        void change(
                          `/api/v1/parents/${parentId}/removal-requests/${request.id}`,
                          "PATCH",
                          {
                            decision: "dismiss",
                          },
                        ),
                    },
                  ]
                : []
            }
          >
            {parentFirst} asked to remove {request.targetName} from the circle.
          </Banner>
        ))}

      {newLink && (
        <div className="flex flex-col gap-2 rounded-card bg-primary-bg p-3">
          <p className="type-body-sm font-bold text-primary-dark">
            Here is the invite link for {newLink.forName}. Copy it now: it is shown only once.
          </p>
          <p className="type-caption break-all text-ink">{newLink.url}</p>
          <CopyButton text={newLink.url} what="invite link" />
          <p className="type-caption text-ink-2">
            Anyone with this link can join, so send it only to {newLink.forName}. It works for 7
            days.
          </p>
        </div>
      )}

      <section aria-label="People" className="flex flex-col gap-3">
        <SectionLabel icon={<Users />}>People</SectionLabel>
        {view.senior && (
          <div className="flex flex-col gap-1 rounded-card border-[1.5px] border-primary bg-primary-bg p-4">
            <p className="type-body flex items-center gap-2 font-bold text-primary-dark">
              <Heart aria-hidden className="size-4" />
              {view.senior.name}
            </p>
            <p className="type-body-sm text-ink">
              {view.senior.name} — this is their information; they can see who is here and ask for
              people to be removed.
            </p>
          </div>
        )}
        {view.people.map((person) => (
          <div key={person.id} className="flex flex-col gap-2 rounded-card bg-card p-4 shadow-card">
            <div>
              <p className="type-body font-bold">
                {person.name}
                {person.isYou && <span className="font-normal text-muted"> (you)</span>}
              </p>
              <p className="type-caption text-muted">
                {[ROLE_COPY[person.role].label, person.relationship].filter(Boolean).join(" · ")}
              </p>
            </div>
            <p className="type-body-sm text-ink-2">
              <span className="font-bold">Can see:</span> {ROLE_COPY[person.role].canSee}
            </p>
            {isAdmin && (
              <div className="flex flex-wrap gap-2">
                <Btn
                  variant="secondary"
                  fullWidth={false}
                  label={person.role === "admin" ? "Make Viewer" : "Make Admin"}
                  disabled={!canChange}
                  onClick={() => askRole(person)}
                />
                <Btn
                  variant="danger"
                  fullWidth={false}
                  label={person.isYou ? "Leave circle" : `Remove ${firstName(person.name)}`}
                  disabled={!canChange}
                  onClick={() => askRemove(person.id, person.name, person.isYou)}
                />
              </div>
            )}
          </div>
        ))}
      </section>

      {view.invites.length > 0 && (
        <section aria-label="Invites" className="flex flex-col gap-3">
          <SectionLabel icon={<Clock />}>Invites</SectionLabel>
          {view.invites.map((invite) => (
            <div
              key={invite.id}
              className="flex flex-col gap-2 rounded-card bg-card p-4 shadow-card"
            >
              <p className="type-body font-bold">{invite.name ?? "Someone you invited"}</p>
              <p className="type-caption text-muted">
                {invite.expired ? "Invited — link expired" : "Invited — waiting"} ·{" "}
                {ROLE_COPY[invite.role].label}
              </p>
              {isAdmin && (
                <div className="flex flex-wrap gap-2">
                  <Btn
                    variant="secondary"
                    fullWidth={false}
                    label="Resend"
                    disabled={!canChange}
                    onClick={() => void resend(invite)}
                  />
                  <Btn
                    variant="danger"
                    fullWidth={false}
                    label="Revoke invite"
                    disabled={!canChange}
                    onClick={() => askRevoke(invite)}
                  />
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      {isAdmin && alone && !inviting && (
        <div className="flex flex-col gap-4 rounded-card bg-card p-4 text-center shadow-card">
          <p className="type-body text-ink-2">
            It’s just you so far. Invite a brother, sister or neighbor, so someone else can open{" "}
            {parentFirst}’s card in an emergency.
          </p>
        </div>
      )}

      {isAdmin &&
        (inviting ? (
          <div
            role="group"
            aria-label="Invite someone"
            className="flex flex-col gap-3 rounded-card bg-card p-3 shadow-card"
          >
            <Segmented
              label="What can they do?"
              options={ROLES}
              value={role}
              error={roleError}
              onChange={setRole}
            />
            {role && <p className="type-caption text-ink-2">Can see: {ROLE_COPY[role].canSee}</p>}
            <Field
              label="Their name (optional)"
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Btn
              label="Create invite link"
              loading={busy}
              disabled={!canChange}
              onClick={() => void invite()}
            />
            <Btn variant="secondary" label="Cancel" onClick={() => setInviting(false)} />
          </div>
        ) : (
          <Btn
            icon={<UserPlus />}
            label="Invite someone"
            disabled={!canChange}
            onClick={() => {
              setNewLink(null);
              setInviting(true);
            }}
          />
        ))}

      <Dialog
        open={ask !== null}
        variant="confirm-destructive"
        consequence={ask?.consequence ?? ""}
        confirmLabel={ask?.confirmLabel ?? "Confirm change"}
        loading={busy}
        onConfirm={() => void confirm()}
        onCancel={() => setAsk(null)}
      />
    </div>
  );
}
