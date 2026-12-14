'use client';
import {useEffect,useState} from 'react';
type Settings={enabled:boolean;rightsConfirmed:boolean;sourceVersion:string;volume:number};
export default function AtmosphereSettings(){
 const [settings,setSettings]=useState<Settings|null>(null);
 const [versions,setVersions]=useState<string[]>([]);
 const [message,setMessage]=useState('');
 const [saving,setSaving]=useState(false);
 useEffect(()=>{fetch('/api/admin/pipeline/atmosphere').then(r=>r.ok?r.json():null).then(d=>{if(d){setSettings(d.settings);setVersions(d.versions)}}).catch(()=>{});},[]);
 if(!settings)return null;
 async function save(){
  if(!window.confirm('Apply website Atmosphere settings? Original Part C, previous soundtrack versions and YouTube productions will remain unchanged. Public publication requires standalone audio rights.'))return;
  setSaving(true);setMessage('');
  try{const r=await fetch('/api/admin/pipeline/atmosphere',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...settings,confirm:true})});const d=await r.json();if(!r.ok)throw Error(d.error);setSettings(d.settings);setMessage('Settings saved.');}catch(e){setMessage(e instanceof Error?e.message:'Save failed');}finally{setSaving(false)}
 }
 return <section className="rounded-2xl border border-[#E8C77D]/30 bg-white/[0.04] p-5 space-y-3">
  <h2 className="text-lg font-semibold text-[#E8C77D]">SufiPulse Atmosphere</h2>
  <p className="text-sm text-white/70">Website background audio only. Protected Part C sources and prior audio versions are retained. No effect on YouTube masters.</p>
  <label className="flex gap-2 items-center"><input type="checkbox" checked={settings.enabled} onChange={e=>setSettings({...settings,enabled:e.target.checked})}/> Enable background audio</label>
  <label className="flex gap-2 items-center"><input type="checkbox" checked={settings.rightsConfirmed} onChange={e=>setSettings({...settings,rightsConfirmed:e.target.checked})}/> I confirm standalone public website audio publication rights for this source.</label>
  <p className="text-xs text-white/60">Without rights confirmation, only localhost development preview is available.</p>
  <label className="block text-sm">Protected soundtrack source<select className="block max-w-full bg-slate-900 border border-white/20 rounded p-2 mt-1" value={settings.sourceVersion} onChange={e=>setSettings({...settings,sourceVersion:e.target.value,rightsConfirmed:false})}>{versions.map(v=><option key={v} value={v}>{v.slice(0,12)}?</option>)}</select></label>
  <label className="flex gap-3 items-center text-sm">Default volume<input type="range" min={0} max={100} value={settings.volume} onChange={e=>setSettings({...settings,volume:Number(e.target.value)})}/>{settings.volume}%</label>
  <button type="button" disabled={saving} onClick={()=>void save()} className="rounded-lg bg-[#E8C77D] px-4 py-2 !text-[#0B111E] font-semibold">{saving?'Preparing?':'Save Atmosphere settings'}</button>
  {message&&<p role="status" className="text-sm">{message}</p>}
 </section>;
}
