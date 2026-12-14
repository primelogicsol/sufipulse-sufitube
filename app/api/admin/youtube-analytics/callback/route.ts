import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { saveYTAnalyticsToken, normalizeYTAnalyticsCredential } from '@/app/lib/server/youtube-analytics-oauth-store';
import { YOUTUBE_CHANNEL_ID } from '@/lib/youtube-identity';

const OAUTH_STATE_COOKIE = 'sufipulse_yt_oauth_state';
const OAUTH_RETURN_COOKIE = 'sufipulse_yt_oauth_return';
const CANONICAL_CHANNEL_ID = YOUTUBE_CHANNEL_ID;

function statesMatch(expected: string | undefined, received: string | null): boolean {
  if (!expected || !received) return false;
  const expectedBuffer = Buffer.from(expected);
  const receivedBuffer = Buffer.from(received);
  if (expectedBuffer.length !== receivedBuffer.length) return false;
  return timingSafeEqual(expectedBuffer, receivedBuffer);
}

function redirectAndClearState(url: string): NextResponse {
  const response = NextResponse.redirect(url);
  response.cookies.set(OAUTH_RETURN_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/admin/youtube-analytics/callback',
    maxAge: 0,
  });
  response.cookies.set(OAUTH_STATE_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/admin/youtube-analytics/callback',
    maxAge: 0,
  });
  return response;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const error = searchParams.get('error');
  const state = searchParams.get('state');
  const expectedState = request.cookies.get(OAUTH_STATE_COOKIE)?.value;

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
  const storedReturnTo = request.cookies.get(OAUTH_RETURN_COOKIE)?.value;
  const returnTo = storedReturnTo && /^\/admin\/pipeline\/draft_\d+_[a-f0-9]+$/.test(storedReturnTo)
    ? storedReturnTo : '/admin/youtube-analytics';
  const adminUrl = `${appUrl}${returnTo}`;

  if (!statesMatch(expectedState, state)) {
    return redirectAndClearState(`${adminUrl}?yt_auth=error&reason=invalid_oauth_state`);
  }

  if (error || !code) {
    return redirectAndClearState(`${adminUrl}?yt_auth=denied`);
  }

  const clientId = normalizeYTAnalyticsCredential(process.env.YOUTUBE_CLIENT_ID, 'YOUTUBE_CLIENT_ID');
  const clientSecret = normalizeYTAnalyticsCredential(process.env.YOUTUBE_CLIENT_SECRET, 'YOUTUBE_CLIENT_SECRET');
  if (!clientId || !clientSecret) {
    return redirectAndClearState(`${adminUrl}?yt_auth=error&reason=missing_credentials`);
  }

  const redirectUri = `${appUrl}/api/admin/youtube-analytics/callback`;

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
      cache: 'no-store',
    });

    const tokens = await tokenRes.json();
    if (!tokenRes.ok || !tokens.access_token) {
      throw new Error(tokens.error_description || tokens.error || 'Token exchange failed');
    }
    if (!tokens.refresh_token) {
      throw new Error('No refresh token returned — reconnect with consent to grant offline read-only access.');
    }

    // CANONICAL CHANNEL VERIFICATION
    const testAnalyticsUrl = new URL('https://youtubeanalytics.googleapis.com/v2/reports');
    testAnalyticsUrl.searchParams.set('ids', `channel==${CANONICAL_CHANNEL_ID}`);
    testAnalyticsUrl.searchParams.set('startDate', '2020-01-01');
    const endDate = new Date().toISOString().split('T')[0];
    testAnalyticsUrl.searchParams.set('endDate', endDate);
    testAnalyticsUrl.searchParams.set('metrics', 'views');
    
    const verificationRes = await fetch(testAnalyticsUrl.toString(), {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      cache: 'no-store'
    });

    if (!verificationRes.ok) {
      throw new Error('Authorized account does not have Analytics access to the canonical SufiPulse USA channel. Please log in with the correct Brand Account manager/owner.');
    }

    if (returnTo.startsWith('/admin/pipeline/')) {
      const permissionRes = await fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(tokens.access_token), { cache: 'no-store' });
      const permission = await permissionRes.json().catch(() => ({}));
      if (!permissionRes.ok || !String(permission.scope || '').split(' ').includes('https://www.googleapis.com/auth/youtube.upload')) {
        throw new Error('Google did not grant YouTube upload permission. Please reconnect and approve uploading videos.');
      }
      const channelRes = await fetch('https://www.googleapis.com/youtube/v3/channels?part=id&mine=true', {
        headers: { Authorization: `Bearer ${tokens.access_token}` }, cache: 'no-store',
      });
      const channelData = await channelRes.json().catch(() => ({}));
      if (!channelRes.ok || !channelData.items?.some((item: any) => item.id === CANONICAL_CHANNEL_ID)) {
        throw new Error('Connected YouTube identity cannot access the SufiPulse USA channel. Select the correct channel when reconnecting.');
      }
    }
    await saveYTAnalyticsToken({
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresInSeconds: Number(tokens.expires_in || 3600),
    });

    return redirectAndClearState(`${adminUrl}?yt_auth=success`);
  } catch (err: any) {
    console.error('[youtube-analytics/callback]', err);
    return redirectAndClearState(
      `${adminUrl}?yt_auth=error&reason=${encodeURIComponent(err.message || 'token_exchange_failed')}`
    );
  }
}
