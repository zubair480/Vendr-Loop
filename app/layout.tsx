import type { Metadata } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { ConvexClientProvider } from "./ConvexClientProvider";

export const metadata: Metadata = {
  title: "Vendr Loop",
  description: "Autonomous SaaS spend optimization",
};

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const assertion = (await headers()).get("x-pomerium-jwt-assertion") ?? undefined;
  return (
    <html lang="en">
      <body>
        <ConvexClientProvider token={assertion}>{children}</ConvexClientProvider>
      </body>
    </html>
  );
}
