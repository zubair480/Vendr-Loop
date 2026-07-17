"use client";

import { ConvexProvider, ConvexReactClient } from "convex/react";
import { useMemo, type ReactNode } from "react";

export function ConvexClientProvider({ token, children }: Readonly<{ token?: string; children: ReactNode }>) {
  const client = useMemo(() => {
    const url = process.env.NEXT_PUBLIC_CONVEX_URL;
    if (!url) throw new Error("NEXT_PUBLIC_CONVEX_URL is required");
    const value = new ConvexReactClient(url);
    if (token) value.setAuth(async () => token);
    return value;
  }, [token]);
  return <ConvexProvider client={client}>{children}</ConvexProvider>;
}
