"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { isOnboardingPath } from "./paths";

export default function PublicChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return isOnboardingPath(pathname.endsWith("/") ? pathname : pathname + "/") ? null : children;
}
