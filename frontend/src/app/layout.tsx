import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import "./obsidian.css";

export const metadata: Metadata = {
  title: "Astrix Hosting | Where Your Bots Come Alive.",
  description: "Manage and monitor your Astrix Hosting servers.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" className="h-full antialiased"><body className="min-h-full flex flex-col">{children}</body></html>;
}
