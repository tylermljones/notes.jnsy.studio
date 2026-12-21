import type { Metadata, Viewport } from "next";
import "./globals.css";
import AppUpdate from "@/components/AppUpdate";

export const metadata: Metadata = {
  title: "Creative journal, jnsy",
  description: "Take a creative project from brief to release on one page. Saved in your browser, no account.",
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ece8e1" },
    { media: "(prefers-color-scheme: dark)", color: "#121110" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <AppUpdate />
      </body>
    </html>
  );
}
