'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import DashboardLayout from '@/app/components/layout/DashboardLayout';

type Platform='sufitube'|'sufiwave'|'sufi-fm';
const labels:Record<Platform,string>={sufitube:'SufiTube',sufiwave:'SufiWave','sufi-fm':'Sufi FM'};
type Notice={id:string;platform:Platform;title:string;message:string;created_at:string;actor:string;recipients:number;pending:number;sent:number;review:number;unsubscribed:number;read:number};
type Overview={emailReady:boolean;universal:number;counts:Record<Platform,number>;notices:Notice[];subscribers:{email:string;category:string;subscribedAt?:string}[]};
const field='w-full rounded-lg border border-white/20 bg-[#0B111E] p-3 text-white';
export default function AdminPremiereAlerts(){
 const [data,setData]=useState<Overview|null>(null),[busy,setBusy]=useState(false),[status,setStatus]=useState(''),[platform,setPlatform]=useState<Platform>('sufitube'),[title,setTitle]=useState(''),[message,setMessage]=useState('');
 async function load(){try{const res=await fetch('/api/admin/premiere-alerts',{cache:'no-store'});const d=await res.json();if(!res.ok)throw Error(d.error||'Unable to load');setData(d);}catch(e){setStatus(e instanceof Error?e.message:'Unable to load');}}
 useEffect(()=>{void load();},[]);
 async function act(payload:Record<string,unknown>){
  setBusy(true);setStatus('');
  try{const res=await fetch('/api/admin/premiere-alerts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const d=await res.json();if(!res.ok)throw Error(d.error||'Action failed');if(payload.action==='publish'){setStatus(d.duplicate?'This announcement was already published.':'Announcement delivered to eligible user dashboards; email is queued.');setTitle('');setMessage('');}else setStatus(d.providerUnavailable?'Email provider unavailable. Queue preserved.':('Email accepted by provider: '+d.sent+'; review: '+d.review+'; unsubscribed: '+d.skipped));await load();}catch(e){setStatus(e instanceof Error?e.message:'Action failed');}finally{setBusy(false);}
 }
 return <DashboardLayout><main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-bold text-white">Premiere Alerts</h1><p className="mt-1 text-sm text-slate-400">Manage all-platform subscribers, publish dashboard announcements and dispatch opted-in email alerts.</p></div><button type="button" disabled={busy} onClick={()=>void load()} className="dashboard-btn-secondary">Refresh</button></div>
  {status&&<p role="status" className="rounded-lg border border-white/10 p-3 text-sm text-slate-200">{status}</p>}
  {!data?<p className="text-slate-400">Loading subscriber registry...</p>:<>
   <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{([['All-platform',data.universal],...Object.entries(data.counts).map(([p,n])=>[labels[p as Platform],n])] as [string,number][]).map(([label,n])=><div key={label} className="rounded-xl border border-white/10 bg-[#111927] p-4"><p className="text-sm text-slate-300">{label}</p><p className="mt-1 text-2xl font-bold text-[#E8C77D]">{n}</p></div>)}</div>
   <p className="text-sm text-slate-300">Email delivery: {data.emailReady?'provider configured (delivery not guaranteed)':'not enabled; dashboard announcements remain functional and email stays queued'}. Audience counts overlap across platforms.</p>
   <form className="space-y-4 rounded-xl border border-white/10 bg-[#111927] p-5" onSubmit={e=>{e.preventDefault();if(!data||busy)return;if(window.confirm('Publish this announcement to '+data.counts[platform]+' opted-in '+labels[platform]+' recipients? Email will be queued separately.'))void act({action:'publish',platform,title,message,confirm:true});}}>
    <h2 className="text-xl font-semibold text-white">Publish an announcement</h2><p className="text-sm text-slate-400">Use only publicly approved information. Private radio drafts must not be announced.</p>
    <label className="block text-sm text-slate-300">Platform<select className={field} value={platform} onChange={e=>setPlatform(e.target.value as Platform)}>{Object.entries(labels).map(([p,label])=><option key={p} value={p}>{label}</option>)}</select></label>
    <label className="block text-sm text-slate-300">Title<input className={field} value={title} required minLength={3} maxLength={160} onChange={e=>setTitle(e.target.value)}/></label>
    <label className="block text-sm text-slate-300">Message<textarea className={field} rows={4} required minLength={3} maxLength={2000} value={message} onChange={e=>setMessage(e.target.value)}/></label>
    <button disabled={busy||!title.trim()||!message.trim()} className="dashboard-btn-primary disabled:opacity-50">Publish to user dashboards ({data.counts[platform]} recipients)</button>
   </form>
   <section className="space-y-3"><h2 className="text-xl font-semibold text-white">Announcement & delivery history</h2>{data.notices.length===0&&<p className="text-sm text-slate-400">No announcements published yet.</p>}{data.notices.map(n=><article key={n.id} className="rounded-xl border border-white/10 bg-[#111927] p-4 space-y-2"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-xs text-[#E8C77D]">{labels[n.platform]} | {new Date(n.created_at).toLocaleString()}</p><h3 className="text-lg font-semibold text-white">{n.title}</h3></div><button type="button" disabled={busy||!data.emailReady||n.pending===0} onClick={()=>{if(window.confirm('Send the next batch of up to 10 opted-in emails for this announcement?'))void act({action:'send',id:n.id,confirm:true});}} className="dashboard-btn-secondary disabled:opacity-50">Send next email batch</button></div><p className="whitespace-pre-wrap break-words text-sm text-slate-300">{n.message}</p><p className="text-xs text-slate-400">Recipients: {n.recipients} | Read: {n.read} | Pending email: {n.pending} | Accepted: {n.sent} | Needs review: {n.review} | Unsubscribed: {n.unsubscribed}</p></article>)}</section>
   <section><h2 className="mb-3 text-xl font-semibold text-white">Recent subscriber records</h2><div className="overflow-x-auto rounded-xl border border-white/10"><table className="w-full text-left text-sm"><thead className="bg-white/5 text-slate-300"><tr><th className="p-3">Email</th><th className="p-3">Scope</th><th className="p-3">Subscribed</th></tr></thead><tbody>{data.subscribers.map((s,i)=><tr key={i} className="border-t border-white/10 text-slate-300"><td className="p-3">{s.email}</td><td className="p-3">{s.category==='all'?'All platforms':labels[s.category as Platform]||s.category}</td><td className="p-3">{s.subscribedAt?new Date(s.subscribedAt).toLocaleDateString():'Not recorded'}</td></tr>)}</tbody></table></div><p className="mt-2 text-xs text-slate-400">Latest 100 records; existing release-specific alerts are managed separately.</p></section>
   <Link href="/admin/inquiries" className="text-sm text-[#E8C77D] underline">Open two-way Inquiries & Messages</Link>
  </>}
 </main></DashboardLayout>;
}
