'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {Layout} from '@/app/components/layout/Layout';
import {PageContainer} from '@/app/components/layout/PageContainer';
import {useAuth} from '@/app/contexts/AuthContext';
type Platform='sufitube'|'sufiwave'|'sufi-fm';
const labels:Record<Platform,string>={sufitube:'SufiTube',sufiwave:'SufiWave','sufi-fm':'Sufi FM'};
const urls:Record<Platform,string>={sufitube:'video',sufiwave:'audio','sufi-fm':'radio'};
type Inbox={scopes:string[];unread:number;items:{id:string;platform:Platform;title:string;message:string;created_at:string;read_at:string|null}[]};
export default function UserPremiereAlerts(){
 const {user,loading}=useAuth();const [data,setData]=useState<Inbox|null>(null),[busy,setBusy]=useState(false),[status,setStatus]=useState('');
 useEffect(()=>{if(!user?.is_verified){setData(null);return;}let active=true;fetch('/api/user/premiere-alerts',{cache:'no-store'}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error||'Unable to load alerts');if(active)setData(d);}).catch(e=>{if(active)setStatus(e.message);});return()=>{active=false};},[user?.id,user?.is_verified]);
 async function act(action:string,id?:string){
  setBusy(true);setStatus('');try{const r=await fetch('/api/user/premiere-alerts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...(id?{id}:{})})});const d=await r.json();if(!r.ok)throw Error(d.error||'Action failed');setData(d);if(action!=='read')setStatus(action==='subscribe'?'Subscribed to all three platforms.':'Platform alerts unsubscribed. Previous messages remain available.');}catch(e){setStatus(e instanceof Error?e.message:'Action failed');}finally{setBusy(false);}
 }
 return <Layout><PageContainer><main className="mx-auto min-h-[60vh] max-w-3xl space-y-6 py-12">
  <div><Link href="/user/profile" className="text-sm text-[#E8C77D]">Back to My Account</Link><h1 className="mt-3 text-3xl font-bold text-white">My Premiere Alerts</h1><p className="mt-2 text-slate-400">SufiTube, SufiWave and Sufi FM announcements and subscription preferences.</p></div>
  {status&&<p role="status" className="rounded-lg border border-white/10 p-3 text-sm text-slate-200">{status}</p>}
  {loading?<p>Loading...</p>:!user?<Link href="/login" className="text-[#E8C77D]">Sign in to view your alerts</Link>:!user.is_verified?<p>Verify your account email to access your private premiere alert inbox.</p>:data?<>
   <section className="rounded-xl border border-white/10 bg-[#111927] p-5 space-y-3"><h2 className="text-xl font-semibold text-white">Subscription</h2><p className="text-sm text-slate-300">Account email: {user.email}</p><p className="text-sm text-slate-300">Status: {data.scopes.includes('all')?'All three platforms subscribed':data.scopes.length?'Subscribed to '+data.scopes.map(s=>labels[s as Platform]||s).join(', '):'Not subscribed'}</p><div className="flex flex-wrap gap-3">{!data.scopes.includes('all')&&<button disabled={busy} onClick={()=>void act('subscribe')} className="rounded-lg bg-[#E8C77D] px-4 py-3 text-sm font-bold !text-[#101010] disabled:opacity-50">Subscribe to all premiere alerts</button>}{data.scopes.length>0&&<button disabled={busy} onClick={()=>{if(window.confirm('Unsubscribe from all platform premiere alerts?'))void act('unsubscribe');}} className="rounded-lg border border-white/20 px-4 py-3 text-sm text-white disabled:opacity-50">Unsubscribe</button>}</div><p className="text-xs text-slate-400">Changes apply to platform alerts, not separately requested individual-release notifications.</p></section>
   <section className="space-y-3"><h2 className="text-xl font-semibold text-white">Inbox ({data.unread} unread)</h2>{data.items.length===0&&<p className="text-slate-400">No premiere announcements in your inbox yet.</p>}{data.items.map(n=><article key={n.id} className="rounded-xl border border-white/10 bg-[#111927] p-5 space-y-3"><p className="text-xs text-[#E8C77D]">{labels[n.platform]} | {new Date(n.created_at).toLocaleString()} | {n.read_at?'Read':'New'}</p><h3 className="text-lg font-semibold text-white">{n.title}</h3><p className="whitespace-pre-wrap break-words text-sm text-slate-300">{n.message}</p><div className="flex flex-wrap items-center gap-4"><Link href={'/release-premieres?category='+urls[n.platform]+'#premieres-content'} className="text-sm text-[#E8C77D] underline">Open Premiere Room</Link>{!n.read_at&&<button disabled={busy} onClick={()=>void act('read',n.id)} className="text-sm text-white underline">Mark as read</button>}</div></article>)}</section>
   <Link href="/user/inquiries" className="text-sm text-[#E8C77D] underline">Questions? Contact the SufiPulse team through Inquiries & Messages.</Link>
  </>:<p className="text-slate-400">Unable to display alerts yet.</p>}
 </main></PageContainer></Layout>;
}
