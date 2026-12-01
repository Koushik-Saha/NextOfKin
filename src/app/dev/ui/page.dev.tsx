import type { Metadata } from "next";
import { Gallery } from "./gallery";

export const metadata: Metadata = { title: "UI preview", robots: { index: false, follow: false } };

/** Development only: see pageExtensions in next.config.ts. */
export default function UiPreviewPage() {
  return <Gallery />;
}
