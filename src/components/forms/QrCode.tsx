"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

/** The QR code in the page's own ink and card colors, so no color is written here. */
export function QrCode({ text, label }: { text: string; label: string }) {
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
