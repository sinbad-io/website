import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { DESCRIPTION, NAME } from "@/profile";
import { Dialogs } from "@/work";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://oscaraborellana.com"),
  title: { default: NAME, template: `%s · ${NAME}` },
  description: DESCRIPTION,
  twitter: { card: "summary_large_image", creator: "@oscaraborellana" },
};

export const viewport: Viewport = {
  colorScheme: "light",
  themeColor: "#f7f7f7",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin=""
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400;500;700&display=swap"
        />
      </head>
      <body>
        {children}
        <Dialogs />
        <script src="/site.js" defer data-keep="" />
      </body>
    </html>
  );
}
