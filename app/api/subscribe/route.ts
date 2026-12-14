import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { sendSubscriptionConfirmedEmail, sendEmail } from '@/app/lib/email';
import { validatePublicSubmission } from '@/app/lib/security';
import { subscriptionSchema } from '@/app/lib/validation-schemas';

export const dynamic = 'force-dynamic';

const DATA_DIR = path.join(process.cwd(), '.data');
const SUBSCRIBERS_FILE = path.join(DATA_DIR, 'subscribers.json');

interface Subscriber {
  email: string;
  source?: string;   // e.g. 'purple-soul-upgrade', 'artstay-upgrade', undefined = general
  releaseId?: string;
  subscribedAt: string;
  token?: string;
}

export async function POST(request: NextRequest) {
  const validation = await validatePublicSubmission(request, subscriptionSchema, {
    rateLimit: 'strict',
    sanitizationRules: {
      email: 'email'
    }
  });

  if (validation instanceof NextResponse) return validation;
  const { email, source } = validation.data;

  try {
    // Ensure data directory exists
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    const normalised = email.toLowerCase().trim();

    // Load existing subscribers and check for duplicates
    let subscribers: Subscriber[] = [];
    try {
      if (fs.existsSync(SUBSCRIBERS_FILE)) {
        const content = fs.readFileSync(SUBSCRIBERS_FILE, 'utf8');
        subscribers = JSON.parse(content);
      }
    } catch (readErr) {
      console.error('[subscribe] read error', readErr);
    }

    const isDiwanAlert = source === 'diwan-e-sama-activation';
    if (subscribers.some((s) => s.email === normalised && (isDiwanAlert ? s.source === 'diwan-e-sama-activation' : s.source !== 'diwan-e-sama-activation'))) {
      return NextResponse.json({ 
        ok: true, 
        message: "You're already on the list", 
        alreadySubscribed: true 
      });
    }

    // Generate token and save new subscriber
    let token;
    try {
      token = randomBytes(24).toString('hex');
    } catch {
      token = Math.random().toString(36).substring(2) + Date.now().toString(36);
    }

    subscribers.push({ 
      email: normalised,
      ...(source ? { source } : {}),
      subscribedAt: new Date().toISOString(),
      token
    });

    try {
      fs.writeFileSync(SUBSCRIBERS_FILE, JSON.stringify(subscribers, null, 2), 'utf8');
    } catch (writeErr: any) {
      console.error('[subscribe] write error', writeErr);
      return NextResponse.json({ error: 'Failed to save subscription' }, { status: 500 });
    }

    // Send confirmation email (Fire and Forget)
    const confirmation = isDiwanAlert
      ? sendEmail({
          to: normalised,
          subject: 'Diwan-e-Sama activation alert | Sufi FM',
          html: '<p>Your request for a Diwan-e-Sama activation alert has been saved. You have not applied for an RJ position.</p><p><a href="https://sufipulse.com/unsubscribe?email=' + encodeURIComponent(normalised) + '&amp;token=' + encodeURIComponent(token) + '">Unsubscribe</a></p>',
          text: 'Your request for a Diwan-e-Sama activation alert has been saved. You have not applied for an RJ position. Unsubscribe: https://sufipulse.com/unsubscribe?email=' + encodeURIComponent(normalised) + '&token=' + encodeURIComponent(token),
        })
      : sendSubscriptionConfirmedEmail(normalised, token);
    confirmation.catch(err => {
      console.error('[subscribe] confirmation email failed internally', err);
    });

    return NextResponse.json({ 
      ok: true, 
      message: "You're on the list" 
    });

  } catch (err: any) {
    console.error('[subscribe] critical failure', err);
    return NextResponse.json({ 
      error: 'Server error'
    }, { status: 500 });
  }
}
