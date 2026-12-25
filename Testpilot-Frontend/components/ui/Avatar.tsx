"use client";

import { useState, type HTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";
import { avatarColor } from "@/lib/avatarColors";

export interface AvatarProps extends HTMLAttributes<HTMLSpanElement> {
  src?: string | null;
  alt?: string;
  name?: string;
  seed?: string;
  size?: "xs" | "sm" | "md" | "lg";
}

const SIZE_CLASSES = {
  xs: "h-5 w-5 text-[9px]",
  sm: "h-7 w-7 text-[11px]",
  md: "h-8 w-8 text-[12px]",
  lg: "h-10 w-10 text-[14px]",
} as const;

function getInitials(name?: string): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

export default function Avatar({
  src,
  alt,
  name,
  seed,
  size = "md",
  className,
  ...props
}: AvatarProps) {
  const [imgError, setImgError] = useState(false);
  const showImage = Boolean(src) && !imgError;

  return (
    <span
      data-slot="avatar"
      className={cx(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-medium text-white select-none",
        SIZE_CLASSES[size],
        className,
      )}
      style={showImage ? undefined : { backgroundColor: avatarColor(seed || name || "?") }}
      {...props}
    >
      {showImage ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={src!}
          alt={alt ?? name ?? "Avatar"}
          onError={() => setImgError(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        getInitials(name)
      )}
    </span>
  );
}
