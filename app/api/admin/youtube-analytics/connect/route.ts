import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { normalizeYTAnalyticsCredential } from '@/app/lib/server/youtube-analytics-oauth-store';
import { requireAdmin } from '@/server/middleware/authenticate';

const SCOPES = [
  'https://www.googleapis.com/auth/yt-analytics.readonly',
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/youtube.force-ssl',
  'https://www.googleapis.com/auth/youtube.upload',
];

const OAUTH_STATE_COOKIE = 'sufipulse_yt_oauth_state';
const OAUTH_RETURN_COOKIE = 'sufipulse_yt_oauth_return';

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const clientId = normalizeYTAnalyticsCredential(process.env.YOUTUBE_CLIENT_ID, 'YOUTUBE_CLIENT_ID');
  if (!clientId) {
    return NextResponse.json({ error: 'YOUTUBE_CLIENT_ID not configured.' }, { status: 503 });
  }

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
  // Do not redirect an authenticated local editor to a different app/port.
  // Keep the registered callback unchanged until the administrator aligns it.
  if(process.env.NODE_ENV==='development'){
    const configured=new URL(appUrl),actual=request.nextUrl;
    const loopback=(host:string)=>['localhost','127.0.0.1','[::1]'].includes(host);
    if(loopback(configured.hostname)&&loopback(actual.hostname)&&configured.origin!==actual.origin){
      return NextResponse.json({error:'YouTube OAuth callback is configured for '+configured.origin+' but Studio is running at '+actual.origin+'. Align the registered Google callback and application configuration before reconnecting. Existing authorization is preserved.',code:'YOUTUBE_OAUTH_ORIGIN_MISMATCH'},{status:409});
    }
  }
  const redirectUri = `${appUrl}/api/admin/youtube-analytics/callback`;
  const payload = await request.json().catch(() => ({}));
  const returnTo = typeof payload.returnTo === 'string' && /^\/admin\/pipeline\/draft_\d+_[a-f0-9]+$/.test(payload.returnTo)
    ? payload.returnTo : '/admin/youtube-analytics';
  const state = randomBytes(32).toString('hex');

  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', SCOPES.join(' '));
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', state);

  const response = NextResponse.json({ authUrl: url.toString(), redirectUri, scopes: SCOPES });
  response.cookies.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/admin/youtube-analytics/callback',
    maxAge: 10 * 60,
  });

  response.cookies.set(OAUTH_RETURN_COOKIE, returnTo, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/admin/youtube-analytics/callback',
    maxAge: 10 * 60,
  });
  return response;
}
