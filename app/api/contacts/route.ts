import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { entityGetAll, entityCreate } from '@/lib/entity-storage-server';
import { notifyAdminNewSubmission } from '@/lib/send-notification';
import { sendInquiryConfirmationEmail } from '@/app/lib/email';
import { getAuthUser, requireAdmin } from '@/server/middleware/authenticate';
import { usersRepository } from '@/server/db/repositories/users';
import { contactFormSchema } from '@/app/lib/validation-schemas';
import { validatePublicSubmission } from '@/app/lib/security';
import { normalizeInquiryThread, type InquiryThreadMessage } from '@/lib/inquiry-thread';

export async function GET(request: NextRequest) {
  const authResult = await requireAdmin(request);
  if (authResult instanceof NextResponse) return authResult;

  try {
    const items = entityGetAll('inquiries').map((item: any) => ({
      ...item,
      messages: normalizeInquiryThread(item),
    }));
    const sorted = items.sort(
      (a: any, b: any) =>
        new Date(b.lastMessageAt || b.updated_at || b.submittedAt || b.created_at || 0).getTime() -
        new Date(a.lastMessageAt || a.updated_at || a.submittedAt || a.created_at || 0).getTime()
    );
    return NextResponse.json(sorted);
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const validation = await validatePublicSubmission(request, contactFormSchema, {
    rateLimit: 'strict',
    sanitizationRules: {
      name: 'text',
      email: 'email',
      subject: 'text',
      category: 'text',
      message: 'text',
    },
  });

  if (validation instanceof NextResponse) return validation;
  const body = validation.data;

  try {
    const authUser = await getAuthUser(request).catch(() => null);
    const matchedAccount =
      authUser ||
      (body.email ? usersRepository.findByEmail(body.email.trim().toLowerCase()) : null);

    const now = new Date().toISOString();
    const timestamp = Date.now().toString().slice(-4);
    const random = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
    const inquiryId = `SP-INQ-${timestamp}${random}`;
    const trackingToken = crypto.randomBytes(32).toString('hex');

    const initialMessage: InquiryThreadMessage = {
      id: `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      senderRole: 'user',
      senderName: body.name,
      body: body.message,
      createdAt: now,
    };

    const record = entityCreate('inquiries', {
      ...body,
      email: body.email.trim().toLowerCase(),
      inquiryId,
      userId: matchedAccount?.id || undefined,
      trackingToken,
      status: 'submitted',
      priority: 'medium',
      messages: [initialMessage],
      unreadByAdmin: true,
      unreadByUser: false,
      submittedAt: now,
      lastMessageAt: now,
    });

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin || 'https://sufipulse.com';
    const trackingUrl = `${appUrl}/inquiries/${encodeURIComponent(inquiryId)}?token=${encodeURIComponent(trackingToken)}`;

    // Notify admin
    notifyAdminNewSubmission('institutional inquiry', body.name, body.subject || body.category).catch((err) =>
      console.error('[notify]', err?.message || err)
    );

    // Send confirmation email to user with direct conversation thread link
    sendInquiryConfirmationEmail(body.email, {
      name: body.name,
      referenceId: inquiryId,
      category: body.category,
      trackingUrl,
    }).catch((err) => console.error('[email]', err?.message || err));

    return NextResponse.json(
      {
        id: record.id,
        inquiryId,
        trackingToken,
        status: 'submitted',
        submittedAt: now,
      },
      { status: 201 }
    );
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
