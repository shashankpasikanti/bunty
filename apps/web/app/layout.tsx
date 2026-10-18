import "./globals.css";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { GlobalBackButton } from "./global-back-button";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "BUNTY Command Center",
  description: "Phase 2E operational command center for BUNTY runtime state.",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body><GlobalBackButton />{children}</body>
    </html>
  );
}
