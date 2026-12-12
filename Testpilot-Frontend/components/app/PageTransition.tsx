"use client";

import { usePathname } from "next/navigation";
import { useRef } from "react";

export function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const initialPathnameRef = useRef(pathname);
  const hasNavigatedRef = useRef(false);

  if (pathname !== initialPathnameRef.current) {
    hasNavigatedRef.current = true;
  }

  return (
    <div
      key={pathname}
      className={hasNavigatedRef.current ? "testpilot-page animate-page-enter" : "testpilot-page"}
    >
      {children}
    </div>
  );
}
