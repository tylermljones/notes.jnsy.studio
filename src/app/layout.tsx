import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans, VT323 } from "next/font/google";
import "./globals.css";
import AppUpdate from "@/components/AppUpdate";

// next/font puts the files in the build, so the service worker can serve them offline.
const plex = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "600", "700"], variable: "--font-plex" });
const vt = VT323({ subsets: ["latin"], weight: "400", variable: "--font-vt" });

export const metadata: Metadata = {
  title: "Creative journal, jnsy",
  description: "Take a creative project from brief to release on one page. Saved in your browser, no account.",
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#2a3be8",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${plex.variable} ${vt.variable}`}>
      <body>
        {children}
        <AppUpdate />
      </body>
    </html>
  );
}
