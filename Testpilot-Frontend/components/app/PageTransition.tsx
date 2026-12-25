"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";

export function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [initialPathname] = useState(pathname);
  const hasNavigated = pathname !== initialPathname;

  return (
    <div
      key={pathname}
      className={hasNavigated ? "testpilot-page animate-page-enter" : "testpilot-page"}
    >
      {children}
    </div>
  );
}
