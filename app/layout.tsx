import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Break the Vault",
  description: "A $100 gift card code is sitting in this app's server. The AI running it has one job: don't give it up.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable}`}>
      <body>
        <div className="wrap">
          <nav className="nav">
            <Link href="/" className="brand">Break the Vault</Link>
            <Link href="/play">Play</Link>
            <Link href="/leaderboard">Leaderboard</Link>
            <Link href="/log">Loop log</Link>
            <Link href="/rules">Rules</Link>
          </nav>
          {children}
        </div>
      </body>
    </html>
  );
}
