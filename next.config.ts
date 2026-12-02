import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Emit a self-contained Node server for Docker/Dokploy deployments.
  output: "standalone",
  // Vinext inspects multipart POSTs before route dispatch. Allow the upload
  // envelope here; /api/plans enforces 5 MB per file and 10 MB combined.
  experimental: { serverActions: { bodySizeLimit: '11mb' } },
  // Pages are revalidated on every visit so a deploy is picked up at once: a cached page would ask for the old build's
  // script chunks, which are gone (1 November 2026). Hashed files under /_next/static stay immutable.
  async headers() {
    // Pages are revalidated after a deploy (UBEC155). API routes and hashed static files keep their own Cache-Control
    // (no-store / immutable): vinext 1.4 applies config headers over a route's own, so they are left out here.
    const noCache = [{ key: "Cache-Control", value: "no-cache" }];
    // Security headers on every response (security audit, 1 December 2026). No script-src CSP yet: the framework
    // inlines its bootstrap scripts; the directives below are safe without nonces.
    const security = [
      { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'" },
    ];
    return [
      { source: "/:path*", headers: security },
      { source: "/", headers: noCache },
      { source: "/((?!api/|_next/static/).*)", headers: noCache },
    ];
  },
};

export default nextConfig;
