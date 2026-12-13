"use client";
import {useState} from 'react';
const names:Record<string,string>={sufi_science_center:'Sufi Science Center USA',dr_kumar_foundation:'Dr. Kumar Foundation USA',interfaith_peace_bridge:'Interfaith Peace Bridge'};
export default function InstitutionalRecommendations({releaseId}:{releaseId:string}){
 const [data,setData]=useState<{suggestions:{key:string;matched:string[]}[]}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function inspect(){
  setBusy(true);setError('');
  try{const r=await fetch('/api/admin/distribution/institutional?releaseId='+encodeURIComponent(releaseId),{cache:'no-store'});if(!r.ok)throw Error('Recommendations unavailable.');setData(await r.json());}catch(e){setError(e instanceof Error?e.message:'Recommendations unavailable.')}finally{setBusy(false)}
 }
 return <details className="rounded border border-white/15 p-3 space-y-2"><summary className="cursor-pointer text-sm">Institutional thematic distribution</summary><p className="text-xs text-neutral-300">Suggestions only. Each destination needs an editorial decision and independent receiving-site verification. No audio or video copies.</p><button type="button" onClick={()=>void inspect()} disabled={busy} className="rounded border border-white/30 px-3 py-2 text-xs disabled:opacity-50">{busy?'Checking...':'Check thematic recommendations'}</button>{error&&<p role="alert" className="text-xs text-red-300">{error}</p>}{data?.suggestions.map(x=><div key={x.key} className="text-xs break-words"><b>{names[x.key]||x.key}</b><p>{x.matched.length?'Matched themes: '+x.matched.join(', '):'No structured theme match; editorial review needed.'}</p></div>)}</details>
}
