import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AcceptButton, SwitchAccount } from "@/components/invite/InviteActions";
import { signInHref } from "@/components/invite/links";
import { Btn } from "@/components/ui/Btn";
import { getCurrentUser } from "@/lib/auth/session";
import { readInvite } from "@/server/invites";

export const metadata: Metadata = { title: "Invitation · NextOfKin" };

const ROLE_SENTENCE = {
  viewer: {
    as: "a Viewer",
    can: "Viewers can see the emergency card, medications, and documents, but can’t change anything.",
  },
  admin: {
    as: "an Admin",
    can: "Admins can see and change everything, including inviting and removing people.",
  },
} as const;

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-[390px] flex-col">
      <header className="border-b border-border bg-card p-4 text-center">
        <h1 className="type-h3">Invitation</h1>
      </header>
      <main className="flex flex-1 flex-col gap-4 p-4">{children}</main>
    </div>
  );
}

/**
 * S04. The link is the invitation: whoever holds it may accept (links are bearer instruments), so
 * it is shown once, expires, and can be revoked. Accepting needs an account; signing in comes
 * back here.
 */
export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const user = await getCurrentUser();
  const invite = await readInvite(token, user);
  const possessive = (name: string) => `${name.trim().split(/\s+/)[0]}’s`;

  if (invite.state === "invalid")
    return (
      <Frame>
        <p className="type-body">
          This invite link isn’t valid. Ask the person who sent it for a new one.
        </p>
      </Frame>
    );

  if (invite.state === "ended")
    return (
      <Frame>
        <p className="type-body">
          This invite link no longer works.{" "}
          {invite.askName
            ? `Ask ${invite.askName} for a new invite link.`
            : "Ask the person who sent it for a new invite link."}
        </p>
      </Frame>
    );

  if (invite.state === "accepted") {
    if (invite.byYou)
      return (
        <Frame>
          <p className="type-body">You’re in {possessive(invite.parentName)} circle.</p>
          <Btn label="Open the dashboard" href="/dashboard" />
        </Frame>
      );
    return (
      <Frame>
        <p className="type-body">This invite link has already been used.</p>
        {user ? (
          <>
            {invite.acceptedBy && (
              <p className="type-body-sm text-ink-2">Accepted by: {invite.acceptedBy}</p>
            )}
            <p className="type-body-sm text-ink-2">You’re signed in as: {user.email}</p>
            <p className="type-body-sm text-ink-2">
              If the other account is yours, sign in with it. If not, ask an Admin for a new invite
              link.
            </p>
            <SwitchAccount token={token} />
          </>
        ) : (
          <Btn label="Sign in" href={signInHref(token)} />
        )}
      </Frame>
    );
  }

  const role = ROLE_SENTENCE[invite.role];
  const invitation = `${invite.inviterName ?? "Someone"} invited you to ${possessive(invite.parentName)} circle as ${role.as}.`;
  return (
    <Frame>
      <p className="type-body-lg font-bold">{invitation}</p>
      <p className="type-body">{role.can}</p>
      {!user ? (
        <>
          <p className="type-body-sm text-ink-2">Sign in or create your account to accept.</p>
          <Btn label="Sign in to accept" href={signInHref(token)} />
        </>
      ) : invite.alreadyMember ? (
        <>
          <p className="type-body">You’re already in {possessive(invite.parentName)} circle.</p>
          <Btn label="Open the dashboard" href="/dashboard" />
        </>
      ) : (
        <>
          <p className="type-body-sm text-ink-2">You’re signed in as: {user.email}</p>
          <AcceptButton token={token} />
          <SwitchAccount token={token} />
        </>
      )}
    </Frame>
  );
}
