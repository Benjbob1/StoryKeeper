import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { defaultLocale, translate } from "@/lib/i18n";
import { LocaleProvider } from "@/lib/locale";
import { SessionProvider } from "@/lib/session";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "StoryKeeper",
  description: translate(defaultLocale, "descriptionMeta"),
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang={defaultLocale} className={inter.variable}>
      <body>
        <LocaleProvider><SessionProvider>{children}</SessionProvider></LocaleProvider>
      </body>
    </html>
  );
}
