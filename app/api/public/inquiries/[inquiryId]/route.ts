import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { entityGetAll, entityUpdate } from '@/lib/entity-storage-server';
import { applyRateLimit, rateLimiters } from '@/server/middleware/rate-limit';
import { sanitizeObject } from '@/app/lib/sanitize';
import { sendNotification } from '@/lib/send-notification';
import { normalizeInquiryThread, type InquiryThreadMessage } from '@/lib/inquiry-thread';

function tokensMatch(expected: unknown, provided: unknown): boolean {
  if (typeof expected !== 'string' || typeof provided !== 'string') return false;
  if (!expected || expected.length !== provided.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
  } catch {
    return false;
  }
}

function findByInquiryRef(ref: string): any | null {
  const all = entityGetAll('inquiries');
  return (
    all.find(
      (i: any) =>
        (i.inquiryId && String(i.inquiryId).toLowerCase() === ref.toLowerCase()) ||
        i.id === ref
    ) || null
  );
}

function sanitizeGuestView(item: any) {
  return {
    id: item.id,
    inquiryId: item.inquiryId || item.id,
    name: item.name,
    subject: item.subject,
    category: item.category || 'general_inquiry',
    status: item.status || 'submitted',
    submittedAt: item.submittedAt || item.created_at,
    lastMessageAt: item.lastMessageAt || item.updated_at || item.submittedAt || item.created_at,
    messages: normalizeInquiryThread(item),
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ inquiryId: string }> }
) {
  const limited = await applyRateLimit(request, rateLimiters.standard);
  if (limited) return limited;

  const { inquiryId } = await params;
  const token = request.nextUrl.searchParams.get('token') || '';
  const item = findByInquiryRef(inquiryId);

  if (!item || !tokensMatch(item.trackingToken, token)) {
    return NextResponse.json({ error: 'Invalid or expired inquiry link.' }, { status: 403 });
  }

  if (item.unreadByUser) {
    entityUpdate('inquiries', item.id, { unreadByUser: false } as any);
  }

  return NextResponse.json(sanitizeGuestView(item));
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ inquiryId: string }> }
) {
  const limited = await applyRateLimit(request, rateLimiters.strict);
  if (limited) return limited;

  const { inquiryId } = await params;
  const body = await request.json().catch(() => ({}));
  const token = typeof body?.token === 'string' ? body.token : request.nextUrl.searchParams.get('token') || '';
  const rawMessage = typeof body?.message === 'string' ? body.message.trim() : '';

  const item = findByInquiryRef(inquiryId);
  if (!item || !tokensMatch(item.trackingToken, token)) {
    return NextResponse.json({ error: 'Invalid or expired inquiry link.' }, { status: 403 });
  }

  if (item.status === 'archived') {
    return NextResponse.json({ error: 'This inquiry has been archived. Please submit a new inquiry.' }, { status: 400 });
  }

  if (rawMessage.length < 2 || rawMessage.length > 5000) {
    return NextResponse.json({ error: 'Reply must be between 2 and 5,000 characters.' }, { status: 400 });
  }

  const clean = sanitizeObject({ message: rawMessage }, { message: 'text' });
  const now = new Date().toISOString();
  const existing = normalizeInquiryThread(item);

  const replyEntry: InquiryThreadMessage = {
    id: `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    senderRole: 'user',
    senderName: item.name || 'Visitor',
    body: clean.message,
    createdAt: now,
  };

  const nextStatus =
    item.status === 'awaiting_response' || item.status === 'resolved'
      ? 'under_review'
      : item.status || 'submitted';

  const updated = entityUpdate('inquiries', item.id, {
    messages: [...existing, replyEntry],
    status: nextStatus,
    unreadByAdmin: true,
    unreadByUser: false,
    lastMessageAt: now,
    updated_at: now,
  } as any);

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin || 'https://sufipulse.com';
  const adminEmail = process.env.ADMIN_EMAIL || process.env.FROM_EMAIL || 'noreply@sufipulse.com';
  sendNotification({
    to: adminEmail,
    subject: `[SufiPulse] Reply received on ${item.inquiryId || item.id}: ${item.subject}`,
    name: 'Admin',
    role: 'admin',
    event: 'inquiry_user_reply',
    reference: item.inquiryId,
    message: `${item.name || item.email} sent a follow-up reply on inquiry ${item.inquiryId || item.id} ("${item.subject}"):\n\n"${clean.message}"`,
    action_url: `${appUrl}/admin/inquiries`,
  }).catch(() => {});

  return NextResponse.json(sanitizeGuestView(updated));
}
