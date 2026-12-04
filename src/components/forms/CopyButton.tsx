"use client";

import { Copy } from "lucide-react";
import { useState } from "react";
import { Btn } from "@/components/ui/Btn";

/** Copies a link to share any way the person likes; says "Copied" once it worked. */
export function CopyButton({ text, what }: { text: string; what: string }) {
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
