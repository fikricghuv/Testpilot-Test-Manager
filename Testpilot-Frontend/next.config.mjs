import path from "path";
import { fileURLToPath } from "url";
import { withSentryConfig } from "@sentry/nextjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const isProd = process.env.NODE_ENV === "production";
let apiOrigin = "";
if (process.env.NEXT_PUBLIC_API_URL) {
  try {
    apiOrigin = new URL(process.env.NEXT_PUBLIC_API_URL).origin;
  } catch {
    apiOrigin = "";
  }
}

const extraOrigin = apiOrigin ? ` ${apiOrigin}` : "";
const devConnect = isProd ? "" : " http://localhost:* ws://localhost:*";
const scriptSrc = isProd
  ? "'self' 'unsafe-inline' https:"
  : "'self' 'unsafe-inline' 'unsafe-eval' https:";

const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  "object-src 'none'",
  `script-src ${scriptSrc}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https:${extraOrigin}`,
  "font-src 'self' data:",
  `media-src 'self' data: blob: https:${extraOrigin}`,
  `connect-src 'self' https: wss:${extraOrigin}${devConnect}`,
  `frame-src 'self' blob: https:${extraOrigin}`,
  "worker-src 'self' blob:",
].join("; ");

const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
];

/** @type {import("next").NextConfig} */
const nextConfig = {
  // Repo root has a lockfile but no `next`; pin Turbopack root so `next` resolves.
  turbopack: {
    root: __dirname,
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
  async redirects() {
    return [
      {
        source: "/projects/:id/agents/zyra",
        destination: "/projects/:id/agents/asistenqa",
        permanent: false,
      },
      {
        source: "/projects/:id/agents/zyra/:path*",
        destination: "/projects/:id/agents/asistenqa/:path*",
        permanent: false,
      },
    ];
  },
  async rewrites() {
    if (!process.env.NEXT_PUBLIC_API_URL?.includes(".trycloudflare.com")) {
      return [];
    }
    return [
      {
        source: "/api/:path*",
        destination: "http://backend:7000/api/:path*",
      },
    ];
  },
};

// Source maps upload is opt-in via SENTRY_AUTH_TOKEN on stage CI only.
// without an auth token we still wrap for webpack instrumentation but skip uploads.
const sentryWebpackPluginOptions = {
  org: "qable",
  // Must match Sentry project slug (renamed from javascript-nextjs)
  project: "app-testpilot-stage",
  silent: true,
  disableLogger: true,
  widenClientFileUpload: true,
  sourcemaps: {
    disable: !process.env.SENTRY_AUTH_TOKEN,
  },
  authToken: process.env.SENTRY_AUTH_TOKEN,
};

export default withSentryConfig(nextConfig, sentryWebpackPluginOptions);
