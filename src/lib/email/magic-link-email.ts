import type { Email } from "./index";
import { renderEmail } from "./layout";

export function magicLinkEmail(to: string, link: string, minutes: number): Email {
  const expiry = `The link works for ${minutes} minutes, once.`;
  const ignore = "If you didn’t ask for this, ignore it.";
  return {
    to,
    subject: "Your NextOfKin sign-in link",
    text: `Sign in to NextOfKin:\n\n${link}\n\n${expiry}\n\n${ignore}\n`,
    html: renderEmail({
      preview: expiry,
      heading: "Sign in to NextOfKin",
      paragraphs: ["Tap the button to sign in. No password needed."],
      action: { text: "Sign in to NextOfKin", url: link },
      notes: [expiry, ignore],
    }),
  };
}
