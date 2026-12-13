"use client";
import {useState} from 'react';
type Status={mode:string;observedAt:string;executionAllowed:boolean;registry:{total:number;privateUploadCandidates:number;newPublicStudioReleases:number};config:Record<string,boolean>;flags:Record<string,boolean>;queue:{initialized:boolean;campaigns:number;total:number;counts:Record<string,number>;truncated:boolean;rows:{id:string;platform:string;accountKey:string;action:string;code:string}[]};analytics:{total:number|null;observedReleaseCount:number;releaseCount:number;observedAt:string|null};institutions:{key:string;centralCards:number;receiverCertified:boolean}[];storage:{drafts:number;mediaBytes:number;eligibleBytes:number;retentionDays:number};blockers:string[]};
const label=(s:string)=>s.replace(/_/g,' ');
export default function CoordinatorPanel(){
 const [data,setData]=useState<Status|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function refresh(){
  setBusy(true);setError('');
  try{const r=await fetch('/api/admin/distribution/coordinator',{cache:'no-store'});if(!r.ok)throw Error('Coordinator status unavailable.');setData(await r.json());}
  catch(e){setData(null);setError(e instanceof Error?e.message:'Coordinator status unavailable.');}finally{setBusy(false)}
 }
 return <section className="space-y-3 rounded-xl border border-white/15 p-4">
 <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-lg font-semibold">Unified publishing coordinator</h2><p className="text-xs text-neutral-300">Read-only orchestration plan. Live execution and cleanup are not certified.</p></div><button onClick={()=>void refresh()} disabled={busy} type="button" className="rounded-lg border border-white/30 px-3 py-2 text-xs disabled:opacity-50">{busy?'Checking...':'Inspect coordinator'}</button></div>
 {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
 {data&&<div className="space-y-3 text-sm"><p className="text-xs text-neutral-300">Observed: {new Date(data.observedAt).toLocaleString()}</p>
 <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[['CMS records',data.registry.total],['Sealed campaigns',data.queue.campaigns],['Queue jobs',data.queue.total],['Protected drafts',data.storage.drafts],['Private upload candidates',data.registry.privateUploadCandidates],['New public Studio releases',data.registry.newPublicStudioReleases],['Stored verified views',data.analytics.total??'Unavailable'],['Cleanup eligible GB',(data.storage.eligibleBytes/1e9).toFixed(2)]].map(([k,v])=><div key={String(k)} className="min-w-0 rounded border border-white/10 p-2"><p className="text-xs break-words text-neutral-300">{k}</p><p className="font-semibold tabular-nums break-words">{v}</p></div>)}</div>
 <p className="text-xs">Analytics coverage: {data.analytics.observedReleaseCount} / {data.analytics.releaseCount} registered videos. Snapshot: {data.analytics.observedAt||'Unavailable'}.</p>
 <div className="space-y-1"><h3 className="font-medium">Account configuration (not authorization)</h3>{Object.entries(data.config).map(([k,v])=><p key={k} className="text-xs">{k}: {v?'Configured, verification required':'Not configured'}</p>)}</div>
 <div className="space-y-1"><h3 className="font-medium">Prioritized job actions</h3>{data.queue.total===0?<p className="text-xs">No recorded jobs. No completion inferred.</p>:data.queue.rows.map(j=><div key={j.id} className="rounded border border-white/10 p-2 text-xs break-words">{label(j.platform)} | {j.accountKey} | {label(j.action)}<p className="text-neutral-300">{label(j.code)}</p></div>)}{data.queue.truncated&&<p>Showing first 100 prioritized jobs; total {data.queue.total}.</p>}</div>
 <div className="space-y-1"><h3 className="font-medium">Institutional feeds</h3>{data.institutions.map(i=><p key={i.key} className="text-xs break-words">{label(i.key)}: {i.centralCards} cards, receiver verification pending</p>)}</div>
 <p className="text-xs">Recognized temporary song media: {(data.storage.mediaBytes/1e9).toFixed(2)} GB. Retention after verified distribution: {data.storage.retentionDays} days.</p>
 <div className="space-y-1"><h3 className="font-medium">Activation blockers</h3>{data.blockers.map(b=><p key={b} className="text-xs break-words text-amber-200">{label(b)}</p>)}</div>
 <p className="text-xs break-words">Enabled mutation flags: {Object.entries(data.flags).filter(([,v])=>v).map(([k])=>k).join(', ')||'None'}. Coordinator execution remains disabled independently.</p>
 </div>}
 </section>
}
