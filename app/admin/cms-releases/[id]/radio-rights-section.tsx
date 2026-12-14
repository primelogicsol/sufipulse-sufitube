'use client';
import { useEffect, useState } from 'react';
import { Radio, ShieldCheck } from 'lucide-react';
import { emptyRadioRights, RADIO_RIGHTS_STATUSES, type RadioRightsInput, type RadioRightsRecord } from '@/lib/sufi-fm-rights';

type Context={record:RadioRightsRecord|null;sourceLinked:boolean;releaseEligible:boolean;evaluation:{eligible:boolean;reasons:string[]}};
export function RadioRightsSection({releaseId}:{releaseId:string}) {
 const [ctx,setCtx]=useState<Context|null>(null);
 const [form,setForm]=useState<RadioRightsInput>(emptyRadioRights);
 const [confirm,setConfirm]=useState(false);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const endpoint='/api/admin/releases/'+encodeURIComponent(releaseId)+'/radio-rights';
 const load=async()=>{setBusy(true);setMessage('');setCtx(null);setConfirm(false);try{const r=await fetch(endpoint,{cache:'no-store'});if(!r.ok)throw Error('Unable to load radio rights.');const d:Context=await r.json();setCtx(d);setForm(d.record||emptyRadioRights());}catch(e){setMessage(e instanceof Error?e.message:'Unable to load radio rights.');}finally{setBusy(false);}};
 useEffect(()=>{void load();},[releaseId]);
 const field=<K extends keyof RadioRightsInput>(k:K,v:RadioRightsInput[K])=>{setForm(p=>({...p,[k]:v}));setConfirm(false);};
 const save=async()=>{if(!ctx||busy)return;setBusy(true);setMessage('');try{const r=await fetch(endpoint,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({...form,expectedRevision:ctx.record?.revision||0,confirmReview:confirm})});const d=await r.json();if(!r.ok)throw Error(typeof d.error==='string'?d.error:'Unable to save radio rights.');setCtx(d);setForm(d.record);setConfirm(false);setMessage('Radio rights record saved. Public broadcasting remains disabled.');}catch(e){setMessage(e instanceof Error?e.message:'Unable to save radio rights.');}finally{setBusy(false);}};
 const inputClass='w-full rounded-lg border border-[var(--dash-border)] bg-[var(--dash-bg)] px-3 py-2 text-sm';
 return <section id="radio-rights-section" className="my-6 rounded-xl border border-[var(--dash-border)] p-5" style={{color:'var(--dash-text-primary)',background:'var(--dash-card-bg)'}}>
 <h2 className="flex items-center gap-2 text-lg font-bold mb-2"><Radio size={20}/> Sufi FM Radio Eligibility &amp; Rights</h2>
 <p className="text-sm mb-4" style={{color:'var(--dash-text-muted)'}}>Separate, private classification for digital radio. Existing video or on-demand permission does not grant radio rights.</p>
 {ctx&&<>
 <div className="rounded-lg border border-[var(--dash-border)] p-3 mb-4 text-sm">
 <p className="font-semibold">{ctx.evaluation.eligible?'Worldwide eligibility recorded':'Not eligible for unrestricted radio scheduling'}</p>
 <p>Compatible source: {ctx.sourceLinked?'Linked':'Not linked'} ? Canonical release: {ctx.releaseEligible?'Eligible type and publication state':'Not eligible'}</p>
 {ctx.evaluation.reasons.length>0&&<ul className="mt-2 list-disc pl-5">{ctx.evaluation.reasons.map(r=><li key={r}>{r}</li>)}</ul>}
 <p className="mt-2 text-xs">Classification is an administrative evidence record, not independent legal certification or launch authorization. Territory-limited clearance is evaluated separately by destination.</p>
 </div>
 <div className="grid gap-4 md:grid-cols-2">
 <label className="text-sm">Review status<select className={inputClass} value={form.status} onChange={e=>field('status',e.target.value as RadioRightsInput['status'])}>{RADIO_RIGHTS_STATUSES.map(s=><option key={s} value={s}>{s.replaceAll('_',' ')}</option>)}</select></label>
 <label className="text-sm">Territorial scope<select className={inputClass} value={form.scope} onChange={e=>{setForm(p=>({...p,scope:e.target.value as RadioRightsInput['scope'],territories:[]}));setConfirm(false);}}><option value="none">None</option><option value="worldwide">Worldwide (explicit evidence required)</option><option value="territorial">Specified territories</option></select></label>
 {form.scope==='territorial'&&<label className="text-sm md:col-span-2">Two-letter territory codes, comma separated<input className={inputClass} value={form.territories.join(',')} onChange={e=>field('territories',e.target.value.toUpperCase().split(',').map(x=>x.trim()))}/></label>}
 {([['compositionRef','Composition rights evidence reference'],['recordingRef','Sound recording rights evidence reference'],['providerRef','Source/provider broadcast permission reference']] as const).map(([k,label])=><label key={k} className="text-sm md:col-span-2">{label}<input maxLength={300} className={inputClass} value={form[k]} onChange={e=>field(k,e.target.value)}/></label>)}
 <label className="text-sm">Valid from<input type="date" className={inputClass} value={form.validFrom} onChange={e=>field('validFrom',e.target.value)}/></label>
 <label className="text-sm">Valid through (UTC)<input type="date" className={inputClass} value={form.validUntil} onChange={e=>field('validUntil',e.target.value)}/></label>
 <label className="text-sm md:col-span-2">Private review notes<textarea maxLength={2000} className={inputClass} value={form.notes} onChange={e=>field('notes',e.target.value)}/></label>
 </div>
 {form.status==='cleared'&&<label className="mt-4 flex items-start gap-2 text-sm"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/> I have reviewed the referenced permissions for this audio asset, intended noninteractive digital radio use, territories and validity period.</label>}
 <div className="mt-4 flex flex-wrap gap-3"><button type="button" disabled={busy||form.status==='cleared'&&(!confirm||!ctx.sourceLinked||!ctx.releaseEligible)} onClick={save} className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold !text-black disabled:opacity-40"><ShieldCheck size={16} className="inline mr-2"/>Save Radio Rights</button><button type="button" disabled={busy} onClick={load} className="rounded-lg border px-4 py-2 text-sm">Reload</button></div>
 {ctx.record&&<p className="mt-3 text-xs">Revision {ctx.record.revision} ? Last review {ctx.record.reviewedAt}</p>}
 </>}
 {!ctx&&!busy&&<button type="button" onClick={load} className="rounded border px-3 py-2 text-sm">Retry</button>}
 {busy&&<p role="status" className="mt-2 text-sm">Loading?</p>}
 {message&&<p role="status" className="mt-3 text-sm">{message}</p>}
 </section>;
}
