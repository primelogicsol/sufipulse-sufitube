'use client';
import { useState, type FormEvent } from 'react';

export default function DiwanActivationAlert() {
  const [email,setEmail]=useState('');
  const [status,setStatus]=useState<'idle'|'loading'|'done'|'error'>('idle');
  const [message,setMessage]=useState('');
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(status==='loading'||!email.trim())return;
    setStatus('loading'); setMessage('');
    try {
      const response=await fetch('/api/subscribe',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:email.trim(),source:'diwan-e-sama-activation'})});
      const data=await response.json();
      if(!response.ok||!data.ok)throw Error('Unable to save your request. Please try again.');
      setStatus('done');
      setMessage(data.alreadySubscribed?'You are already registered for this alert.':'Your Diwan-e-Sama activation alert request has been saved.');
    } catch {setStatus('error');setMessage('Unable to save your request. Please try again.');}
  }
  return <div className="max-w-3xl mx-auto mt-5 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
    <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <label htmlFor="diwan-activation-email" className="text-xs uppercase tracking-[0.12em] text-neutral-400 sm:max-w-[230px]">When Diwan-e-Sama becomes active</label>
      {status==='done'?<p role="status" className="text-sm !text-amber-300">{message}</p>:<>
        <input id="diwan-activation-email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} placeholder="your@email.com" className="min-w-0 flex-1 rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-500 hover:border-amber-400/40 focus:border-amber-400/40 focus:outline-none focus:ring-1 focus:ring-amber-400/20"/>
        <button type="submit" disabled={status==='loading'} className="inline-flex justify-center whitespace-nowrap rounded-lg border border-amber-400/40 bg-amber-500/10 px-4 py-2 text-sm font-medium !text-amber-200 transition-colors hover:bg-amber-500/20 focus-visible:ring-2 focus-visible:ring-amber-400 disabled:opacity-50">{status==='loading'?'Saving...':'Notify Me'}</button>
      </>}
    </form>
    {status==='error'&&<p role="alert" className="mt-2 text-xs !text-red-400">{message}</p>}
    <p className="mt-2 text-xs text-neutral-400">Email alerts for Diwan-e-Sama activation only. This is not an RJ application.</p>
  </div>;
}
