// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { cookies } from "next/headers";
import "./globals.css";
import { SESSION_COOKIE, authEnabled, readSessionCookie } from "@/lib/smartpass/core";

const sans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-sans",
});

const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
});

const description =
  "Sakso trasforma uno o più link YouTube in audio: WAV 16 bit / 44,1 kHz, WAV 24 bit / 48 kHz, FLAC lossless, MP3 320 kbps o MP3 256 kbps.";

export const metadata: Metadata = {
  title: "Sakso",
  description,
  applicationName: "Sakso",
  icons: {
    icon: [{ url: "/favicon.svg", type: "image/svg+xml" }],
  },
  openGraph: {
    title: "Sakso",
    description,
    locale: "it_IT",
    type: "website",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f3efe6",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  let label = "";
  if (authEnabled()) {
    const jar = await cookies();
    const session = readSessionCookie(jar.get(SESSION_COOKIE)?.value);
    if (session) label = session.name || session.email || "SmartPass";
  }
  return (
    <html lang="it" className={`${sans.variable} ${mono.variable}`}>
      <body>
        {label ? (
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: 12,
              alignItems: "center",
              padding: "8px 16px",
              fontSize: 13,
              fontFamily: "var(--font-sans), system-ui, sans-serif",
            }}
          >
            <span>Accesso SmartPass: {label}</span>
            <a href="/auth/logout">Esci</a>
          </div>
        ) : null}
        {children}
      </body>
    </html>
  );
}
