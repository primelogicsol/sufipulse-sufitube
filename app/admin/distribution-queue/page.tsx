"use client";
import {useCallback,useEffect,useState} from 'react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import {useAuth} from '../../contexts/AuthContext';
import ShortsHandoffPanel from './ShortsHandoffPanel';
import InstitutionalRecommendations from './InstitutionalRecommendations';
import CoordinatorPanel from './CoordinatorPanel';
type Job={id:string;platform:string;account_key:string;state:string;code:string;due_at:number;expires_at:number;attempts:number;remote_id:string|null};
type Event={seq:number;job_id:string;at:number;state:string;code:string};
type Campaign={id:string;releaseId:string;videoId:string;required:number;verified:number;unresolved:number;state:string;cleanupEligible:boolean;blockers:string[];unresolvedScope:string[];slots:{key:string;jobId:string|null;state:string;code:string}[]}; type Queue={campaigns?:{total:number;rows:Campaign[]};initialized:boolean;counts:{state:string;count:number}[];jobs:Job[];events:Event[]};
const states=['blocked','scheduled','leased','sending','reconcile','succeeded','failed','expired'];
const date=(v:number)=>new Date(v).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
export default function DistributionQueuePage(){
 const {user}=useAuth(),admin=user?.role?.includes('admin')??false;
 const [data,setData]=useState<Queue|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 const refresh=useCallback(async()=>{setLoading(true);setError('');try{
  const r=await fetch('/api/admin/distribution/queue',{cache:'no-store'});
  if(!r.ok)throw Error('Queue status is unavailable.');
  setData(await r.json());
 }catch(e){setError(e instanceof Error?e.message:'Queue status unavailable.');}finally{setLoading(false);}},[]);
 useEffect(()=>{if(admin)void refresh();},[admin,refresh]);
 if(!admin)return null;
 return <DashboardLayout><main className="mx-auto max-w-7xl space-y-5 px-4 py-6 text-white sm:px-6">
 <header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-bold">SUAAE Distribution Queue</h1><p className="mt-1 text-sm text-white/70">Read-only campaign scheduling, recovery and publication audit.</p></div><button type="button" onClick={()=>void refresh()} disabled={loading} className="rounded-lg border border-white/30 px-4 py-2 text-sm disabled:opacity-50">{loading?'Checking...':'Refresh status'}</button></header>
 <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-200">Live social publishing is not enabled. Account and transport certification is required.</p>
 <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-200">Meta authorization deferred (owner decision, Dec 12, 2026). Facebook and Instagram dispatch remain disabled pending provider authorization. Required publication receipts and media protection remain unchanged.</p> <CoordinatorPanel/>
 {error&&<p role="alert" className="text-red-300">{error}</p>}
 {data&&<>
 <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{states.map(s=><div key={s} className="rounded-lg border border-white/10 bg-white/5 p-3"><p className="text-xs capitalize text-white/70">{s}</p><p className="text-2xl font-semibold tabular-nums">{data.counts.find(x=>x.state===s)?.count||0}</p></div>)}</div>
 {!data.initialized&&<p className="text-sm text-white/70">Queue storage has not been initialized. No real campaign has been scheduled.</p>}
 <section className="space-y-2"><h2 className="text-lg font-semibold">Sealed campaign lifecycle</h2><p className="text-sm text-white/70">Baseline schedules are immutable. Expired, missing and failed publications do not count as complete. Additional destination scope and live receipt re-verification must be certified before media cleanup.</p>{!data.campaigns?.rows.length?<p className="text-sm text-white/70">No sealed campaigns.</p>:data.campaigns.rows.map(c=><article key={c.id} className="min-w-0 rounded-lg border border-white/15 p-3 text-sm"><b className="break-all">{c.videoId}</b><p>{c.verified} of {c.required} required publication receipts verified</p><p className="text-amber-200 break-words">{c.state.replace(/_/g,' ')} | Cleanup: {c.cleanupEligible?'Eligible':'Blocked'}</p><p className="text-xs text-neutral-300 break-words">Additional destinations: {c.unresolvedScope.map(x=>x.replace(/_/g,' ')).join(', ')}</p>{c.slots.map(s=><div key={s.key} className="space-y-1"><p className="text-xs break-all">{s.key} | {s.code}</p>{s.key.startsWith("youtube_shorts:")&&s.jobId&&<ShortsHandoffPanel campaignId={c.id} jobId={s.jobId}/>}</div>)}<InstitutionalRecommendations releaseId={c.releaseId}/><p className="text-xs text-amber-200 break-words">{c.blockers.join(' / ')}</p></article>)}</section>
 <section className="space-y-2"><h2 className="text-lg font-semibold">Recent campaign jobs</h2>{!data.jobs.length?<p className="text-sm text-white/70">No queue records.</p>:<div className="grid gap-3 md:grid-cols-2">{data.jobs.map(j=><article key={j.id} className="min-w-0 rounded-xl border border-white/15 p-4 text-sm"><div className="flex flex-wrap justify-between gap-2"><b className="break-words">{j.platform.replace(/_/g,' ')}</b><span className="capitalize text-amber-200">{j.state}</span></div><p className="mt-1 break-all text-white/70">{j.account_key}</p><p>Scheduled: {date(j.due_at)}</p><p>Expires: {date(j.expires_at)}</p><p>Attempts: {j.attempts}</p><p className="mt-2 break-all text-xs text-white/70">{j.code}</p>{j.remote_id&&<p className="break-all text-xs">Remote ID: {j.remote_id}</p>}</article>)}</div>}</section>
 <section className="space-y-2"><h2 className="text-lg font-semibold">Recent audit events</h2>{!data.events.length?<p className="text-sm text-white/70">No audit events recorded.</p>:data.events.map(e=><div key={e.seq} className="rounded border border-white/10 p-3 text-xs"><span className="text-white/70">{date(e.at)} | {e.state}</span><p className="break-all">{e.code}</p><p className="break-all text-white/50">{e.job_id}</p></div>)}</section>
 </>}
 </main></DashboardLayout>;
}