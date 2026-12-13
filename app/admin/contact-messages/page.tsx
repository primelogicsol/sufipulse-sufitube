import { redirect } from 'next/navigation';

export default function LegacyContactMessagesRedirect() {
  redirect('/admin/inquiries');
}
