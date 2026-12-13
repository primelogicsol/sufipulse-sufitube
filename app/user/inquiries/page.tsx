"use client";

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Layout } from '@/app/components/layout/Layout';
import { PageContainer } from '@/app/components/layout/PageContainer';
import DashboardLayout from '@/app/components/layout/DashboardLayout';
import { useAuth } from '@/app/contexts/AuthContext';
import { canAccessAdmin, getAssignedRoles } from '@/app/lib/role-access';
import {
  Mail,
  MessageSquare,
  Send,
  Plus,
  Clock,
  RefreshCw,
  Inbox,
  ChevronLeft,
  CheckCircle2,
  X,
} from 'lucide-react';

type ThreadMessage = {
  id: string;
  senderRole: 'user' | 'admin';
  senderName: string;
  body: string;
  createdAt: string;
};

type UserInquiry = {
  id: string;
  inquiryId: string;
  subject: string;
  category: string;
  status: string;
  unreadByUser: boolean;
  submittedAt: string;
  lastMessageAt: string;
  messages: ThreadMessage[];
};

const CATEGORY_OPTIONS = [
  { value: 'general_inquiry', label: 'General Inquiry' },
  { value: 'contributor_inquiry', label: 'Contributor Inquiry' },
  { value: 'studio_coordination', label: 'Studio Coordination' },
  { value: 'partnership', label: 'Partnership Opportunity' },
  { value: 'technical_support', label: 'Technical Support' },
  { value: 'governance', label: 'Governance / Charter' },
  { value: 'media_press', label: 'Media / Press' },
  { value: 'institutional_collaboration', label: 'Institutional Collaboration' },
  { value: 'other', label: 'Other' },
];

const STATUS_BADGES: Record<string, string> = {
  submitted: 'bg-blue-500/10 text-blue-400 border-blue-500/25',
  under_review: 'bg-amber-500/10 text-amber-400 border-amber-500/25',
  assigned: 'bg-purple-500/10 text-purple-400 border-purple-500/25',
  awaiting_response: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
  resolved: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25',
  archived: 'bg-neutral-500/10 text-neutral-400 border-neutral-500/25',
};

function UserInquiriesInner() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialRef = searchParams?.get('ref') || '';

  const [inquiries, setInquiries] = useState<UserInquiry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showNewModal, setShowNewModal] = useState(false);
  const [newForm, setNewForm] = useState({
    category: 'general_inquiry',
    subject: '',
    message: '',
  });
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!authLoading && user === null) router.push('/login');
  }, [user, authLoading, router]);

  const loadInquiries = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/user/inquiries');
      if (!res.ok) throw new Error('Could not load your messages.');
      const data = await res.json();
      const list: UserInquiry[] = Array.isArray(data?.inquiries) ? data.inquiries : [];
      setInquiries(list);

      if (list.length > 0 && !selectedId) {
        const byRef = initialRef
          ? list.find((i) => i.inquiryId.toLowerCase() === initialRef.toLowerCase() || i.id === initialRef)
          : null;
        const first = byRef || list[0];
        setSelectedId(first.id);
        if (first.unreadByUser) {
          markThreadRead(first.id);
        }
      }
    } catch (e: any) {
      setError(e.message || 'Failed to load inquiries.');
    } finally {
      setLoading(false);
    }
  };

  const markThreadRead = async (id: string) => {
    setInquiries((prev) => prev.map((i) => (i.id === id ? { ...i, unreadByUser: false } : i)));
    await fetch('/api/user/inquiries', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    }).catch(() => {});
  };

  useEffect(() => {
    if (user) loadInquiries();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const selected = useMemo(
    () => inquiries.find((i) => i.id === selectedId) || null,
    [inquiries, selectedId]
  );

  const selectInquiry = (item: UserInquiry) => {
    setSelectedId(item.id);
    setError(null);
    if (item.unreadByUser) {
      markThreadRead(item.id);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || replyText.trim().length < 2) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch('/api/user/inquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: selected.id, message: replyText.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send reply.');
      setInquiries((prev) => prev.map((i) => (i.id === data.id ? data : i)));
      setReplyText('');
    } catch (e: any) {
      setError(e.message || 'Could not send reply.');
    } finally {
      setSending(false);
    }
  };

  const handleCreateInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const res = await fetch('/api/user/inquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          category: newForm.category,
          subject: newForm.subject,
          message: newForm.message,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to submit inquiry.');
      setInquiries((prev) => [data, ...prev]);
      setSelectedId(data.id);
      setNewForm({ category: 'general_inquiry', subject: '', message: '' });
      setShowNewModal(false);
    } catch (e: any) {
      setError(e.message || 'Could not create inquiry.');
    } finally {
      setCreating(false);
    }
  };

  if (authLoading || !user) {
    return (
      <Layout>
        <PageContainer>
          <div className="min-h-[60vh] flex items-center justify-center">
            <RefreshCw className="w-7 h-7 text-amber-400 animate-spin" />
          </div>
        </PageContainer>
      </Layout>
    );
  }

  const assignedRoles = getAssignedRoles(user);
  const usePortalShell =
    canAccessAdmin(user) ||
    assignedRoles.some((r) => ['writer', 'vocalist', 'producer', 'literary', 'studio'].includes(r));

  const body = (
    <div className={usePortalShell ? 'space-y-6' : 'min-h-[75vh] py-12 max-w-6xl mx-auto'}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-amber-400/10 border border-amber-400/20 text-amber-400">
            <Mail className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-white">Inquiries &amp; Messages</h1>
            <p className="text-xs sm:text-sm text-neutral-400">
              Direct correspondence with SufiPulse Institutional Coordination
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {!usePortalShell && (
            <Link
              href="/user/profile"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-white/10 text-xs text-neutral-300 hover:text-white transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Profile
            </Link>
          )}
          <button
            onClick={() => setShowNewModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black uppercase tracking-wider transition-all"
          >
            <Plus className="w-4 h-4" /> New Message
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/25 text-red-300 text-xs font-medium">
          {error}
        </div>
      )}

      {loading ? (
        <div className="py-20 text-center bg-white/[0.02] border border-white/5 rounded-2xl">
          <RefreshCw className="w-7 h-7 text-amber-400 animate-spin mx-auto mb-3" />
          <p className="text-neutral-400 text-sm">Loading your conversations...</p>
        </div>
      ) : inquiries.length === 0 ? (
        <div className="py-20 px-6 text-center bg-white/[0.02] border border-white/5 rounded-2xl">
          <Inbox className="w-12 h-12 text-neutral-700 mx-auto mb-4" />
          <h3 className="text-lg font-bold text-white mb-2">No Inquiries Yet</h3>
          <p className="text-neutral-400 text-sm max-w-md mx-auto mb-6">
            Any inquiry you submit through the Contact page or from here appears in this inbox so you can read official replies and respond directly.
          </p>
          <button
            onClick={() => setShowNewModal(true)}
            className="px-6 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black uppercase tracking-wider transition-all"
          >
            Send Your First Message
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Thread list */}
          <div className="lg:col-span-5 space-y-2.5">
            {inquiries.map((inq) => {
              const active = inq.id === selected?.id;
              return (
                <button
                  key={inq.id}
                  onClick={() => selectInquiry(inq)}
                  className={`w-full text-left p-4 rounded-2xl border transition-all ${
                    active
                      ? 'bg-amber-400/10 border-amber-400/40'
                      : 'bg-white/[0.02] border-white/10 hover:border-white/20'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="font-mono text-[11px] font-bold text-amber-400">{inq.inquiryId}</span>
                    <div className="flex items-center gap-1.5">
                      {inq.unreadByUser && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-emerald-400 text-black">
                          New Reply
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider border ${
                          STATUS_BADGES[inq.status] || STATUS_BADGES.submitted
                        }`}
                      >
                        {inq.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                  </div>
                  <p className="text-sm font-bold text-white truncate">{inq.subject}</p>
                  <div className="flex items-center justify-between text-[11px] text-neutral-500 mt-2">
                    <span>{inq.messages.length} message{inq.messages.length === 1 ? '' : 's'}</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(inq.lastMessageAt || inq.submittedAt).toLocaleDateString()}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Conversation Panel */}
          <div className="lg:col-span-7 bg-white/[0.02] border border-white/10 rounded-2xl overflow-hidden flex flex-col">
            {selected ? (
              <>
                <div className="p-5 sm:p-6 border-b border-white/10 bg-black/20">
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    <span className="font-mono text-xs font-bold text-amber-400">{selected.inquiryId}</span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                        STATUS_BADGES[selected.status] || STATUS_BADGES.submitted
                      }`}
                    >
                      {selected.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <h2 className="text-lg sm:text-xl font-bold text-white break-words">{selected.subject}</h2>
                </div>

                <div className="p-5 sm:p-6 space-y-4 max-h-[420px] overflow-y-auto">
                  {selected.messages.map((msg) => {
                    const isAdmin = msg.senderRole === 'admin';
                    return (
                      <div
                        key={msg.id}
                        className={`rounded-2xl p-4 border ${
                          isAdmin
                            ? 'bg-amber-400/[0.07] border-amber-400/30 mr-0 sm:mr-6'
                            : 'bg-white/[0.03] border-white/10 ml-0 sm:ml-6'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded ${
                                isAdmin ? 'bg-amber-400 text-black' : 'bg-white/10 text-neutral-300'
                              }`}
                            >
                              {isAdmin ? 'SufiPulse Team' : 'You'}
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

                {selected.status === 'archived' ? (
                  <div className="p-5 border-t border-white/10 text-center text-xs text-neutral-400">
                    This inquiry thread is archived. Click <strong>New Message</strong> above to start a new conversation.
                  </div>
                ) : (
                  <form onSubmit={handleSendReply} className="p-5 sm:p-6 border-t border-white/10 bg-black/20 space-y-3">
                    <textarea
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      rows={3}
                      placeholder="Write a follow-up message to SufiPulse..."
                      className="w-full bg-black/60 border border-white/15 rounded-xl px-4 py-3 text-sm text-white focus:border-amber-400 outline-none resize-none"
                    />
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[11px] text-neutral-500 inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        Delivered directly to SufiPulse Admin Desk
                      </span>
                      <button
                        type="submit"
                        disabled={sending || replyText.trim().length < 2}
                        className="px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-black text-xs font-black uppercase tracking-wider transition-all inline-flex items-center gap-2"
                      >
                        {sending ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                        Send Reply
                      </button>
                    </div>
                  </form>
                )}
              </>
            ) : (
              <div className="p-12 text-center text-neutral-500 text-sm">
                <MessageSquare className="w-8 h-8 mx-auto mb-2 opacity-40" />
                Select an inquiry to view the conversation.
              </div>
            )}
          </div>
        </div>
      )}

      {/* New Message Modal */}
      {showNewModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          onClick={() => setShowNewModal(false)}
        >
          <div
            className="w-full max-w-lg bg-[#0d1322] border border-white/15 rounded-2xl p-6 space-y-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">New Institutional Message</h2>
              <button onClick={() => setShowNewModal(false)} className="p-1.5 text-neutral-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateInquiry} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-neutral-400 uppercase tracking-wider mb-1.5">
                  Category
                </label>
                <select
                  value={newForm.category}
                  onChange={(e) => {
                    const v = e.target.value;
                    setNewForm((prev) => ({ ...prev, category: v }));
                  }}
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-4 py-2.5 text-sm text-white focus:border-amber-400 outline-none"
                >
                  {CATEGORY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value} className="bg-neutral-900">
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-400 uppercase tracking-wider mb-1.5">
                  Subject
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={newForm.subject}
                  onChange={(e) => {
                    const v = e.target.value;
                    setNewForm((prev) => ({ ...prev, subject: v }));
                  }}
                  placeholder="Brief summary of your question or request"
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-4 py-2.5 text-sm text-white focus:border-amber-400 outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-400 uppercase tracking-wider mb-1.5">
                  Message
                </label>
                <textarea
                  required
                  minLength={10}
                  rows={4}
                  value={newForm.message}
                  onChange={(e) => {
                    const v = e.target.value;
                    setNewForm((prev) => ({ ...prev, message: v }));
                  }}
                  placeholder="Share details so our team can assist you..."
                  className="w-full bg-black/50 border border-white/15 rounded-xl px-4 py-3 text-sm text-white focus:border-amber-400 outline-none resize-none"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="px-4 py-2 rounded-xl border border-white/10 text-xs text-neutral-300 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-black text-xs font-black uppercase tracking-wider inline-flex items-center gap-2"
                >
                  {creating ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  Submit Message
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );

  if (usePortalShell) {
    return <DashboardLayout>{body}</DashboardLayout>;
  }

  return (
    <Layout>
      <PageContainer>{body}</PageContainer>
    </Layout>
  );
}

export default function UserInquiriesPage() {
  return (
    <Suspense
      fallback={
        <Layout>
          <PageContainer>
            <div className="min-h-[60vh] flex items-center justify-center">
              <RefreshCw className="w-7 h-7 text-amber-400 animate-spin" />
            </div>
          </PageContainer>
        </Layout>
      }
    >
      <UserInquiriesInner />
    </Suspense>
  );
}
