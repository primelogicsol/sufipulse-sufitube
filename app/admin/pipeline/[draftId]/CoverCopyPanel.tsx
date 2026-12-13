"use client";
import {useEffect,useState} from 'react';
import type {CoverCopy} from '@/lib/distribution-cover-copy';
type Data={title:string;artworkSha256:string;copy:CoverCopy|null;version:string;stale:boolean};
export function CoverCopyPanel({draftId,revision}:{draftId:string;revision:string}){
 const [data,setData]=useState<Data|null>(null),[fields,setFields]=useState({urduHeadline:'',englishHook:'',englishSubheading:''}),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const url='/api/admin/pipeline/drafts/'+encodeURIComponent(draftId)+'/cover-copy';
 useEffect(()=>{let active=true;setData(null);setMessage('');fetch(url,{cache:'no-store'}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);if(active){setData(d);setFields({urduHeadline:d.copy?.urduHeadline||'',englishHook:d.copy?.englishHook||'',englishSubheading:d.copy?.englishSubheading||''});}}).catch(e=>{if(active)setMessage(e.message||'Cover information unavailable');});return()=>{active=false;};},[url,revision]);
 async function save(){if(!data||busy)return;setBusy(true);setMessage('');try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:data.version,confirmExactCoverCopy:true,copy:{title:data.title,artworkSha256:data.artworkSha256,...fields}})});const d=await r.json();if(!r.ok)throw Error(d.error);setData(d);setMessage('Exact cover wording saved. All social cover sizes can reuse it automatically.');}catch(e){setMessage(e instanceof Error?e.message:'Save failed');}finally{setBusy(false);}}
 return <div className="space-y-2 rounded-lg border border-white/10 p-3 text-xs text-white">
  <h5 className="font-semibold">Responsive social cover wording</h5>
  <p className="text-white/70">Keep the exact text from the approved original cover. This metadata is reused automatically for all social sizes. No new artwork is published here.</p>
  {data?<><p className={data.copy?'text-emerald-300':'text-amber-200'}>{data.copy?'Cover wording linked to current image.':data.stale?'Cover changed: exact wording must be confirmed again.':'Flattened image has no structured headlines yet.'}</p>
  {([{key:'urduHeadline',label:'Urdu headline',max:180,dir:'rtl'},{key:'englishHook',label:'English headline',max:180,dir:'ltr'},{key:'englishSubheading',label:'English subheading',max:240,dir:'ltr'}] as const).map(x=><label key={x.key} className="block space-y-1">{x.label}<input dir={x.dir} maxLength={x.max} value={fields[x.key]} onChange={e=>setFields(f=>({...f,[x.key]:e.target.value}))} className="block w-full min-w-0 rounded border border-white/20 bg-black/40 p-2" /></label>)}
  <button type="button" disabled={busy||Object.values(fields).some(v=>!v.trim())} onClick={()=>void save()} className="rounded border border-amber-500/40 px-3 py-2 text-amber-200 disabled:opacity-50">{busy?'Saving...':'Confirm exact cover wording'}</button></>:null}
  {message&&<p role="status" className="break-words text-white/80">{message}</p>}
 </div>;
}