import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { validatePublicSubmission } from '@/app/lib/security';
import { subscriptionSchema } from '@/app/lib/validation-schemas';
import { z } from 'zod';
import { sendEmail } from '@/app/lib/email';

const premiereSubscriptionSchema = subscriptionSchema.extend({
  releaseId: z.string().trim().min(1).max(200).optional(),
  category: z.enum(['sufiwave', 'sufi-fm', 'all']).optional(),
}).refine(value => !(value.category && value.releaseId), { message: 'Select a category or a release, not both.' });

export const dynamic = 'force-dynamic';

const DATA_DIR = path.join(process.cwd(), '.data');
const SUBSCRIBERS_FILE = path.join(DATA_DIR, 'subscribers.json');

interface Subscriber {
  email: string;
  source?: string;
  releaseId?: string;
  category?: 'sufiwave' | 'sufi-fm' | 'all';
  subscribedAt: string;
  token?: string;
}

/**
 * POST /api/release-premieres/notify
 *
 * Saves a premiere-specific notification subscription to the filesystem
 * subscriber store (.data/subscribers.json) — same backing store as
 * /api/subscribe, so the admin can see all subscribers in one place.
 *
 * Previously required RELEASE_STORAGE_BACKEND=postgres and returned 503
 * on the current filesystem deployment. Now works without a database.
 */
export async function POST(request: NextRequest) {
  const validation = await validatePublicSubmission(request, premiereSubscriptionSchema, {
    rateLimit: 'strict',
    sanitizationRules: { email: 'email' },
  });
  if (validation instanceof NextResponse) return validation;

  const { email, releaseId, category } = validation.data;

  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

    const normalised = email.toLowerCase().trim();

    let subscribers: Subscriber[] = [];
    try {
      if (fs.existsSync(SUBSCRIBERS_FILE)) {
        subscribers = JSON.parse(fs.readFileSync(SUBSCRIBERS_FILE, 'utf8'));
      }
    } catch (readErr) {
      console.error('[release-premieres/notify] read error', readErr);
      return NextResponse.json({ error: 'Subscriber store unavailable' }, { status: 503 });
    }

    // Idempotent: if already subscribed for this premiere, return success silently
    const alreadySubscribed = subscribers.some(
      (s) => s.email === normalised && s.source === 'premiere-notify' && (category ? s.category === category : !s.category && s.releaseId === releaseId)
    );
    if (alreadySubscribed) {
      return NextResponse.json({
        success: true,
        message: "You're already on the release alert list.",
        alreadySubscribed: true,
      });
    }

    const token = randomBytes(32).toString('hex');
    subscribers.push({
      email: normalised,
      source: 'premiere-notify',
      ...(releaseId ? { releaseId } : {}),
      ...(category ? { category } : {}),
      subscribedAt: new Date().toISOString(),
      token,
    });

    try {
      fs.writeFileSync(SUBSCRIBERS_FILE, JSON.stringify(subscribers, null, 2), 'utf8');
    } catch (writeErr: any) {
      console.error('[release-premieres/notify] write error', writeErr);
      return NextResponse.json({ error: 'Failed to save subscription' }, { status: 500 });
    }

    if (category) {
      const platform = category === 'all' ? 'SufiPulse (SufiTube, SufiWave and Sufi FM)' : category === 'sufiwave' ? 'SufiWave' : 'Sufi FM';
      const unsubscribe = 'https://sufipulse.com/api/subscribe/unsubscribe?email=' + encodeURIComponent(normalised) + '&token=' + encodeURIComponent(token) + (category === 'all' ? '&scope=premiere-platforms' : '');
      try {
        await sendEmail({
          to: normalised,
          subject: platform + ' premiere alerts | SufiPulse',
          html: '<p>Your request for ' + platform + ' premiere alerts has been saved.</p><p><a href="' + unsubscribe.replace('&', '&amp;') + '">Unsubscribe</a></p>',
          text: 'Your request for ' + platform + ' premiere alerts has been saved. Unsubscribe: ' + unsubscribe,
        });
      } catch {
        console.error('[release-premieres/notify] confirmation delivery failed');
      }
    }

    return NextResponse.json(
      { success: true, message: category === 'all' ? 'Your all-platform premiere alert subscription has been saved.' : category ? 'Your premiere alert request has been saved.' : "You're on the release alert list." },
      { status: 201 }
    );
  } catch (err: any) {
    console.error('[API /api/release-premieres/notify] POST ERROR:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
