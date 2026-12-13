'use client';
import {useState,useEffect,useRef} from 'react';
type Plan={code:string;message:string;retry:boolean;revision:number;stage:string|null};
export function StudioRecoveryPanel({draftId,onRefresh}:{draftId:string;onRefresh:()=>void}){
 const [plan,setPlan]=useState<Plan|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const seq=useRef(0);
 const url='/api/admin/pipeline/drafts/'+encodeURIComponent(draftId)+'/recovery';
 async function assess(){const n=++seq.current;setBusy(true);setNotice('');try{const r=await fetch(url,{cache:'no-store'});const p=await r.json();if(n!==seq.current)return;if(!r.ok)throw Error('Assessment unavailable');setPlan(p);}catch{if(n===seq.current){setPlan(null);setNotice('Assessment unavailable. Refresh and try again.');}}finally{if(n===seq.current)setBusy(false);}}
 useEffect(()=>{setPlan(null);void assess();return()=>{seq.current++;};},[draftId]);
 async function retry(){if(!plan?.retry||busy)return;const n=++seq.current;setBusy(true);setNotice('');try{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:plan.revision,confirm:true})});const p=await r.json();if(n!==seq.current)return;setPlan(null);setNotice(r.ok?'Recovery request accepted. Check production progress.':p.error||'Retry blocked. Check the recovery assessment again.');onRefresh();}catch{if(n===seq.current){setPlan(null);setNotice('Request outcome uncertain. Check recovery before retrying.');}}finally{if(n===seq.current)setBusy(false);}}
 return <section className="rounded-xl border border-white/15 bg-neutral-900 p-3 space-y-2 text-white" aria-label="Production recovery">
 <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold">Production recovery</h4><button type="button" disabled={busy} onClick={()=>void assess()} className="rounded border border-white/30 px-3 py-2 text-xs disabled:opacity-50">Check recovery</button></div>
 {plan&&<><p className="text-xs text-white/80">{plan.message}</p><p className="text-xs text-white/60 break-words">{plan.code}{plan.stage?' / '+plan.stage:''}</p>{plan.retry&&<button type="button" disabled={busy} onClick={()=>void retry()} className="rounded bg-amber-400 px-3 py-2 text-xs font-semibold text-black disabled:opacity-50">Resume from checkpoint</button>}</>}
 {notice&&<p role="status" className="text-xs text-amber-200">{notice}</p>}{busy&&<p role="status" className="text-xs text-white/70">Checking production state...</p>}
 </section>;
}
