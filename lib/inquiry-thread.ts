export interface InquiryThreadMessage {
  id: string;
  senderRole: 'user' | 'admin';
  senderName: string;
  body: string;
  createdAt: string;
}

export function normalizeInquiryThread(item: any): InquiryThreadMessage[] {
  if (Array.isArray(item?.messages) && item.messages.length > 0) {
    return item.messages;
  }
  if (item?.message) {
    return [
      {
        id: `msg_init_${item.id || '0'}`,
        senderRole: 'user',
        senderName: item.name || 'Sender',
        body: String(item.message),
        createdAt: item.submittedAt || item.created_at || new Date().toISOString(),
      },
    ];
  }
  return [];
}
