import type { Metadata, Viewport } from "next";
import { Bebas_Neue, Inter } from "next/font/google";
import "./globals.css";

const display = Bebas_Neue({ subsets: ["latin"], weight: "400", variable: "--font-display" });
const sans = Inter({ subsets: ["latin"], variable: "--font-sans" });

export const metadata: Metadata = {
  title: "Doomsday Watch · Star Cineplex ticket monitor",
  description: "Personal monitor for Avengers: Doomsday ticket availability at Star Cineplex Bangladesh.",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: "#07070b" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable}`}>
      <body className="min-h-screen bg-void font-sans text-zinc-100 antialiased">{children}</body>
    </html>
  );
}
