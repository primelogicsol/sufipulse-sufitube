import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { entityGetById, entityUpdate } from '@/lib/entity-storage-server';
import { requireAdmin } from '@/server/middleware/authenticate';
import { sendNotification } from '@/lib/send-notification';
import { sanitizeObject } from '@/app/lib/sanitize';
import { normalizeInquiryThread, type InquiryThreadMessage } from '@/lib/inquiry-thread';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const item: any = entityGetById('inquiries', id);
  if (!item) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({
    ...item,
    messages: normalizeInquiryThread(item),
  });
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { id } = await params;
    const body = await request.json();
    const allowed: Record<string, any> = {};
    if (typeof body.status === 'string') allowed.status = body.status;
    if (typeof body.priority === 'string') allowed.priority = body.priority;
    if (body.assignedTo === null || typeof body.assignedTo === 'string') allowed.assignedTo = body.assignedTo;
    if (typeof body.admin_notes === 'string') allowed.admin_notes = body.admin_notes.slice(0, 5000);
    if (typeof body.unreadByAdmin === 'boolean') allowed.unreadByAdmin = body.unreadByAdmin;

    const patch: Record<string, any> = {
      ...allowed,
      updated_at: new Date().toISOString(),
    };

    const updated: any = entityUpdate('inquiries', id, patch);
    if (!updated) return NextResponse.json({ error: 'Inquiry not found' }, { status: 404 });
    return NextResponse.json({
      ...updated,
      messages: normalizeInquiryThread(updated),
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

/**
 * POST /api/contacts/[id]
 * Admin sends an official reply into the two-way inquiry thread.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { id } = await params;
    const item: any = entityGetById('inquiries', id);
    if (!item) return NextResponse.json({ error: 'Inquiry not found' }, { status: 404 });

    const raw = await request.json();
    const rawReply = typeof raw?.replyMessage === 'string' ? raw.replyMessage.trim() : '';
    if (rawReply.length < 2 || rawReply.length > 5000) {
      return NextResponse.json({ error: 'Reply message must be between 2 and 5,000 characters.' }, { status: 400 });
    }

    const clean = sanitizeObject({ replyMessage: rawReply }, { replyMessage: 'text' });
    const now = new Date().toISOString();
    const existingMessages = normalizeInquiryThread(item);

    // Ensure guest trackingToken exists even on legacy records created before two-way threading
    const trackingToken = item.trackingToken || crypto.randomBytes(32).toString('hex');

    const replyEntry: InquiryThreadMessage = {
      id: `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      senderRole: 'admin',
      senderName: auth.full_name || 'SufiPulse Institutional Desk',
      body: clean.replyMessage,
      createdAt: now,
    };

    const nextStatus =
      typeof raw?.status === 'string' && raw.status
        ? raw.status
        : item.status === 'resolved'
          ? 'resolved'
          : 'awaiting_response';

    const updated: any = entityUpdate('inquiries', id, {
      trackingToken,
      messages: [...existingMessages, replyEntry],
      status: nextStatus,
      unreadByAdmin: false,
      unreadByUser: true,
      replied_at: now,
      lastMessageAt: now,
      updated_at: now,
    } as any);

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin || 'https://sufipulse.com';
    const actionUrl = item.userId
      ? `${appUrl}/user/inquiries?ref=${encodeURIComponent(item.inquiryId || item.id)}`
      : `${appUrl}/inquiries/${encodeURIComponent(item.inquiryId || item.id)}?token=${encodeURIComponent(trackingToken)}`;

    if (item.email) {
      sendNotification({
        to: item.email,
        subject: `[SufiPulse] Response to your inquiry: ${item.subject || item.inquiryId}`,
        name: item.name || 'Friend',
        role: item.userId ? 'member' : 'guest',
        event: 'inquiry_reply',
        reference: item.inquiryId,
        message: `SufiPulse Institutional Coordination has replied to your inquiry "${item.subject || item.inquiryId}":\n\n"${clean.replyMessage}"\n\nYou can view the full conversation and send a follow-up reply using the button below.`,
        action_url: actionUrl,
      }).catch((err) => console.error('[inquiry reply email]', err?.message || err));
    }

    return NextResponse.json({
      ...updated,
      messages: normalizeInquiryThread(updated),
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
