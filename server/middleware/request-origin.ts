import { type NextRequest } from 'next/server';

function firstHeaderValue(value: string | null): string {
  return value ? value.split(',')[0].trim() : '';
}

/**
 * Determines whether the incoming browser request arrived over HTTPS,
 * accounting for reverse proxies (Nginx -> Docker container HTTP upstream).
 */
export function isHttpsRequest(req: NextRequest): boolean {
  if (req.nextUrl.protocol === 'https:') return true;
  if (firstHeaderValue(req.headers.get('x-forwarded-proto')).toLowerCase() === 'https') return true;

  const origin = req.headers.get('origin');
  if (origin && origin.toLowerCase().startsWith('https://')) {
    return true;
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (process.env.NODE_ENV === 'production' && appUrl && appUrl.toLowerCase().startsWith('https://')) {
    const hostname = req.nextUrl.hostname.toLowerCase();
    if (hostname !== 'localhost') return true;
  }

  return false;
}

/**
 * Blocks cross-origin browser mutations while supporting Next.js standalone
 * containers running behind reverse proxies (where req.nextUrl.origin reflects
 * the internal container bind address rather than the public HTTPS origin).
 */
export function isCrossOriginRequest(req: NextRequest): boolean {
  if (req.headers.get('sec-fetch-site') === 'cross-site') return true;

  const origin = req.headers.get('origin');
  if (!origin) return false;

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return true;
  }

  if (originUrl.origin === req.nextUrl.origin) return false;

  const forwardedHost = firstHeaderValue(req.headers.get('x-forwarded-host'));
  const hostHeader = firstHeaderValue(req.headers.get('host'));
  const effectiveHost = (forwardedHost || hostHeader || req.nextUrl.host).toLowerCase();
  const forwardedProto = firstHeaderValue(req.headers.get('x-forwarded-proto')).toLowerCase();

  if (effectiveHost && originUrl.host.toLowerCase() === effectiveHost) {
    if (forwardedProto) {
      if (originUrl.protocol === `${forwardedProto}:`) return false;
    } else if (originUrl.protocol === 'https:' || originUrl.protocol === req.nextUrl.protocol) {
      return false;
    }
  }

  for (const configured of [process.env.NEXT_PUBLIC_APP_URL, process.env.SUFIPULSE_SUNO_OAUTH_REDIRECT_URI]) {
    if (!configured) continue;
    try {
      if (originUrl.origin === new URL(configured).origin) return false;
    } catch {
      // Ignore malformed optional env value
    }
  }

  return true;
}
