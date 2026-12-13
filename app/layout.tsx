import type { Metadata } from "next";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ImpersonationBanner } from '@/components/impersonation-banner';
import { SessionKeepalive } from '@/components/session-keepalive';
import { SessionGuard } from '@/components/session-guard';
import { StaleBuildReload } from '@/components/stale-build-reload';
import { OldBrowserNotice } from '@/components/old-browser';
import "./globals.css";

export const metadata: Metadata = {
  title: "BEAPMS Portal",
  description: "Annual grant planning and submission for State Universal Basic Education Boards",
  icons: {
    icon: { url: "/ubec-logo.png", type: "image/png" },
    shortcut: "/ubec-logo.png",
    apple: "/app-icons/apple-touch-icon.png",
  },
  // UBEC260: installable app (public/manifest.webmanifest, public/sw.js) so alerts arrive while the portal is closed.
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "BEAPMS", statusBarStyle: "default" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">
        <OldBrowserNotice />
        <TooltipProvider delayDuration={350} skipDelayDuration={100}>
          <ImpersonationBanner />
          <SessionKeepalive />
          <SessionGuard />
          <StaleBuildReload />
          {children}
          <Toaster theme="light" position="top-right" />
        </TooltipProvider>
      </body>
    </html>
  );
}
