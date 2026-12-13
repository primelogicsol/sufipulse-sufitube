import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { entityCreate, entityGetAll, entityGetById, entityUpdate } from '@/lib/entity-storage-server';
import { getAuthUser } from '@/server/middleware/authenticate';
import { applyRateLimit, rateLimiters } from '@/server/middleware/rate-limit';
import { sanitizeObject } from '@/app/lib/sanitize';
import { notifyAdminNewSubmission, sendNotification } from '@/lib/send-notification';
import { normalizeInquiryThread, type InquiryThreadMessage } from '@/lib/inquiry-thread';

function belongsToUser(item: any, user: { id: string; email: string }): boolean {
  if (!item) return false;
  if (item.userId && item.userId === user.id) return true;
  if (user.email && item.email && String(item.email).toLowerCase() === String(user.email).toLowerCase()) {
    return true;
  }
  return false;
}

function sanitizeForUser(item: any) {
  return {
    id: item.id,
    inquiryId: item.inquiryId || item.id,
    name: item.name,
    email: item.email,
    subject: item.subject,
    category: item.category || 'general_inquiry',
    status: item.status || 'submitted',
    unreadByUser: Boolean(item.unreadByUser),
    submittedAt: item.submittedAt || item.created_at,
    lastMessageAt: item.lastMessageAt || item.updated_at || item.submittedAt || item.created_at,
    messages: normalizeInquiryThread(item),
  };
}

export async function GET(request: NextRequest) {
  const user = await getAuthUser(request);
  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  const all = entityGetAll('inquiries');
  const mine = all
    .filter((item: any) => belongsToUser(item, user))
    .map((item: any) => {
      // Backfill userId on legacy inquiries matched by verified account email
      if (!item.userId && user.is_verified) {
        entityUpdate('inquiries', item.id, { userId: user.id } as any);
      }
      return sanitizeForUser(item);
    })
    .sort(
      (a: any, b: any) =>
        new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime()
    );

  return NextResponse.json({
    inquiries: mine,
    unreadCount: mine.filter((i: any) => i.unreadByUser).length,
  });
}

export async function PATCH(request: NextRequest) {
  const user = await getAuthUser(request);
  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const id = typeof body?.id === 'string' ? body.id : '';
  if (!id) return NextResponse.json({ error: 'Inquiry ID required' }, { status: 400 });

  const item: any = entityGetById('inquiries', id);
  if (!item || !belongsToUser(item, user)) {
    return NextResponse.json({ error: 'Inquiry not found' }, { status: 404 });
  }

  const updated = entityUpdate('inquiries', id, {
    unreadByUser: false,
    userId: item.userId || user.id,
  } as any);

  return NextResponse.json(sanitizeForUser(updated));
}

export async function POST(request: NextRequest) {
  const limited = await applyRateLimit(request, rateLimiters.standard);
  if (limited) return limited;

  const user = await getAuthUser(request);
  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const action = body?.action === 'create' ? 'create' : 'reply';
    const now = new Date().toISOString();
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin || 'https://sufipulse.com';

    if (action === 'create') {
      const rawSubject = typeof body?.subject === 'string' ? body.subject.trim() : '';
      const rawCategory = typeof body?.category === 'string' ? body.category.trim() : 'general_inquiry';
      const rawMessage = typeof body?.message === 'string' ? body.message.trim() : '';

      if (rawSubject.length < 3 || rawSubject.length > 200) {
        return NextResponse.json({ error: 'Subject must be between 3 and 200 characters.' }, { status: 400 });
      }
      if (rawMessage.length < 10 || rawMessage.length > 5000) {
        return NextResponse.json({ error: 'Message must be between 10 and 5,000 characters.' }, { status: 400 });
      }

      const clean = sanitizeObject(
        { subject: rawSubject, category: rawCategory, message: rawMessage },
        { subject: 'text', category: 'text', message: 'text' }
      );

      const timestamp = Date.now().toString().slice(-4);
      const random = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
      const inquiryId = `SP-INQ-${timestamp}${random}`;
      const trackingToken = crypto.randomBytes(32).toString('hex');

      const initialMessage: InquiryThreadMessage = {
        id: `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        senderRole: 'user',
        senderName: user.full_name || user.email,
        body: clean.message,
        createdAt: now,
      };

      const created = entityCreate('inquiries', {
        name: user.full_name || user.email,
        email: user.email.toLowerCase(),
        subject: clean.subject,
        category: clean.category,
        message: clean.message,
        inquiryId,
        userId: user.id,
        trackingToken,
        status: 'submitted',
        priority: 'medium',
        messages: [initialMessage],
        unreadByAdmin: true,
        unreadByUser: false,
        submittedAt: now,
        lastMessageAt: now,
      });

      notifyAdminNewSubmission('dashboard inquiry', user.full_name || user.email, clean.subject).catch(() => {});

      return NextResponse.json(sanitizeForUser(created), { status: 201 });
    }

    // Reply to an existing inquiry owned by this user
    const id = typeof body?.id === 'string' ? body.id : '';
    const rawReply = typeof body?.message === 'string' ? body.message.trim() : '';
    if (!id) return NextResponse.json({ error: 'Inquiry ID is required.' }, { status: 400 });
    if (rawReply.length < 2 || rawReply.length > 5000) {
      return NextResponse.json({ error: 'Reply must be between 2 and 5,000 characters.' }, { status: 400 });
    }

    const item: any = entityGetById('inquiries', id);
    if (!item || !belongsToUser(item, user)) {
      return NextResponse.json({ error: 'Inquiry not found.' }, { status: 404 });
    }
    if (item.status === 'archived') {
      return NextResponse.json({ error: 'This inquiry has been archived. Please open a new inquiry.' }, { status: 400 });
    }

    const clean = sanitizeObject({ message: rawReply }, { message: 'text' });
    const existing = normalizeInquiryThread(item);
    const replyEntry: InquiryThreadMessage = {
      id: `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      senderRole: 'user',
      senderName: user.full_name || item.name || user.email,
      body: clean.message,
      createdAt: now,
    };

    const nextStatus =
      item.status === 'awaiting_response' || item.status === 'resolved'
        ? 'under_review'
        : item.status || 'submitted';

    const updated = entityUpdate('inquiries', id, {
      userId: item.userId || user.id,
      messages: [...existing, replyEntry],
      status: nextStatus,
      unreadByAdmin: true,
      unreadByUser: false,
      lastMessageAt: now,
      updated_at: now,
    } as any);

    const adminEmail = process.env.ADMIN_EMAIL || process.env.FROM_EMAIL || 'noreply@sufipulse.com';
    sendNotification({
      to: adminEmail,
      subject: `[SufiPulse] User reply on ${item.inquiryId || item.id}: ${item.subject}`,
      name: 'Admin',
      role: 'admin',
      event: 'inquiry_user_reply',
      reference: item.inquiryId,
      message: `${user.full_name || item.name || user.email} replied on inquiry ${item.inquiryId || item.id} ("${item.subject}"):\n\n"${clean.message}"`,
      action_url: `${appUrl}/admin/inquiries`,
    }).catch(() => {});

    return NextResponse.json(sanitizeForUser(updated));
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Failed to send message.' }, { status: 500 });
  }
}
