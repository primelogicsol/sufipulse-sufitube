"use client";

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { PageContainer } from '@/app/components/layout/PageContainer';
import { Section } from '@/app/components/layout/Section';
import { Mail, Send, RefreshCw, ShieldCheck, Lock, ArrowLeft } from 'lucide-react';

type ThreadMessage = {
  id: string;
  senderRole: 'user' | 'admin';
  senderName: string;
  body: string;
  createdAt: string;
};

type PublicInquiryView = {
  id: string;
  inquiryId: string;
  name: string;
  subject: string;
  category: string;
  status: string;
  submittedAt: string;
  lastMessageAt: string;
  messages: ThreadMessage[];
};

const STATUS_BADGES: Record<string, string> = {
  submitted: 'bg-blue-500/10 text-blue-400 border-blue-500/25',
  under_review: 'bg-amber-500/10 text-amber-400 border-amber-500/25',
  assigned: 'bg-purple-500/10 text-purple-400 border-purple-500/25',
  awaiting_response: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
  resolved: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25',
  archived: 'bg-neutral-500/10 text-neutral-400 border-neutral-500/25',
};

function GuestInquiryThreadInner() {
  const params = useParams();
  const searchParams = useSearchParams();
  const inquiryId = String(params?.inquiryId || '');
  const token = searchParams?.get('token') || '';

  const [inquiry, setInquiry] = useState<PublicInquiryView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);

  const loadThread = async () => {
    if (!inquiryId || !token) {
      setError('A valid tracking token is required to view this inquiry conversation.');
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(
        `/api/public/inquiries/${encodeURIComponent(inquiryId)}?token=${encodeURIComponent(token)}`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load inquiry thread.');
      setInquiry(data);
    } catch (e: any) {
      setError(e.message || 'Unable to verify tracking token.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadThread();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inquiryId, token]);

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inquiry || replyText.trim().length < 2) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/inquiries/${encodeURIComponent(inquiryId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, message: replyText.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send message.');
      setInquiry(data);
      setReplyText('');
    } catch (e: any) {
      setError(e.message || 'Failed to send reply.');
    } finally {
      setSending(false);
    }
  };

  return (
    <Section background="midnight" spacing="spacious" className="min-h-[80vh]">
      <PageContainer>
        <div className="max-w-3xl mx-auto">
          <div className="mb-6 flex items-center justify-between gap-4">
            <Link
              href="/contact"
              className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-400 hover:text-amber-400 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" /> Back to Contact
            </Link>
            <Link
              href="/user/inquiries"
              className="text-xs font-semibold text-amber-400 hover:underline"
            >
              Have an account? Open Dashboard Inbox →
            </Link>
          </div>

          {loading ? (
            <div className="py-20 text-center bg-white/[0.02] border border-white/10 rounded-2xl">
              <RefreshCw className="w-8 h-8 text-amber-400 animate-spin mx-auto mb-3" />
              <p className="text-sm text-neutral-400">Loading encrypted inquiry thread...</p>
            </div>
          ) : !inquiry ? (
            <div className="p-10 text-center bg-white/[0.02] border border-white/10 rounded-2xl space-y-4">
              <Lock className="w-10 h-10 text-amber-400 mx-auto" />
              <h1 className="text-xl font-bold text-white">Protected Inquiry Thread</h1>
              <p className="text-sm text-neutral-400 max-w-md mx-auto">
                {error || 'Please use the full tracking link from your confirmation email, or sign in to view your account inquiries.'}
              </p>
              <div className="flex flex-wrap justify-center gap-3 pt-2">
                <Link
                  href="/login"
                  className="px-5 py-2.5 rounded-xl bg-amber-400 text-black text-xs font-black uppercase tracking-wider"
                >
                  Sign In to Dashboard
                </Link>
                <Link
                  href="/contact"
                  className="px-5 py-2.5 rounded-xl border border-white/15 text-white text-xs font-bold uppercase tracking-wider"
                >
                  Submit New Inquiry
                </Link>
              </div>
            </div>
          ) : (
            <div className="bg-neutral-950/70 border border-white/10 rounded-3xl overflow-hidden shadow-2xl">
              {/* Header */}
              <div className="p-6 sm:p-8 border-b border-white/10 bg-white/[0.02]">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/10 border border-amber-400/30 font-mono text-xs font-bold text-amber-400">
                      <Mail className="w-3.5 h-3.5" />
                      {inquiry.inquiryId}
                    </span>
                    <span
                      className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border ${
                        STATUS_BADGES[inquiry.status] || STATUS_BADGES.submitted
                      }`}
                    >
                      {inquiry.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <button
                    onClick={loadThread}
                    className="inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-white"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Refresh
                  </button>
                </div>
                <h1 className="text-xl sm:text-2xl font-bold text-white break-words">{inquiry.subject}</h1>
                <p className="text-xs text-neutral-500 uppercase tracking-widest mt-1">
                  {inquiry.category.replace(/_/g, ' ')} &middot; Submitted{' '}
                  {new Date(inquiry.submittedAt).toLocaleDateString()}
                </p>
              </div>

              {error && (
                <div className="mx-6 mt-4 p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-red-300 text-xs">
                  {error}
                </div>
              )}

              {/* Messages */}
              <div className="p-6 sm:p-8 space-y-4 max-h-[460px] overflow-y-auto">
                {inquiry.messages.map((msg) => {
                  const isAdmin = msg.senderRole === 'admin';
                  return (
                    <div
                      key={msg.id}
                      className={`rounded-2xl p-4 sm:p-5 border ${
                        isAdmin
                          ? 'bg-amber-400/[0.07] border-amber-400/30 mr-0 sm:mr-8'
                          : 'bg-white/[0.03] border-white/10 ml-0 sm:ml-8'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded ${
                              isAdmin ? 'bg-amber-400 text-black' : 'bg-white/10 text-neutral-300'
                            }`}
                          >
                            {isAdmin ? 'SufiPulse Institutional Desk' : 'You'}
                          </span>
                          <span className="text-xs font-semibold text-white">{msg.senderName}</span>
                        </div>
                        <span className="text-[11px] text-neutral-500">
                          {new Date(msg.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-sm text-neutral-200 leading-relaxed whitespace-pre-wrap break-words">
                        {msg.body}
                      </p>
                    </div>
                  );
                })}
              </div>

              {/* Reply composer */}
              {inquiry.status === 'archived' ? (
                <div className="p-6 border-t border-white/10 text-center text-xs text-neutral-400">
                  This inquiry thread has been archived. You may submit a new inquiry at any time from the Contact page.
                </div>
              ) : (
                <form onSubmit={handleSendReply} className="p-6 sm:p-8 border-t border-white/10 bg-black/30 space-y-3">
                  <label className="block text-[10px] font-black uppercase tracking-widest text-neutral-400">
                    Send Follow-Up Reply
                  </label>
                  <textarea
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    rows={3}
                    placeholder="Write a reply to SufiPulse Institutional Coordination..."
                    className="w-full bg-black/60 border border-white/15 rounded-xl px-4 py-3 text-sm text-white focus:border-amber-400 outline-none resize-none"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-neutral-500">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                      Secure token-authenticated correspondence
                    </span>
                    <button
                      type="submit"
                      disabled={sending || replyText.trim().length < 2}
                      className="px-6 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-black text-xs font-black uppercase tracking-wider transition-all inline-flex items-center gap-2"
                    >
                      {sending ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      Send Reply
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </PageContainer>
    </Section>
  );
}

export default function GuestInquiryThreadPage() {
  return (
    <Suspense
      fallback={
        <Section background="midnight" spacing="spacious">
          <PageContainer>
            <div className="py-20 text-center">
              <RefreshCw className="w-8 h-8 text-amber-400 animate-spin mx-auto" />
            </div>
          </PageContainer>
        </Section>
      }
    >
      <GuestInquiryThreadInner />
    </Suspense>
  );
}
