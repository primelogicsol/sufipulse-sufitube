'use client';
import {useEffect,useState} from 'react';
import DashboardLayout from '@/app/components/layout/DashboardLayout';
import {Radio,CalendarDays} from 'lucide-react';
import type {ProgrammePlan,SavedProgramme,ProgrammeRequest} from '@/lib/sufi-fm-scheduling';
type Inventory={canonicalCount:number;linkedSourceCount:number;candidates:{id:string;title:string;worldwideEligible:boolean;rightsStatus:string}[]};
const endpoint='/api/admin/sufi-fm/programmes';
const initial=()=>new Date(Date.now()+3600000).toISOString().slice(0,16);
export default function SufiFMProgrammesPage(){
 const [inventory,setInventory]=useState<Inventory|null>(null),[programmes,setProgrammes]=useState<SavedProgramme[]>([]);
 const [title,setTitle]=useState(''),[start,setStart]=useState(initial),[minutes,setMinutes]=useState(60),[territory,setTerritory]=useState('WORLDWIDE'),[selected,setSelected]=useState<string[]>([]);
 const [preview,setPreview]=useState<ProgrammePlan|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const load=async()=>{setBusy(true);try{const r=await fetch(endpoint,{cache:'no-store'});if(!r.ok)throw Error('Unable to load programme registry');const d=await r.json();setInventory(d.inventory);setProgrammes(d.programmes);}catch(e){setMessage(e instanceof Error?e.message:'Unable to load');}finally{setBusy(false);}};
 useEffect(()=>{void load();},[]);
 const change=(fn:()=>void)=>{fn();setPreview(null);setMessage('');};
 const request=():ProgrammeRequest=>({title,startAt:new Date(start+':00Z').toISOString(),minutes,territory:territory.trim().toUpperCase(),releaseIds:selected});
 const action=async(kind:string,id?:string)=>{setBusy(true);setMessage('');try{const payload=kind==='preview'||kind==='save'?{action:kind,request:request(),confirmDraft:kind==='save'}:{action:kind,id};const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const d=await r.json();if(!r.ok)throw Error(d.error||'Request failed');if(kind==='preview')setPreview(d.plan);else if(kind==='revalidate')setMessage(d.validation.valid?'Draft rights and asset references remain valid. Unfilled time: '+(d.validation.gapMs/60000).toFixed(2)+' minutes.':'Draft failed current eligibility checks.');else{setPreview(null);setMessage(kind==='save'?'Private draft saved; broadcasting remains disabled.':'Draft cancelled.');await load();}}catch(e){setMessage(e instanceof Error?e.message:'Request failed');}finally{setBusy(false);}};
 const input='w-full rounded-lg border border-[var(--dash-border)] bg-[var(--dash-bg)] p-2 text-sm';
 const button='rounded-lg border border-[var(--dash-border)] px-4 py-2 text-sm font-semibold disabled:opacity-40';
 return <DashboardLayout><div className="mx-auto max-w-6xl space-y-6 p-4 md:p-8" style={{color:'var(--dash-text-primary)'}}>
 <div><h1 className="flex items-center gap-2 text-2xl font-bold"><Radio size={24}/> Sufi FM Programme Scheduling</h1><p className="mt-2 text-sm">Private automation planning. No public streaming, live playout or broadcast authorization.</p></div>
 <div className="grid gap-3 sm:grid-cols-3">{[['Published canonical releases',inventory?.canonicalCount],['Linked audio sources',inventory?.linkedSourceCount],['Currently worldwide eligible (listed)',inventory?.candidates.filter(c=>c.worldwideEligible).length]].map(([label,n])=><div key={String(label)} className="rounded-xl border border-[var(--dash-border)] p-4"><p className="text-xs">{label}</p><p className="mt-2 text-2xl font-semibold">{n??'Unavailable'}</p></div>)}</div>
 <section className="rounded-xl border border-[var(--dash-border)] p-4 md:p-6 space-y-4"><h2 className="text-lg font-bold">Programme planner</h2>
 <div className="grid gap-4 sm:grid-cols-2">
 <label className="text-sm">Programme title<input className={input} maxLength={120} value={title} onChange={e=>change(()=>setTitle(e.target.value))}/></label>
 <label className="text-sm">Start time (UTC)<input type="datetime-local" className={input} value={start} onChange={e=>change(()=>setStart(e.target.value))}/></label>
 <label className="text-sm">Duration (minutes, 5?1440)<input type="number" min={5} max={1440} className={input} value={minutes} onChange={e=>change(()=>setMinutes(Number(e.target.value)))}/></label>
 <label className="text-sm">Territory (WORLDWIDE or country code)<input className={input} value={territory} onChange={e=>change(()=>setTerritory(e.target.value))}/></label>
 </div>
 <div><h3 className="text-sm font-semibold">Release selection (none selected = automatic rotation)</h3><div className="mt-2 max-h-64 overflow-auto rounded-lg border border-[var(--dash-border)] p-3 space-y-2">{inventory?.candidates.length?inventory.candidates.map(c=><label key={c.id} className="flex gap-2 items-start text-sm"><input type="checkbox" checked={selected.includes(c.id)} onChange={e=>change(()=>setSelected(p=>e.target.checked?[...p,c.id]:p.filter(id=>id!==c.id)))}/><span className="min-w-0 break-words">{c.title} ? {c.rightsStatus}</span></label>):<p className="text-sm">No linked audio sources are available for scheduling.</p>}</div></div>
 <div className="flex flex-wrap gap-3"><button className={button} disabled={busy||!inventory||!title.trim()||!start} onClick={()=>void action('preview')}>Generate Preview</button><button className={button+' bg-amber-400 !text-black'} disabled={busy||!preview?.slots.length} onClick={()=>void action('save')}>Save Private Draft</button></div>
 {preview&&<div className="rounded-lg border border-[var(--dash-border)] p-3 space-y-2"><h3 className="font-semibold">Playout preview</h3><p className="text-sm">{preview.slots.length} tracks ? {(preview.gapMs/60000).toFixed(2)} minutes unfilled. No silent or unlicensed fallback is inserted.</p>{preview.excluded.length>0&&<details><summary>Excluded tracks ({preview.excluded.length})</summary>{preview.excluded.map(e=><p key={e.id} className="text-xs break-words">{e.id}: {e.reason}</p>)}</details>}<div className="max-h-80 overflow-auto divide-y divide-[var(--dash-border)]">{preview.slots.map((s,i)=><div key={i} className="py-2 text-sm break-words">{s.startAt.slice(11,19)} ? {s.endAt.slice(11,19)} UTC ? {s.title}</div>)}</div></div>}
 </section>
 <section className="rounded-xl border border-[var(--dash-border)] p-4 md:p-6"><h2 className="flex gap-2 items-center font-semibold"><CalendarDays size={18}/> Saved programme drafts</h2>{programmes.length===0?<p className="mt-3 text-sm">No saved programmes.</p>:programmes.map(p=><div key={p.id} className="mt-3 rounded-lg border border-[var(--dash-border)] p-3"><p className="font-semibold break-words">{p.request.title} ? {p.status}</p><p className="text-sm">{p.request.startAt} ? {p.request.minutes} min ? {p.request.territory} ? {p.slots.length} tracks ? {(p.gapMs/60000).toFixed(2)} min unfilled</p>{p.status==='draft'&&<div className="mt-2 flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={()=>void action('revalidate',p.id)}>Revalidate rights</button><button className={button} disabled={busy} onClick={()=>{if(window.confirm('Cancel this private draft?'))void action('cancel',p.id)}}>Cancel draft</button></div>}</div>)}</section>
 {busy&&<p role="status">Processing?</p>}{message&&<p role="status" className="break-words text-sm">{message}</p>}
 </div></DashboardLayout>;
}
