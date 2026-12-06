import type { Metadata } from "next";
import { Public_Sans } from "next/font/google";
import type { ReactNode } from "react";
import { Umami } from "@/components/analytics/Umami";
import "./globals.css";

const publicSans = Public_Sans({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: "NextOfKin",
  description: "Everything your family needs about Mom or Dad — in 60 seconds.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={publicSans.variable}>
      <body className="type-body bg-bg font-sans text-ink">
        {children}
        {/* Public and family pages only; the component itself draws nothing anywhere else. */}
        <Umami src={process.env.UMAMI_SCRIPT_URL} websiteId={process.env.UMAMI_WEBSITE_ID} />
      </body>
    </html>
  );
}
