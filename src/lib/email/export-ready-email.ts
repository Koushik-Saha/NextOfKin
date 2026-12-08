import type { Email } from "./index";
import { renderEmail } from "./layout";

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
    html: renderEmail({
      preview: lines[0],
      label: { text: "Export ready", tone: "info" },
      heading: `Your export for ${name}`,
      paragraphs: [lines[0]],
      action: { text: "Download the export", url: link },
      notes: [lines[1], lines[2]],
    }),
  };
}
