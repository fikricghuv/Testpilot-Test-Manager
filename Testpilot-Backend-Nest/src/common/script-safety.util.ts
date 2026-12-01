import { BadRequestException } from "@nestjs/common";
import * as dns from "node:dns";
import { isIP } from "node:net";
import { classifyAddress } from "./safe-fetch";

const BLOCKED_SCRIPT_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /(?:require\s*\(\s*['"`](?:node:)?child_process['"`]\s*\)|from\s+['"`](?:node:)?child_process['"`])/i,
    reason: "child_process is not permitted in automation scripts."
  },
  {
    pattern: /(?:require\s*\(\s*['"`](?:node:)?vm['"`]\s*\)|from\s+['"`](?:node:)?vm['"`])/i,
    reason: "vm module is not permitted in automation scripts."
  },
  {
    pattern: /(?:require\s*\(\s*['"`](?:node:)?(?:worker_threads|cluster)['"`]\s*\)|from\s+['"`](?:node:)?(?:worker_threads|cluster)['"`])/i,
    reason: "worker_threads and cluster modules are not permitted in automation scripts."
  },
  {
    pattern: /\bprocess\s*\.\s*(?:binding|dlopen|kill|exit)\b/,
    reason: "process control primitives (binding/dlopen/kill/exit) are not permitted in automation scripts."
  },
  {
    pattern: /\b(?:eval\s*\(|new\s+Function\s*\()/,
    reason: "Dynamic code evaluation (eval / new Function) is not permitted in automation scripts."
  },
  {
    pattern: /['"`](?:\/proc\/|\/etc\/(?:passwd|shadow)|[^'"`]*\/\.env\b|\.env)['"`]/i,
    reason: "Accessing sensitive system or environment files is not permitted in automation scripts."
  }
];

/**
 * Performs static safety validation on user-submitted Playwright scripts before
 * persisting or executing them, blocking common Node.js/OS escape primitives.
 */
export function assertSafePlaywrightScript(scriptContent: string): void {
  for (const rule of BLOCKED_SCRIPT_PATTERNS) {
    if (rule.pattern.test(scriptContent)) {
      throw new BadRequestException(`Blocked unsafe automation script: ${rule.reason}`);
    }
  }
}

export function allowPrivateAutomationTargets(
  allowPrivateEnvKeys: readonly string[] = ["ALLOW_PRIVATE_AUTOMATION_TARGETS", "ALLOW_PRIVATE_PERFORMANCE_TARGETS"]
): boolean {
  return allowPrivateEnvKeys.some((key) => process.env[key] === "true");
}

export function allowInsecureAutomationTls(): boolean {
  return process.env.ALLOW_INSECURE_AUTOMATION_TLS === "true";
}

function isLocalAutomationHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!normalized) return true;
  if (normalized === "localhost" || !normalized.includes(".")) return true;
  return (
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal") ||
    normalized.endsWith(".home.arpa") ||
    normalized.endsWith(".lan") ||
    normalized.endsWith(".intranet") ||
    normalized.endsWith(".corp") ||
    normalized.endsWith(".localdomain")
  );
}

export function isPrivateOrBlockedTargetHost(rawHost: string, allowPrivate = false): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) return true;
  if (isIP(host)) {
    const kind = classifyAddress(host);
    if (kind === "blocked") return true;
    if (kind === "private" && !allowPrivate) return true;
    return false;
  }
  return !allowPrivate && isLocalAutomationHost(host);
}

/**
 * Validates that an automation target URL uses http/https, has no embedded credentials,
 * and is not pointing to blocked metadata/link-local endpoints (always refused) or
 * loopback/private network endpoints (refused unless explicitly allowed).
 */
export function assertSafeTargetUrl(
  rawUrl: string,
  allowPrivateEnvKeys: readonly string[] = ["ALLOW_PRIVATE_AUTOMATION_TARGETS", "ALLOW_PRIVATE_PERFORMANCE_TARGETS"]
): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BadRequestException("targetUrl must be a valid http or https URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new BadRequestException("targetUrl must use http or https.");
  }
  if (parsed.username || parsed.password) {
    throw new BadRequestException("targetUrl must not contain embedded credentials.");
  }

  const allowPrivate = allowPrivateAutomationTargets(allowPrivateEnvKeys);
  if (isPrivateOrBlockedTargetHost(parsed.hostname, allowPrivate)) {
    throw new BadRequestException(
      "Private, loopback, or metadata target URLs are blocked. Set ALLOW_PRIVATE_AUTOMATION_TARGETS=true for private non-metadata testing."
    );
  }

  return parsed.toString();
}

export type DnsLookupFn = (
  host: string,
  options: { all: true; verbatim: true }
) => Promise<Array<{ address: string; family: number }>>;

export interface ResolvedAutomationTarget {
  url: URL;
  address: string;
  family: 4 | 6;
}

/**
 * Syntax + DNS-resolved SSRF check for automation URLs.
 * Resolves all A/AAAA records and rejects any blocked (metadata/link-local) or
 * private (unless allowPrivate=true) IP address.
 */
export async function resolveSafeAutomationTarget(
  rawUrl: string,
  options: {
    allowPrivate?: boolean;
    allowPrivateEnvKeys?: readonly string[];
    lookup?: DnsLookupFn;
  } = {}
): Promise<ResolvedAutomationTarget> {
  const allowPrivate = options.allowPrivate ?? allowPrivateAutomationTargets(options.allowPrivateEnvKeys);
  const safeStr = assertSafeTargetUrl(
    rawUrl,
    allowPrivate ? ["ALLOW_PRIVATE_AUTOMATION_TARGETS", "ALLOW_PRIVATE_PERFORMANCE_TARGETS"] : []
  );
  // Re-check explicitly when allowPrivate=false is forced via options
  const url = new URL(safeStr);
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isPrivateOrBlockedTargetHost(host, allowPrivate)) {
    throw new BadRequestException(
      "Private, loopback, or metadata target URLs are blocked."
    );
  }

  let addresses: Array<{ address: string; family: number }>;
  if (isIP(host)) {
    addresses = [{ address: host, family: isIP(host) }];
  } else {
    const lookup: DnsLookupFn = options.lookup ?? ((name, opts) => dns.promises.lookup(name, opts));
    try {
      addresses = await lookup(host, { all: true, verbatim: true });
    } catch {
      throw new BadRequestException("Target host name could not be resolved.");
    }
  }

  if (!addresses.length) {
    throw new BadRequestException("Target host name could not be resolved.");
  }

  for (const entry of addresses) {
    const kind = classifyAddress(entry.address);
    if (kind === "blocked" || (kind === "private" && !allowPrivate)) {
      throw new BadRequestException("Target URL resolves to a blocked or private IP address.");
    }
  }

  const chosen = addresses[0];
  return { url, address: chosen.address, family: chosen.family === 6 ? 6 : 4 };
}
