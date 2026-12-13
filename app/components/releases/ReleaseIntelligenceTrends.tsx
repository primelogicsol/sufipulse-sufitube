"use client";
import {useState} from 'react';
import type {consumptionTrends} from '@/lib/release-intelligence-trends';
type Trends=ReturnType<typeof consumptionTrends>;
export function ConsumptionTrendsPanel({trends}:{trends:Trends|undefined}){
 if(!trends)return null;
 return <section className="space-y-3"><h2 className="text-lg font-semibold">Observed consumption growth</h2>
 <p className="text-xs text-neutral-300">Snapshot freshness: {trends.freshness}. Recorded observations: {trends.snapshotCount}. Comparable assets only; corrections can reduce reported totals.</p>
 <div className="grid gap-3 md:grid-cols-3">{trends.windows.map(w=><article key={w.days} className="min-w-0 rounded-lg border border-white/15 p-4">
 <h3 className="font-semibold">{w.days===1?'Daily':w.days===7?'7-day trending':'30-day popularity'}</h3>
 <p className="mt-2 break-words text-xl font-bold tabular-nums text-amber-300">{w.netChange==null?'Unavailable':(w.netChange>0?'+':'')+w.netChange.toLocaleString('en-US')}</p>
 {w.netChange==null?<p className="text-xs text-neutral-400">{w.status==='insufficient_history'?'Awaiting genuine baseline observations.':w.status.replace(/_/g,' ')}</p>:<><p className="text-xs text-neutral-300">Net change, not exact period playback count. {w.matchedReleases} comparable releases; {w.excludedReleases} excluded.</p><p className="text-xs text-neutral-400">{new Date(w.baselineAt!).toLocaleString()} to {new Date(w.endAt!).toLocaleString()}</p></>}
 {w.rankings.length>0&&<ol className="mt-3 space-y-2 text-sm">{w.rankings.slice(0,5).map(r=><li key={r.youtubeId} className="break-words"><a className="text-amber-300" href={'/release-detail/'+encodeURIComponent(r.slug)}>{r.title}</a> +{r.change.toLocaleString('en-US')}</li>)}</ol>}
 </article>)}</div></section>;
}
type Referral={requestedStartDate:string;requestedEndDate:string;shortsRelatedVideo:{views:number;watchMinutes:number}|null;external:{views:number;watchMinutes:number}|null;shortsFeed:{views:number;watchMinutes:number}|null;note:string};
export function ReleaseReferralPanel({releases}:{releases:{youtubeId:string;title:string}[]}){
 const [id,setId]=useState(''),[data,setData]=useState<Referral|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function inspect(){if(!id||busy)return;setBusy(true);setError('');setData(null);try{const r=await fetch('/api/admin/release-intelligence/referrals?videoId='+encodeURIComponent(id),{cache:'no-store'});if(!r.ok)throw Error('Authorized referral data is unavailable.');setData(await r.json());}catch(e){setError(e instanceof Error?e.message:'Unavailable');}finally{setBusy(false);}}
 return <section className="space-y-3 rounded-xl border border-white/15 p-4"><h2 className="text-lg font-semibold">YouTube referral intelligence</h2><p className="text-sm text-neutral-300">Actual related-video and external-source views, not estimated conversion rates.</p>
 <label className="block text-sm" htmlFor="referral-release">Registered release</label><div className="flex flex-wrap gap-2"><select id="referral-release" disabled={busy} value={id} onChange={e=>{setId(e.target.value);setData(null);setError('');}} className="min-w-0 max-w-full flex-1 rounded border border-white/30 bg-neutral-900 p-2 text-sm"><option value="">Select release</option>{releases.map(r=><option key={r.youtubeId} value={r.youtubeId}>{r.title}</option>)}</select><button type="button" disabled={!id||busy} onClick={()=>void inspect()} className="rounded border border-amber-400/40 px-3 py-2 text-sm text-amber-300 disabled:opacity-50">{busy?'Checking...':'Check referrals'}</button></div>
 {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
 {data&&<><p className="text-xs text-neutral-400">Requested period: {data.requestedStartDate} to {data.requestedEndDate}</p><div className="grid gap-2 sm:grid-cols-3">{[{label:'Shorts related-video views',v:data.shortsRelatedVideo},{label:'External referral views',v:data.external},{label:'Shorts feed views',v:data.shortsFeed}].map(x=><div key={x.label} className="rounded border border-white/10 p-3"><p className="text-xs text-neutral-300">{x.label}</p><p className="text-xl font-semibold">{x.v?.views.toLocaleString('en-US')??'Unavailable'}</p></div>)}</div><p className="text-xs text-neutral-400">{data.note}</p></>}
 </section>;
}