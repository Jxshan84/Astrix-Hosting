import type { NextConfig } from "next";

// Preview deployments never inherit production API credentials or endpoints.
const isPreview = process.env.VERCEL_ENV === "preview";
// Only the disposable GitHub Actions runner may build against the exact loopback fixture.
const ciLoopback = process.env.GITHUB_ACTIONS === "true" && process.env.CI === "true" && !process.env.VERCEL && !process.env.VERCEL_ENV && process.env.ASTRIX_CI_LOOPBACK === "1";
const backendUrl = (isPreview ? process.env.PREVIEW_BACKEND_URL : process.env.BACKEND_URL)?.trim() ||
  (process.env.NODE_ENV === "production" ? "" : "http://127.0.0.1:4000");
const publicBackendUrl = (isPreview ? process.env.NEXT_PUBLIC_PREVIEW_BACKEND_URL : process.env.NEXT_PUBLIC_BACKEND_URL)?.trim();
if (!isPreview && process.env.NODE_ENV === "production" && (!backendUrl || !publicBackendUrl)) {
  throw new Error("BACKEND_URL and NEXT_PUBLIC_BACKEND_URL must be configured for production.");
}
if (isPreview && Boolean(backendUrl) !== Boolean(publicBackendUrl)) {
  throw new Error("Configure both preview backend origins or neither.");
}

function validateBackendOrigin(value: string, label: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} must be an absolute HTTP(S) origin.`);
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    (process.env.NODE_ENV === "production" && url.protocol !== "https:" && !(ciLoopback && url.origin === "http://127.0.0.1:4000"))
  ) {
    throw new Error(`${label} must be an exact HTTPS origin in production.`);
  }
  return url.origin;
}

const validatedBackendUrl = backendUrl ? validateBackendOrigin(backendUrl, "Backend URL") : "";
const validatedPublicBackendUrl = publicBackendUrl ? validateBackendOrigin(publicBackendUrl, "Public backend URL") : "";
if (process.env.NODE_ENV === "production" && validatedBackendUrl !== validatedPublicBackendUrl) {
  throw new Error("API and WebSocket backend origins must match.");
}

const nextConfig: NextConfig = {
  turbopack: {
    root: process.cwd(),
  },
  env: { NEXT_PUBLIC_BACKEND_URL: validatedPublicBackendUrl },
  async rewrites() {
    if (!validatedBackendUrl) return [];
    return {
      beforeFiles: [
        {
          source: "/api/support/tickets",
          destination: `${validatedBackendUrl}/api/tickets`,
        },
        {
          source: "/api/support/tickets/:path*",
          destination: `${validatedBackendUrl}/api/tickets/:path*`,
        },
        {
          source: "/api/support/admin/:path*",
          destination: `${validatedBackendUrl}/api/admin/:path*`,
        },
        {
          source: "/api/auth/:path*",
          destination: `${validatedBackendUrl}/api/auth/:path*`,
        },
        {
          source: "/api/servers/:path*",
          destination: `${validatedBackendUrl}/api/servers/:path*`,
        },
        {
          source: "/api/:path*",
          destination: `${validatedBackendUrl}/api/:path*`,
        },
      ],
    };
  },
};

export default nextConfig;
