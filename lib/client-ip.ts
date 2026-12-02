import type { NextRequest } from 'next/server';

/**
 * The caller's address for rate limits. Traefik sets X-Real-Ip and appends the address it saw to X-Forwarded-For, so
 * the last hop is the one the proxy vouches for; the first value is whatever the client sent and can be forged.
 */
export function clientIp(request: NextRequest): string {
  const real = request.headers.get('x-real-ip')?.trim();
  if (real) return real.slice(0, 64);
  const hops = request.headers.get('x-forwarded-for')?.split(',').map(hop => hop.trim()).filter(Boolean) ?? [];
  return (hops.at(-1) ?? '').slice(0, 64);
}
