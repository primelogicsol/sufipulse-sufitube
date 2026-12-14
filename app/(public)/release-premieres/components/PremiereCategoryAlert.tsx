'use client';

import { useState, type FormEvent } from 'react';
import { Bell } from 'lucide-react';
import Link from 'next/link';

export function PremiereCategoryAlert() {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const category = 'all' as const;
  const accent = '#E8C77D';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state === 'loading') return;
    setState('loading');
    try {
      const res = await fetch('/api/release-premieres/notify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, category }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : data.error?.message || 'Unable to save your request.');
      setState('success');
      setMessage(data.message || 'Your premiere alert request has been saved.');
    } catch (error) {
      setState('error');
      setMessage(error instanceof Error ? error.message : 'Please try again.');
    }
  }
  return (
    <section id="premiere-alerts" aria-labelledby="premiere-alerts-title" className="mb-10 scroll-mt-28 rounded-2xl border border-white/10 bg-[#111927] p-5 sm:p-6 text-left">
      <h2 id="premiere-alerts-title" className="mb-2 flex items-center gap-2 font-serif text-2xl font-bold text-white"><Bell size={20} aria-hidden="true" className="text-[#E8C77D]" />Premiere Alerts</h2>
      <p className="mb-4 text-sm text-slate-300">One subscription for SufiTube video premieres, SufiWave audio first listens and Sufi FM broadcast premieres.</p>
      <form onSubmit={submit} className="flex max-w-xl flex-col gap-3 sm:flex-row">
        <label htmlFor={category + '-alert-email'} className="sr-only">Email address for all SufiPulse premiere alerts</label>
        <input id={category + '-alert-email'} type="email" autoComplete="email" required maxLength={254}
          value={email} onChange={e => { setEmail(e.target.value); if (state !== 'idle') setState('idle'); }}
          disabled={state === 'loading'} placeholder="Enter your email address"
          className="min-w-0 flex-1 rounded-lg border border-white/20 bg-[#0B111E] px-4 py-3 text-white placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white" />
        <button type="submit" disabled={state === 'loading' || state === 'success'} style={{ backgroundColor: accent, color: '#0B111E' }}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg px-5 py-3 text-sm font-bold disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
          <Bell size={16} aria-hidden="true" />{state === 'loading' ? 'Saving...' : state === 'success' ? 'Subscribed' : 'Notify Me'}
        </button>
      </form>
      <p className="mt-3 text-xs text-slate-400">Email alerts across all three SufiPulse platforms. Unsubscribe at any time. <Link href="/user/premiere-alerts" className="!text-[#E8C77D] underline">Manage my alerts</Link>.</p>
      {message && state !== 'idle' && <p role="status" className={state === 'error' ? 'mt-3 text-sm text-red-300' : 'mt-3 text-sm text-emerald-300'}>{message}</p>}
    </section>
  );
}
