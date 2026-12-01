import type { Email } from "./index";

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export function magicLinkEmail(to: string, link: string, minutes: number): Email {
  const expiry = `The link works for ${minutes} minutes, once.`;
  const ignore = "If you didn’t ask for this, ignore it.";
  return {
    to,
    subject: "Your NextOfKin sign-in link",
    text: `Sign in to NextOfKin:\n\n${link}\n\n${expiry}\n\n${ignore}\n`,
    html: `<p><a href="${escapeHtml(link)}">Sign in to NextOfKin</a></p><p>${expiry}</p><p>${ignore}</p>`,
  };
}
