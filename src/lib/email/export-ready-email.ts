import type { Email } from "./index";

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** S14's emailed export: a signed, expiring link, never the data itself. */
export function exportReadyEmail({
  to,
  name,
  link,
  expiresAt,
}: {
  to: string;
  name: string;
  link: string;
  expiresAt: Date;
}): Email {
  const until = `${expiresAt.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  const lines = [
    `Your export of everything NextOfKin keeps about ${name} is ready.`,
    `The link works until ${until}, then stops. The file holds medical details, so keep it somewhere private.`,
    "If you didn’t ask for this, you can ignore this email.",
  ];
  return {
    to,
    subject: `Your NextOfKin export for ${name}`,
    text: `${lines[0]}\n\nDownload it:\n${link}\n\n${lines[1]}\n\n${lines[2]}\n`,
    html: `<p>${escapeHtml(lines[0])}</p><p><a href="${escapeHtml(link)}">Download the export</a></p><p>${escapeHtml(lines[1])}</p><p>${escapeHtml(lines[2])}</p>`,
  };
}
