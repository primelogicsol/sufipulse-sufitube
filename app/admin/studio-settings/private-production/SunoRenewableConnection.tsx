'use client';
import {useEffect,useRef,useState} from 'react';
const api='/api/admin/studio-settings/private-production/suno';
type Status={connected:boolean;refreshSupported:boolean;secureStorageReady:boolean;authorizationExpired:boolean;reconnectRequired?:boolean};
export default function SunoRenewableConnection(){
 const [status,setStatus]=useState<Status|null>(null),[busy,setBusy]=useState(false),[song,setSong]=useState('https://suno.com/song/b1e0216a-50b2-4a41-b6c1-461421b51953'),[message,setMessage]=useState('');
 async function refresh(){try{const r=await fetch(api,{cache:'no-store'});if(r.ok)setStatus(await r.json());}catch{}}
 const resumed=useRef(false);
 useEffect(()=>{
  void refresh();
  const result=new URLSearchParams(location.search).get('suno');
  if(result==='resume'&&!resumed.current){
   resumed.current=true;setBusy(true);setMessage('Completing Suno authorization...');
   void (async()=>{try{
    const r=await fetch(api,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'complete'})});const d=await r.json();
    if(!r.ok)throw Error(r.status===401?'Sign in as administrator, then connect Suno again.':d.error||'Authorization failed');
    setMessage('Suno account connected. Test the renewable audio source.');await refresh();
   }catch(e){setMessage(e instanceof Error?e.message:'Authorization failed. Connect again.');}
   finally{setBusy(false);const u=new URL(location.href);u.searchParams.delete('suno');history.replaceState(null,'',u.pathname+u.search+u.hash);}})();
  }else if(result==='failed')setMessage('Authorization not completed. Connect again.');
 },[]);
 async function act(action:string){setBusy(true);setMessage('');try{const r=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,song})});const d=await r.json();if(!r.ok)throw Error(d.error||'Connection unavailable');if(action==='connect'){location.assign(d.authorizationUrl);return;}setMessage(action==='probe'?'Passed: two HTTP byte ranges, verified MP3 signature, no audio stored.':'Local authorization cleared.');await refresh();}catch(e){setMessage(e instanceof Error?e.message:'Connection unavailable');}finally{setBusy(false);}}
 return <section className="space-y-3 rounded-lg border border-amber-400/25 bg-[#111] p-5"><h2 className="font-semibold text-amber-300">Suno | Renewable Audio Source</h2><p className="text-sm text-white/70">Official account authorization for temporary audio retrieval. Phase 11-E: no permanent audio or video storage. Does not authorize public redistribution.</p><p className="text-sm" role="status">{!status?'Checking connection...':status.reconnectRequired?'Reconnect required | Suno requires profile:read permission':status.connected?'Connected | Automatic token renewal available':'Not connected | One-time Suno authorization required'}</p><div className="flex flex-wrap gap-2"><button type="button" disabled={busy||!status?.secureStorageReady} onClick={()=>void act('connect')} className="rounded-md bg-amber-400 px-3 py-2 text-sm font-medium text-black disabled:opacity-50">{status?.connected||status?.reconnectRequired?'Reconnect Suno':'Connect Suno'}</button>{status?.connected&&<button type="button" disabled={busy} onClick={()=>{if(confirm('Clear the local Suno connection?'))void act('disconnect')}} className="rounded-md border border-white/20 px-3 py-2 text-sm">Disconnect</button>}</div><label className="block text-sm">Test original song<input value={song} onChange={e=>setSong(e.target.value)} className="mt-1 w-full rounded-md border border-white/20 bg-black/30 px-3 py-2 text-sm" /></label><button type="button" disabled={busy||!status?.connected||!song.trim()} onClick={()=>void act('probe')} className="rounded-md border border-amber-400/40 px-3 py-2 text-sm text-amber-300 disabled:opacity-50">{busy?'Working...':'Test storage-free audio'}</button>{message&&<p role="status" className="text-sm text-white/80">{message}</p>}<p className="text-xs text-white/50">No automatic credit spending. Expiring media URLs stay server-side and in memory only.</p></section>;
}
