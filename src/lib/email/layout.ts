/**
 * The one look every NextOfKin email shares: the wordmark, a white card on the page colour, an
 * optional status label, one heading, plain paragraphs, at most one button, and the disclaimer.
 *
 * Email clients ignore CSS variables and <style> blocks, so styles are inline and the colours are
 * copied from the design tokens. tests/unit/email-layout.test.ts checks each one still matches
 * src/app/globals.css, so the tokens stay the only source of truth.
 */

export const EMAIL_COLORS = {
  ink: "#1B2420",
  "ink-2": "#46544C",
  muted: "#54655B",
  primary: "#0B6355",
  "primary-bg": "#E2EFEB",
  "success-text": "#14532D",
  "call-bg": "#E4F2E8",
  "warning-bg": "#FAEEDA",
  "warning-text": "#7C4A03",
  "alert-bg": "#FDECEA",
  "alert-text": "#7A1210",
  bg: "#FBF8F3",
  card: "#FFFFFF",
  border: "#DDD8CF",
} as const;

const c = EMAIL_COLORS;

/** Status is never colour alone: a tone always comes with the label's words. */
export type EmailTone = "alert" | "success" | "warning" | "info";

const TONES: Record<EmailTone, { bg: string; text: string }> = {
  alert: { bg: c["alert-bg"], text: c["alert-text"] },
  success: { bg: c["call-bg"], text: c["success-text"] },
  warning: { bg: c["warning-bg"], text: c["warning-text"] },
  info: { bg: c["primary-bg"], text: c.primary },
};

export const EMAIL_DISCLAIMER =
  "Not a medical device. Not a substitute for 911. Not medical advice.";

const FONT = `'Public Sans', -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif`;

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export type EmailContent = {
  /** The line inbox lists show after the subject. */
  preview: string;
  label?: { text: string; tone: EmailTone };
  heading: string;
  /** Before the button. */
  paragraphs: string[];
  action?: { text: string; url: string };
  /** After the button, smaller and quieter. */
  notes?: string[];
};

const paragraph = (text: string) =>
  `<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:${c.ink};">${escapeHtml(text)}</p>`;

const note = (text: string) =>
  `<p style="margin:0 0 12px;font-size:14px;line-height:20px;color:${c.muted};">${escapeHtml(text)}</p>`;

function labelHtml({ text, tone }: { text: string; tone: EmailTone }) {
  const { bg, text: fg } = TONES[tone];
  return `<p style="margin:0 0 12px;"><span style="display:inline-block;padding:4px 10px;border-radius:999px;background-color:${bg};color:${fg};font-size:12px;line-height:16px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">${escapeHtml(text)}</span></p>`;
}

/** A 48px-tall button that works in Outlook too, then the address as text for clients that block buttons. */
function actionHtml({ text, url }: { text: string; url: string }) {
  const href = escapeHtml(url);
  return (
    `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:8px 0 16px;"><tr><td style="border-radius:12px;background-color:${c.primary};"><a href="${href}" style="display:inline-block;padding:14px 24px;font-family:${FONT};font-size:16px;line-height:20px;font-weight:700;color:${c.card};text-decoration:none;border-radius:12px;">${escapeHtml(text)}</a></td></tr></table>` +
    `<p style="margin:0 0 16px;font-size:13px;line-height:18px;color:${c.muted};">If the button doesn’t work, copy this address into your browser:<br><span style="color:${c["ink-2"]};word-break:break-all;">${href}</span></p>`
  );
}

export function renderEmail(content: EmailContent): string {
  const body = [
    content.label ? labelHtml(content.label) : "",
    `<h1 style="margin:0 0 16px;font-size:22px;line-height:28px;font-weight:700;color:${c.ink};">${escapeHtml(content.heading)}</h1>`,
    ...content.paragraphs.map(paragraph),
    content.action ? actionHtml(content.action) : "",
    ...(content.notes ?? []).map(note),
  ].join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(content.heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:${c.bg};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(content.preview)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:${c.bg};">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;font-family:${FONT};">
<tr><td style="padding:0 4px 16px;font-size:20px;line-height:26px;font-weight:700;color:${c.primary};">NextOfKin</td></tr>
<tr><td style="background-color:${c.card};border:1px solid ${c.border};border-radius:16px;padding:32px 28px 20px;">${body}</td></tr>
<tr><td style="padding:16px 4px 0;font-size:12px;line-height:16px;color:${c.muted};">${escapeHtml(EMAIL_DISCLAIMER)}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
