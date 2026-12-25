import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function cx(...classes: Array<string | false | null | undefined>): string {
  return twMerge(clsx(classes));
}
