"use client";

import { useEffect, useMemo, useState } from 'react';
import DashboardLayout from '@/app/components/layout/DashboardLayout';
import { createNotification } from '@/app/lib/notifications';
import {
  Mail,
  RefreshCw,
  X,
  Reply,
  Search,
  Filter,
  Shield,
  Tag,
  User,
  MessageSquare,
  ArrowRight,
  Send,
  Lock,
} from 'lucide-react';

type ThreadMessage = {
  id: string;
  senderRole: 'user' | 'admin';
  senderName: string;
  body: string;
  createdAt: string;
};

type InstitutionalInquiry = {
  id: string;
  inquiryId: string;
  userId?: string;
  trackingToken?: string;
  name: string;
  email: string;
  subject: string;
  message: string;
  messages?: ThreadMessage[];
  category: string;
  status: string;
  assignedTo?: string;
  priority: string;
  admin_notes?: string;
  unreadByAdmin?: boolean;
  unreadByUser?: boolean;
  submittedAt: string;
  lastMessageAt?: string;
  updated_at?: string;
};

const STATUSES = ['submitted', 'under_review', 'assigned', 'awaiting_response', 'resolved', 'archived'] as const;

const STATUS_STYLES: Record<string, string> = {
  submitted: 'bg-blue-500/10 text-blue-400 border-blue-500/30',
  under_review: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
  assigned: 'bg-purple-500/10 text-purple-400 border-purple-500/30',
  awaiting_response: 'bg-orange-500/10 text-orange-400 border-orange-500/30',
  resolved: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
  archived: 'bg-neutral-500/10 text-neutral-400 border-neutral-500/30',
};

const PRIORITY_STYLES: Record<string, string> = {
  low: 'text-neutral-500',
  medium: 'text-blue-400',
  high: 'text-orange-400',
  urgent: 'text-red-400 font-bold',
};

const CATEGORY_LABELS: Record<string, string> = {
  general_inquiry: 'General Inquiry',
  contributor_inquiry: 'Contributor Inquiry',
  studio_coordination: 'Studio Coordination',
  partnership: 'Partnership',
  technical_support: 'Technical Support',
  governance: 'Governance',
  media_press: 'Media / Press',
  institutional_collaboration: 'Institutional Collaboration',
  other: 'Other',
};

function InquiryModal({
  item,
  onClose,
  onUpdate,
  onSendReply,
}: {
  item: InstitutionalInquiry;
  onClose: () => void;
  onUpdate: (id: string, patch: any) => Promise<void>;
  onSendReply: (id: string, replyMessage: string, status: string) => Promise<InstitutionalInquiry | null>;
}) {
  const [updating, setUpdating] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replyFeedback, setReplyFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [notes, setNotes] = useState(item.admin_notes || '');
  const [status, setStatus] = useState(item.status || 'submitted');
  const [priority, setPriority] = useState(item.priority || 'medium');
  const [assignedTo, setAssignedTo] = useState(item.assignedTo || '');
  const [thread, setThread] = useState<ThreadMessage[]>(() =>
    Array.isArray(item.messages) && item.messages.length > 0
      ? item.messages
      : [
          {
            id: `init_${item.id}`,
            senderRole: 'user',
            senderName: item.name || 'Sender',
            body: item.message || '',
            createdAt: item.submittedAt,
          },
        ]
  );

  const handleSave = async () => {
    setUpdating(true);
    await onUpdate(item.id, {
      status,
      priority,
      assignedTo: assignedTo || null,
      admin_notes: notes,
      unreadByAdmin: false,
    });
    setUpdating(false);
    onClose();
  };

  const handleReplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = replyText.trim();
    if (trimmed.length < 2) {
      setReplyFeedback({ type: 'err', text: 'Please enter a reply message.' });
      return;
    }
    setSendingReply(true);
    setReplyFeedback(null);
    const nextStatus = status === 'resolved' ? 'resolved' : 'awaiting_response';
    const updated = await onSendReply(item.id, trimmed, nextStatus);
    if (updated) {
      setThread(updated.messages || []);
      setStatus(updated.status || nextStatus);
      setReplyText('');
      setReplyFeedback({
        type: 'ok',
        text: item.userId
          ? 'Reply delivered to the user dashboard inbox and sent via email.'
          : 'Reply posted to the secure inquiry thread and emailed to the sender.',
      });
      if (item.userId) {
        try {
          createNotification({
            user_id: item.userId,
            title: `New Reply on ${item.inquiryId}`,
            message: `SufiPulse replied to "${item.subject}". Open Inquiries & Messages to view and respond.`,
            event: 'under_review',
            action_url: `/user/inquiries?ref=${encodeURIComponent(item.inquiryId)}`,
          });
        } catch {}
      }
    } else {
      setReplyFeedback({ type: 'err', text: 'Could not send reply. Please try again.' });
    }
    setSendingReply(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="relative bg-[#0a0a0a] border border-white/10 rounded-[28px] w-full max-w-4xl max-h-[92vh] overflow-hidden shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between p-6 sm:p-8 border-b border-white/5">
          <div className="space-y-1 min-w-0 pr-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-black text-amber-400 bg-amber-400/5 border border-amber-400/10 px-3 py-1 rounded-full uppercase tracking-widest">
                {item.inquiryId}
              </span>
              <span
                className={`text-[10px] font-black uppercase tracking-widest px-3 py-1 rounded-full border ${
                  STATUS_STYLES[status] || STATUS_STYLES.submitted
                }`}
              >
                {status.replace(/_/g, ' ')}
              </span>
              {item.userId ? (
                <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-full">
                  Linked User Account
                </span>
              ) : (
                <span className="text-[10px] font-bold text-neutral-400 bg-white/5 border border-white/10 px-2.5 py-1 rounded-full">
                  Guest Tracking Thread
                </span>
              )}
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight pt-2 break-words">
              {item.subject}
            </h2>
            <p className="text-neutral-500 text-xs font-bold uppercase tracking-widest">
              {CATEGORY_LABELS[item.category] || item.category}
            </p>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-white/5 rounded-full transition-colors shrink-0">
            <X className="w-6 h-6 text-neutral-500" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 sm:p-8 space-y-8">
          {/* Sender + Lifecycle summary */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="elite-card p-5 bg-white/[0.02] border-white/5 space-y-2.5">
              <p className="text-[10px] font-black text-neutral-500 uppercase tracking-[0.2em]">Sender Identity</p>
              <div className="flex items-center gap-3">
                <User size={15} className="text-neutral-500 shrink-0" />
                <span className="text-white font-medium text-sm">{item.name}</span>
              </div>
              <div className="flex items-center gap-3">
                <Mail size={15} className="text-neutral-500 shrink-0" />
                <a href={`mailto:${item.email}`} className="text-amber-400 hover:underline text-sm break-all">
                  {item.email}
                </a>
              </div>
            </div>

            <div className="elite-card p-5 bg-white/[0.02] border-white/5 space-y-2.5 text-xs">
              <p className="text-[10px] font-black text-neutral-500 uppercase tracking-[0.2em]">Workflow Lifecycle</p>
              <div className="flex justify-between border-b border-white/5 pb-2">
                <span className="text-neutral-500 uppercase tracking-widest">Submitted</span>
                <span className="text-neutral-300">
                  {item.submittedAt ? new Date(item.submittedAt).toLocaleString() : '—'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500 uppercase tracking-widest">Messages</span>
                <span className="text-neutral-300">{thread.length} in conversation</span>
              </div>
            </div>
          </div>

          {/* Two-Way Conversation Thread */}
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-white/5 pb-3">
              <p className="text-[10px] font-black text-amber-400 uppercase tracking-[0.2em]">
                Two-Way Conversation Thread ({thread.length})
              </p>
              <span className="text-[11px] text-neutral-500">
                Visible to user in Dashboard &amp; secure thread link
              </span>
            </div>

            <div className="space-y-3 max-h-[300px] overflow-y-auto pr-1">
              {thread.map((msg) => {
                const isAdmin = msg.senderRole === 'admin';
                return (
                  <div
                    key={msg.id}
                    className={`rounded-2xl p-4 border ${
                      isAdmin
                        ? 'bg-amber-400/[0.06] border-amber-400/25 ml-0 sm:ml-8'
                        : 'bg-white/[0.03] border-white/10 mr-0 sm:mr-8'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded ${
                            isAdmin ? 'bg-amber-400 text-black' : 'bg-white/10 text-neutral-300'
                          }`}
                        >
                          {isAdmin ? 'SufiPulse Admin' : 'User'}
                        </span>
                        <span className="text-xs font-semibold text-white">{msg.senderName}</span>
                      </div>
                      <span className="text-[11px] text-neutral-500">
                        {msg.createdAt ? new Date(msg.createdAt).toLocaleString() : ''}
                      </span>
                    </div>
                    <p className="text-sm text-neutral-200 leading-relaxed whitespace-pre-wrap break-words">
                      {msg.body}
                    </p>
                  </div>
                );
              })}
            </div>

            {/* In-Dashboard Reply Composer */}
            <form onSubmit={handleReplySubmit} className="space-y-3 pt-2">
              <label className="block text-[10px] font-black text-neutral-400 uppercase tracking-widest ml-1">
                Send Official Reply (Delivered to User Dashboard &amp; Email)
              </label>
              <textarea
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                rows={3}
                placeholder="Write your reply to the user..."
                className="w-full bg-black border border-white/15 rounded-2xl px-5 py-4 text-sm text-white focus:border-amber-400 outline-none resize-none"
              />
              {replyFeedback && (
                <p
                  className={`text-xs font-medium ${
                    replyFeedback.type === 'ok' ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {replyFeedback.text}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                {item.email ? (
                  <a
                    href={`mailto:${item.email}?subject=${encodeURIComponent(`Re: ${item.subject} [${item.inquiryId}]`)}`}
                    className="inline-flex items-center gap-1.5 text-neutral-400 hover:text-amber-400 transition-colors text-xs"
                  >
                    <Reply size={14} /> Open external email client instead
                  </a>
                ) : (
                  <span />
                )}
                <button
                  type="submit"
                  disabled={sendingReply || replyText.trim().length < 2}
                  className="px-6 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-black text-xs font-black uppercase tracking-widest transition-all inline-flex items-center gap-2"
                >
                  {sendingReply ? <RefreshCw size={14} className="animate-spin" /> : <Send size={14} />}
                  Send Reply to User
                </button>
              </div>
            </form>
          </div>

          {/* Internal Governance Controls */}
          <div className="space-y-6 pt-4 border-t border-white/5">
            <p className="text-[10px] font-black text-neutral-500 uppercase tracking-[0.2em]">
              Internal Governance &amp; Routing
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-2">
                <label className="text-[10px] font-black text-neutral-500 uppercase tracking-widest ml-1">Status</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className="w-full bg-black border border-white/10 rounded-xl px-4 py-3 text-sm text-white focus:border-amber-400 outline-none"
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="text-[10px] font-black text-neutral-500 uppercase tracking-widest ml-1">Priority</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  className="w-full bg-black border border-white/10 rounded-xl px-4 py-3 text-sm text-white focus:border-amber-400 outline-none"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>

              <div className="space-y-2">
                <label className="text-[10px] font-black text-neutral-500 uppercase tracking-widest ml-1">Assign To</label>
                <input
                  type="text"
                  value={assignedTo}
                  onChange={(e) => setAssignedTo(e.target.value)}
                  placeholder="Admin Name/ID"
                  className="w-full bg-black border border-white/10 rounded-xl px-4 py-3 text-sm text-white focus:border-amber-400 outline-none"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="inline-flex items-center gap-1.5 text-[10px] font-black text-neutral-500 uppercase tracking-widest ml-1">
                <Lock size={11} /> Private Operational Notes (Admin-Only — Never Visible to User)
              </label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
                placeholder="Internal coordination notes..."
                className="w-full bg-black border border-white/10 rounded-xl px-5 py-3.5 text-sm text-white focus:border-amber-400 outline-none resize-none"
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-6 border-t border-white/5 bg-black/40 flex flex-wrap items-center justify-end gap-3">
          <button
            onClick={onClose}
            className="px-6 py-2.5 rounded-xl border border-white/10 text-neutral-400 text-xs font-black uppercase tracking-widest hover:text-white transition-all"
          >
            Close
          </button>
          <button
            disabled={updating}
            onClick={handleSave}
            className="px-7 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-black uppercase tracking-widest transition-all flex items-center gap-2"
          >
            {updating ? <RefreshCw size={14} className="animate-spin" /> : <Shield size={14} />}
            Save Status &amp; Notes
          </button>
        </div>
      </div>

      <style jsx global>{`
        .elite-card {
          background: rgba(18, 18, 18, 0.4);
          backdrop-filter: blur(12px);
          border: 1px solid rgba(255, 255, 255, 0.04);
          border-radius: 20px;
        }
      `}</style>
    </div>
  );
}

export default function InstitutionalInquiriesPage() {
  const [items, setItems] = useState<InstitutionalInquiry[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [selected, setSelected] = useState<InstitutionalInquiry | null>(null);

  const loadItems = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/contacts');
      const data = await res.json();
      setItems(Array.isArray(data) ? data : []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadItems();
  }, []);

  const updateInquiry = async (id: string, patch: any) => {
    await fetch(`/api/contacts/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    await loadItems();
  };

  const sendAdminReply = async (
    id: string,
    replyMessage: string,
    status: string
  ): Promise<InstitutionalInquiry | null> => {
    const res = await fetch(`/api/contacts/${id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ replyMessage, status }),
    });
    if (!res.ok) return null;
    const updated = await res.json();
    await loadItems();
    return updated;
  };

  const openItem = async (item: InstitutionalInquiry) => {
    setSelected(item);
    if (item.unreadByAdmin) {
      await fetch(`/api/contacts/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unreadByAdmin: false }),
      }).catch(() => {});
      await loadItems();
    }
  };

  const filtered = useMemo(() => {
    return items.filter((item) => {
      const matchesStatus = statusFilter === 'all' || item.status === statusFilter;
      const matchesCategory = categoryFilter === 'all' || item.category === categoryFilter;
      const matchesQuery =
        !query ||
        `${item.name} ${item.email} ${item.subject} ${item.inquiryId}`
          .toLowerCase()
          .includes(query.toLowerCase());
      return matchesStatus && matchesCategory && matchesQuery;
    });
  }, [items, query, statusFilter, categoryFilter]);

  const stats = useMemo(() => {
    return {
      total: items.length,
      unread: items.filter((i) => i.unreadByAdmin).length,
      pending: items.filter((i) => i.status === 'submitted' || i.status === 'under_review').length,
      urgent: items.filter((i) => i.priority === 'urgent' && i.status !== 'resolved').length,
    };
  }, [items]);

  return (
    <DashboardLayout>
      <div className="space-y-8">
        {/* Header Section */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight flex items-center gap-3">
              Inquiries &amp; Messages
              <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            </h1>
            <p className="text-neutral-500 text-xs sm:text-sm mt-1 uppercase tracking-[0.1em]">
              Two-Way Institutional Messaging &amp; Lifecycle Tracking
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="px-6 py-3 bg-white/[0.02] border border-white/5 rounded-2xl flex items-center gap-6 sm:gap-8">
              <div className="text-center">
                <p className="text-[10px] text-neutral-600 font-black uppercase tracking-widest mb-1">Total</p>
                <p className="text-white font-bold">{stats.total}</p>
              </div>
              <div className="text-center">
                <p className="text-[10px] font-black uppercase tracking-widest mb-1 text-emerald-400/80">Unread</p>
                <p className="text-white font-bold">{stats.unread}</p>
              </div>
              <div className="text-center">
                <p className="text-[10px] font-black uppercase tracking-widest mb-1 text-amber-500/80">Pending</p>
                <p className="text-white font-bold">{stats.pending}</p>
              </div>
              <div className="text-center">
                <p className="text-[10px] font-black uppercase tracking-widest mb-1 text-red-500/80">Urgent</p>
                <p className="text-white font-bold">{stats.urgent}</p>
              </div>
            </div>
            <button
              onClick={loadItems}
              className="p-4 bg-white/[0.02] border border-white/10 rounded-2xl hover:bg-white/5 transition-all"
              aria-label="Refresh inquiries"
            >
              <RefreshCw size={20} className={loading ? 'animate-spin text-amber-400' : 'text-neutral-400'} />
            </button>
          </div>
        </div>

        {/* Filters & Search */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-6 relative group">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-neutral-500 group-focus-within:text-amber-400 transition-colors" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name, email, subject or Reference ID..."
              className="w-full bg-[#0a0a0a] border border-white/10 rounded-2xl pl-12 pr-6 py-4 text-white focus:border-amber-400/50 outline-none transition-all placeholder:text-neutral-600"
            />
          </div>

          <div className="md:col-span-3">
            <div className="relative">
              <Filter className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-500" />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full appearance-none bg-[#0a0a0a] border border-white/10 rounded-2xl pl-10 pr-6 py-4 text-sm text-neutral-300 focus:border-amber-400/50 outline-none cursor-pointer"
              >
                <option value="all">All Statuses</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.replace(/_/g, ' ').toUpperCase()}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="md:col-span-3">
            <div className="relative">
              <Tag className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-500" />
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="w-full appearance-none bg-[#0a0a0a] border border-white/10 rounded-2xl pl-10 pr-6 py-4 text-sm text-neutral-300 focus:border-amber-400/50 outline-none cursor-pointer"
              >
                <option value="all">All Categories</option>
                {Object.entries(CATEGORY_LABELS).map(([val, label]) => (
                  <option key={val} value={val}>
                    {label.toUpperCase()}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Results Table */}
        <div className="bg-[#0a0a0a] border border-white/5 rounded-[32px] overflow-hidden shadow-2xl">
          {loading && items.length === 0 ? (
            <div className="p-20 text-center space-y-4">
              <RefreshCw className="w-10 h-10 text-amber-400 animate-spin mx-auto opacity-20" />
              <p className="text-neutral-600 text-xs font-black uppercase tracking-[0.3em]">Synchronizing Registry...</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-20 text-center space-y-4">
              <MessageSquare className="w-10 h-10 text-neutral-800 mx-auto" />
              <p className="text-neutral-600 text-xs font-black uppercase tracking-[0.3em]">No matching inquiries found</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-white/[0.01] border-b border-white/5">
                    <th className="px-6 py-5 text-[10px] font-black text-neutral-500 uppercase tracking-widest">Inquiry ID</th>
                    <th className="px-6 py-5 text-[10px] font-black text-neutral-500 uppercase tracking-widest">Subject &amp; Thread</th>
                    <th className="px-6 py-5 text-[10px] font-black text-neutral-500 uppercase tracking-widest">Sender</th>
                    <th className="px-6 py-5 text-[10px] font-black text-neutral-500 uppercase tracking-widest text-center">Priority</th>
                    <th className="px-6 py-5 text-[10px] font-black text-neutral-500 uppercase tracking-widest text-center">Status</th>
                    <th className="px-6 py-5 text-[10px] font-black text-neutral-500 uppercase tracking-widest text-right">Last Activity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {filtered.map((item) => {
                    const msgCount = Array.isArray(item.messages) ? item.messages.length : 1;
                    return (
                      <tr
                        key={item.id}
                        className={`group hover:bg-white/[0.02] cursor-pointer transition-colors ${
                          item.unreadByAdmin ? 'bg-amber-400/[0.03]' : ''
                        }`}
                        onClick={() => openItem(item)}
                      >
                        <td className="px-6 py-5">
                          <div className="flex items-center gap-2">
                            {item.unreadByAdmin && (
                              <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" title="Unread message" />
                            )}
                            <span className="text-xs font-black text-neutral-300 group-hover:text-amber-400 transition-colors font-mono">
                              {item.inquiryId}
                            </span>
                          </div>
                        </td>
                        <td className="px-6 py-5">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-white font-bold text-sm tracking-tight">{item.subject}</p>
                              {msgCount > 1 && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/10 text-neutral-300">
                                  {msgCount} msgs
                                </span>
                              )}
                              {item.unreadByAdmin && (
                                <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/30">
                                  New
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] text-neutral-500 font-black uppercase tracking-widest">
                              {CATEGORY_LABELS[item.category] || item.category}
                            </p>
                          </div>
                        </td>
                        <td className="px-6 py-5">
                          <div className="space-y-0.5">
                            <p className="text-neutral-300 font-medium text-sm">{item.name}</p>
                            <p className="text-neutral-500 text-xs">{item.email}</p>
                          </div>
                        </td>
                        <td className="px-6 py-5 text-center">
                          <span
                            className={`text-[10px] font-black uppercase tracking-widest ${
                              PRIORITY_STYLES[item.priority] || 'text-neutral-500'
                            }`}
                          >
                            {item.priority}
                          </span>
                        </td>
                        <td className="px-6 py-5 text-center">
                          <span
                            className={`inline-flex px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border ${
                              STATUS_STYLES[item.status] || STATUS_STYLES.submitted
                            }`}
                          >
                            {(item.status || 'submitted').replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="px-6 py-5 text-right">
                          <div className="flex flex-col items-end gap-1">
                            <span className="text-neutral-400 text-xs">
                              {new Date(item.lastMessageAt || item.submittedAt).toLocaleDateString()}
                            </span>
                            <div className="p-1 bg-white/5 rounded-md opacity-0 group-hover:opacity-100 transition-opacity">
                              <ArrowRight size={12} className="text-amber-400" />
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {selected && (
        <InquiryModal
          item={selected}
          onClose={() => setSelected(null)}
          onUpdate={updateInquiry}
          onSendReply={sendAdminReply}
        />
      )}
    </DashboardLayout>
  );
}
