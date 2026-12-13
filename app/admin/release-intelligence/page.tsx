"use client";
import DashboardLayout from '../../components/layout/DashboardLayout';
import {useAuth} from '../../contexts/AuthContext';
import {useVerifiedConsumption} from '../../components/releases/VerifiedConsumption';
import {ConsumptionTrendsPanel,ReleaseReferralPanel} from '../../components/releases/ReleaseIntelligenceTrends';
export default function ReleaseIntelligencePage(){
 const {user}=useAuth(),admin=user?.role?.includes('admin')??false;
 const {report,status}=useVerifiedConsumption();
 if(!admin)return null;
 const rows=Object.values(report?.releases||{}).sort((a,b)=>(b.total??-1)-(a.total??-1));
 return <DashboardLayout><main className="mx-auto max-w-7xl space-y-5 px-4 py-6 text-white sm:px-6">
 <header><h1 className="text-2xl font-bold">Unified Release Intelligence Engine</h1><p className="text-sm text-white/70">Verified consumption; separate from the Global Reach Index.</p></header>
 <p className="rounded border border-amber-400/30 p-3 text-sm text-amber-200">Coverage currently limited to registered YouTube videos. External adapters and recurring synchronization are not enabled.</p>
 {status==='loading'&&<p>Loading verified statistics...</p>}
 {status==='unavailable'&&<p role="alert">Analytics unavailable.</p>}
 {report&&<><div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[{label:'Global Views & Plays',v:report.total},{label:'Registered YouTube views',v:report.registeredVideoViews},{label:'Promotional plays',v:report.promotionalPlays},{label:'Verified release coverage',v:report.observedReleaseCount+' / '+report.releaseCount}].map(x=><div key={x.label} className="min-w-0 rounded-lg border border-white/10 p-3"><p className="text-xs text-white/70">{x.label}</p><p className="break-words text-xl font-semibold tabular-nums">{x.v?.toLocaleString('en-US')??'Unavailable'}</p></div>)}</div>
 <p className="text-xs text-white/70">Last collection: {report.observedAt?new Date(report.observedAt).toLocaleString():'Unavailable'}</p>
 <ConsumptionTrendsPanel trends={report.trends}/><ReleaseReferralPanel releases={rows}/>
 <section className="space-y-2"><h2 className="text-lg font-semibold">Platform coverage</h2><div className="grid gap-2 sm:grid-cols-2">{Object.entries(report.platformStatus).map(([p,s])=><div key={p} className="flex flex-wrap justify-between gap-2 rounded border border-white/10 p-3 text-xs"><span className="font-semibold">{p.replace(/_/g,' ')}</span><span className="text-white/70">{s.replace(/_/g,' ')}</span></div>)}</div></section>
 <section className="space-y-2"><h2 className="text-lg font-semibold">Verified lifetime release ranking</h2><div className="grid gap-2 md:grid-cols-2">{rows.map((r,i)=><article key={r.youtubeId} className="min-w-0 rounded border border-white/10 p-3 text-sm"><a href={'/release-detail/'+encodeURIComponent(r.slug)} className="break-words font-semibold text-amber-300">{r.total!==null?(i+1)+'. ':''}{r.title}</a><p>Global Views & Plays: {r.total?.toLocaleString('en-US')??'Unavailable'}</p><p className="text-xs text-white/70">Registered YouTube: {r.registeredVideoViews?.toLocaleString('en-US')??'Unavailable'} | Promotional: {r.promotionalPlays?.toLocaleString('en-US')??'Unavailable'}</p></article>)}</div></section></>}
 </main></DashboardLayout>;
}