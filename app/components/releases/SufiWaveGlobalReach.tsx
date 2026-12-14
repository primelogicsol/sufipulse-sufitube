'use client';
import { useEffect, useMemo, useState } from 'react';
import { Activity, Globe, Headphones, ShieldCheck, RefreshCw } from 'lucide-react';
import type { WaveAdminSummary, WaveSummary } from '@/lib/sufiwave-analytics-types';

const count = (n: number | null | undefined) => n == null ? '—' : n.toLocaleString('en-US');
const number = (n: number | null | undefined, suffix = '') => n == null ? '—' : n.toLocaleString('en-US',{maximumFractionDigits:2})+suffix;
const country = (code: string) => { try { return new Intl.DisplayNames(['en'],{type:'region'}).of(code) || code; } catch { return code; } };

export default function SufiWaveGlobalReach({ admin = false }: { admin?: boolean }) {
  const [report,setReport] = useState<WaveSummary | WaveAdminSummary | null>(null);
  const [error,setError] = useState(false);
  const [loading,setLoading] = useState(true);
  const [refresh,setRefresh] = useState(0);
  const [sort,setSort] = useState<'plays'|'hours'|'averageSeconds'>('plays');
  const [search,setSearch] = useState('');
  const [expanded,setExpanded] = useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError(false);
    fetch(admin?'/api/admin/sufiwave/analytics':'/api/public/sufiwave/analytics',{signal:controller.signal,cache:'no-store'})
      .then(async r=>{const data=await r.json();if(!r.ok&&!(r.status===503&&data.distribution))throw new Error('Unavailable');return data;})
      .then(data=>{setReport(data);})
      .catch(()=>{if(!controller.signal.aborted){setError(true);setReport(null);}})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[admin,refresh]);
  const rows=useMemo(()=>[...(report?.countries||[])].filter(r=>country(r.code).toLowerCase().includes(search.toLowerCase())).sort((a,b)=>b[sort]-a[sort]),[report,search,sort]);
  const detailed=admin && report && 'tracks' in report ? report : null;
  const available=report?.status==='ready';
  const metrics=[
    ['Qualified audio plays',count(report?.qualifiedPlays),'text-[#D4AF77]'],
    ['Listening hours',number(report?.listeningHours),'text-emerald-300'],
    ['Average qualified listening',number(report?.averageListeningSeconds,' s'),'text-white'],
    ['Completion rate',number(report?.completionRate,'%'),'text-[#D4AF77]'],
    ['Countries reported',count(report?.countriesReached),'text-white'],
    ...(admin?[['Recorded sessions',count(detailed?.sessions),'text-white']]:[]),
  ];
  return <section className="mt-10 rounded-2xl border border-white/10 bg-[#111926] p-4 text-slate-100 sm:p-7" aria-labelledby="swlie-heading">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-[#D4AF77]"><Headphones size={17}/> SufiWave Listening Intelligence Engine</p><h2 id="swlie-heading" className="mt-2 text-2xl font-semibold">SufiWave Global Reach</h2><p className="mt-2 text-sm text-slate-400">First-party audio listening activity on SufiPulse. Independent of video-platform analytics.</p></div><button type="button" onClick={()=>setRefresh(n=>n+1)} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-sm disabled:opacity-40"><RefreshCw size={15}/> Refresh</button></div>
    <p role="status" className="mt-5 rounded-lg border border-[#D4AF77]/20 bg-[#0D1420] p-3 text-sm text-slate-300">{loading?'Loading listening intelligence…':(error||report?.status==='unavailable')?'Listening analytics storage is currently unavailable. No figures are inferred.':available?'Measured first-party listening sessions.':'Awaiting qualified audio listening activity. No historical figures have been imported.'}</p>
    <div className="mt-5 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-5">{metrics.map(([label,value,color])=><div key={label} className="min-w-0 rounded-xl border border-white/10 bg-[#0B111B] p-4"><p className="text-xs uppercase tracking-wider text-slate-400">{label}</p><p className={'mt-2 text-2xl font-bold tabular-nums '+color}>{value}</p></div>)}</div>
    <div className="mt-6 rounded-xl border border-white/10 bg-[#0B111B] p-4 sm:p-5">
      <p className="flex items-center gap-2 text-xs uppercase tracking-widest text-[#D4AF77]"><Globe size={16}/> Geographic listening intelligence</p>
      <h3 className="mt-2 text-lg font-semibold">Global audience by country</h3>
      <p className="mt-1 text-xs text-slate-400">Public country reporting requires at least five qualified sessions per country.</p>
      <div className="mt-4 flex flex-wrap gap-2">{([{key:'plays',label:'Most plays'},{key:'hours',label:'Most listening hours'},{key:'averageSeconds',label:'Longest average listening'}] as const).map(t=><button key={t.key} onClick={()=>setSort(t.key)} aria-pressed={sort===t.key} className={'rounded-lg px-3 py-2 text-xs font-semibold '+(sort===t.key?'bg-[#D4AF77] text-[#10141C]':'bg-[#222C3A] text-slate-200')}>{t.label}</button>)}</div>
      <input aria-label="Search countries" placeholder="Search countries" value={search} onChange={e=>setSearch(e.target.value)} className="mt-4 w-full max-w-sm rounded-lg border border-white/15 bg-[#151D2B] px-3 py-2 text-sm"/>
      {rows.length?<ul className="mt-5 space-y-3">{(expanded?rows:rows.slice(0,10)).map((r,i)=><li key={r.code} className="grid grid-cols-[24px_minmax(75px,1fr)_minmax(40px,2fr)_auto] items-center gap-2 text-xs"><span className="text-slate-400">{i+1}</span><span className="break-words">{country(r.code)}</span><div className="h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-[#D4AF77]" style={{width:Math.min(100,100*r[sort]/Math.max(0.001,rows[0][sort]))+'%'}}/></div><span>{number(r[sort],sort==='hours'?' h':sort==='averageSeconds'?' s':'')}</span></li>)}</ul>:<p className="py-6 text-center text-sm text-slate-400">No reportable geographic data.</p>}
      {rows.length>10&&<button className="mt-4 text-sm text-[#D4AF77]" onClick={()=>setExpanded(v=>!v)}>{expanded?'Show top 10':'Explore all reportable countries'}</button>}
    </div>
    {detailed&&<div className="mt-5 rounded-xl border border-white/10 bg-[#0B111B] p-4"><h3 className="flex items-center gap-2 font-semibold"><Activity size={18}/> Release performance (admin)</h3>{detailed.tracks.length?<ul className="mt-3 divide-y divide-white/10">{detailed.tracks.map(t=><li key={t.releaseId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><span className="break-all">{t.releaseId}</span><span>{count(t.plays)} plays · {number(t.hours,' h')}</span></li>)}</ul>:<p className="mt-3 text-sm text-slate-400">No qualified track sessions yet.</p>}</div>}
    <div className="mt-6 rounded-xl border border-white/10 bg-[#0B111B] p-4 sm:p-5" aria-label="Distribution intelligence">
      <h3 className="text-lg font-semibold">Download &amp; Sharing Intelligence</h3>
      <p className="mt-1 text-xs text-slate-400">First-party distribution activity, separate from qualified audio plays.</p>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">{[['Server-delivered MP3 responses',count(report?.distribution?.deliveredDownloads)],['Recorded share actions',count(report?.distribution?.shareActions)],['Visits via shared links',count(report?.distribution?.sharedLinkVisits)]].map(([label,value])=><div key={label} className="rounded-lg border border-white/10 bg-[#151D2B] p-3"><p className="text-xs text-slate-400">{label}</p><p className="mt-2 text-xl font-bold text-[#D4AF77]">{value}</p></div>)}</div>
      <p className="mt-3 text-xs text-slate-400">Share actions represent reported copy or native share actions, not confirmed recipients. Shared link visits are attributed visits, not unique people. Downloads count completed server response streams, not confirmed saves on a device. Listening time is browser-reported and bounded by server elapsed time; administrator activity is excluded.</p>
      <h4 className="mt-5 !text-sm font-semibold">Downloads by country</h4>
      {report?.distribution?.downloadCountries.length?<ul className="mt-2 divide-y divide-white/10">{report.distribution.downloadCountries.map(x=><li key={x.code} className="flex justify-between gap-3 py-2 text-sm"><span>{country(x.code)}</span><span>{count(x.downloads)}</span></li>)}</ul>:<p className="mt-2 text-xs text-slate-400">No reportable download geography. Trusted country collection is not configured.</p>}
      {admin&&<><h4 className="mt-5 !text-sm font-semibold">Most downloaded releases</h4>{report?.distribution?.topDownloaded.length?<ul className="mt-2 divide-y divide-white/10">{report.distribution.topDownloaded.map(x=><li key={x.releaseId} className="flex justify-between gap-3 py-2 text-sm"><span className="break-all">{x.releaseId}</span><span>{count(x.downloads)}</span></li>)}</ul>:<p className="mt-2 text-xs text-slate-400">No recorded deliveries.</p>}</>}
    </div>
    <div className="mt-5 flex gap-2 border-t border-white/10 pt-4 text-xs leading-relaxed text-slate-400"><ShieldCheck size={17} className="shrink-0 text-emerald-300"/><div>Source: SWLIE first-party session records. A qualified play is at least 30 seconds of listening or a completed short recording. Listening hours and completion rates cover qualified sessions only. Countries are approximate; unique people and demographic characteristics are not inferred. {report?.measuredAt&&<span>Report generated: {report.measuredAt.slice(0,19).replace('T',' ')} UTC.</span>}</div></div>
  </section>;
}
