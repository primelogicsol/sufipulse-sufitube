'use client';
import {useEffect,useRef,useState} from 'react';
import {usePathname} from 'next/navigation';
import {Play,Pause,Volume2,VolumeX,X,Headphones} from 'lucide-react';
import {FOREGROUND_EVENT, foregroundActive} from './foreground';

type Settings={enabled:boolean;volume:number;version:string|null};
const PREF='sufipulse-atmosphere-pref', DONE='sufipulse-atmosphere-done', SUSPENDED='sufipulse-atmosphere-suspended';
const get=(key:string,session=false)=>{try{return (session?sessionStorage:localStorage).getItem(key)}catch{return null}};
const put=(key:string,value:string,session=false)=>{try{(session?sessionStorage:localStorage).setItem(key,value)}catch{}};
const excluded=(p:string)=>/^\/(admin|user|login|register|forgot-password|reset-password|verify-email|applications|inquiries|contact|support|adopt-song|adoption-success|adoption-cancel|my-adoptions|unsubscribe|collaboration)(\/|$)/.test(p);
export default function Atmosphere(){
 const pathname=usePathname()||'/';
 const allowed=!excluded(pathname);
 const ref=useRef<HTMLAudioElement>(null);
 const [settings,setSettings]=useState<Settings|null>(null);
 const [closed,setClosed]=useState(false);
 const [muted,setMuted]=useState(false);
 const [playing,setPlaying]=useState(false);
 const [volume,setVolume]=useState(20);
 const [volumeOpen,setVolumeOpen]=useState(false);
 const [status,setStatus]=useState('Preparing background audio');
 const [autoplayBlocked,setAutoplayBlocked]=useState(false);
 const [done,setDone]=useState(false);
 const tried=useRef(false);
 const lastSaved=useRef(0);
 function savePosition(){const a=ref.current;if(a&&settings?.version&&a.currentTime>0)put('sufipulse-atmosphere-position:'+settings.version,String(a.currentTime),true);}
 const generation=useRef(0);
 function pause(reason:string){generation.current++;savePosition();ref.current?.pause();setPlaying(false);setStatus(reason);}
 function unload(reason:string){pause(reason);const a=ref.current;if(a?.hasAttribute('src')){a.removeAttribute('src');a.load();}}
 async function start(explicit=true){
  const a=ref.current;if(!a||!settings?.enabled||!settings.version||!allowed||(!explicit&&done)||closed)return;
  if(foregroundActive()){setStatus('Pause the current release first');return;}
  if(explicit){
   tried.current=true;put(PREF,'on');put(SUSPENDED,'0',true);
   if(done){put(DONE,'0',true);put('sufipulse-atmosphere-position:'+settings.version,'0',true);lastSaved.current=0;setDone(false);a.currentTime=0;}
  }
  setAutoplayBlocked(false);
  const attempt=++generation.current;
  if(a.error){a.removeAttribute('src');a.load();}
  if(!a.hasAttribute('src')) {
   a.src='/api/public/atmosphere?v='+encodeURIComponent(settings.version);
   const saved=Number(get('sufipulse-atmosphere-position:'+settings.version,true)||0);
   if(Number.isFinite(saved)&&saved>0){try{a.currentTime=saved;}catch{}}
  }
  a.volume=volume/100;a.muted=muted;
  try{await a.play();if(attempt!==generation.current)return;if(foregroundActive()||!allowed){a.pause();return;}setPlaying(true);setStatus('Background audio playing');}
  catch(error){if(attempt===generation.current){setPlaying(false);if(!explicit&&(error as {name?:string})?.name==='NotAllowedError'){a.removeAttribute('src');a.load();setAutoplayBlocked(true);setStatus('Starts on your first tap');}else{setStatus('Press play to listen');}}}
 }
 useEffect(()=>{
  if(!allowed||settings)return;
  const controller=new AbortController();
  const id=window.setTimeout(()=>{
   fetch('/api/public/atmosphere',{signal:controller.signal,cache:'no-store'}).then(r=>r.ok?r.json():null).then((s:Settings|null)=>{
    if(!s)return;setSettings(s);setClosed(get(PREF)==='closed');setMuted(get('sufipulse-atmosphere-muted')==='1');setDone(get(DONE,true)==='1');const stored=get('sufipulse-atmosphere-volume');setVolume(stored!==null&&Number.isFinite(Number(stored))?Math.max(0,Math.min(100,Number(stored))):s.volume);
   }).catch(()=>{});
  },800);
  return()=>{clearTimeout(id);controller.abort()};
 },[allowed,settings]);
 useEffect(()=>{
  if(!allowed){if(ref.current?.hasAttribute('src')){put(SUSPENDED,'1',true);unload('Paused');}return;}
  const foregroundPause=()=>{put(SUSPENDED,'1',true);setAutoplayBlocked(false);pause('Paused for your selected media');};
  const onPlay=(e:Event)=>{const m=e.target;if(m instanceof HTMLMediaElement&&m!==ref.current)foregroundPause();};
  const onForeground=(e:Event)=>{if((e as CustomEvent).detail===true)foregroundPause();};
  const onBlur=()=>{if(document.activeElement instanceof HTMLIFrameElement&&/youtube(?:-nocookie)?\.com\/embed\//i.test(document.activeElement.src))foregroundPause();};
  document.addEventListener('play',onPlay,true);window.addEventListener(FOREGROUND_EVENT,onForeground);window.addEventListener('blur',onBlur);
  return()=>{document.removeEventListener('play',onPlay,true);window.removeEventListener(FOREGROUND_EVENT,onForeground);window.removeEventListener('blur',onBlur)};
 },[allowed,settings]);
 useEffect(()=>{window.addEventListener('pagehide',savePosition);return()=>window.removeEventListener('pagehide',savePosition);},[settings]);
 useEffect(()=>{if(!allowed||!settings?.enabled||closed||done||tried.current)return;tried.current=true;const pref=get(PREF);if(pref!=='off'&&pref!=='closed'&&get(SUSPENDED,true)!=='1')void start(false);else setStatus(pref==='off'?'Paused by your preference':'Background audio paused');},[settings,allowed,closed,done]);
 // A blocked autoplay attempt may be retried on an ordinary, trusted page interaction.
 // Do not treat clicks on controls, media or navigation as permission to start competing audio.
 useEffect(()=>{if(!autoplayBlocked||!allowed||closed||done)return;
  const retry=(event:MouseEvent)=>{if(!event.isTrusted||!(event.target instanceof Element)||event.target.closest('button,input,select,textarea,label,iframe,audio,video,[role="button"],[contenteditable],#listening-room,[data-atmosphere-player]'))return;
   const link=event.target.closest('a');if(link){const href=link.getAttribute('href')||'';if(!href.startsWith('/')||href.startsWith('//')||/^\/(release-detail|releases|release-premieres|sufiwave|sufitube|sufi-fm|admin|user)(\/|\?|#|$)/.test(href)||excluded(href))return;}
   const pref=get(PREF);if(pref==='off'||pref==='closed'||get(SUSPENDED,true)==='1'||foregroundActive())return;
   void start(false);
  };
  document.addEventListener('click',retry);return()=>document.removeEventListener('click',retry);
 },[autoplayBlocked,allowed,closed,done,settings,volume,muted]);
 useEffect(()=>{if(ref.current){ref.current.volume=volume/100;ref.current.muted=muted;}},[volume,muted]);
 if(!settings?.enabled)return null;
 const button='!m-0 !min-h-0 !w-auto rounded-full border border-white/15 p-2 !text-[#E8C77D] hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white';
 return <div hidden={!allowed} className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-3 z-40 max-w-[calc(100vw-1.5rem)] sm:right-5" aria-label="SufiPulse Dil Se Dil Tak" data-atmosphere-player="">
  <audio ref={ref} data-atmosphere="" preload="none" onTimeUpdate={()=>{const t=ref.current?.currentTime||0;if(Math.abs(t-lastSaved.current)>=5){lastSaved.current=t;savePosition();}}} onPlaying={()=>{if(foregroundActive()){pause('Paused for your selected media');return;}setPlaying(true);}} onPause={()=>setPlaying(false)} onEnded={()=>{put(DONE,'1',true);setDone(true);unload('Soundtrack complete. Replay anytime.');if(settings.version)put('sufipulse-atmosphere-position:'+settings.version,'0',true);lastSaved.current=0;}} onError={()=>{if(ref.current?.hasAttribute('src')){setPlaying(false);setStatus('Audio unavailable. Press play to retry');}}}/>
  {closed?<button type="button" className="!m-0 !min-h-0 !w-auto rounded-full border border-[#E8C77D]/50 bg-[#0B111E] !p-3 !text-[#E8C77D] shadow-lg" aria-label="Reopen SufiPulse Dil Se Dil Tak" onClick={()=>{setClosed(false);put(PREF,'off');setStatus('Background audio paused');}}><Headphones size={20}/></button>:
  <section className="w-[350px] max-w-full rounded-xl border border-[#E8C77D]/40 bg-[#0B111E] p-2 text-white shadow-xl">
   <div className="flex items-center gap-1.5 sm:gap-2">
    <button type="button" className="!m-0 !min-h-0 !w-auto rounded-full bg-[#E8C77D] !p-2.5 sm:!p-3 !text-[#0B111E]" aria-label={playing?'Pause background audio':done?'Replay background audio':'Play background audio'} onClick={()=>{if(playing){put(PREF,'off');setAutoplayBlocked(false);pause('Paused');}else void start();}}>{playing?<Pause size={18}/>:<Play size={18}/>}</button>
    <div className="min-w-0 flex-1"><p className="!m-0 whitespace-nowrap text-[12px] sm:text-[13px] font-semibold !text-[#E8C77D]">SufiPulse | Dil Se Dil Tak</p><div className="flex flex-wrap items-center gap-x-2"><p role="status" className="!m-0 text-[10px] leading-tight !text-slate-300">{done?'Soundtrack complete. Replay anytime.':muted&&playing?'Background audio muted':status}</p><button type="button" aria-label="Adjust background audio volume" aria-expanded={volumeOpen} aria-controls="atmosphere-volume" onClick={()=>setVolumeOpen(!volumeOpen)} className="!m-0 !min-h-0 !w-auto !p-0 text-[10px] leading-tight !text-[#E8C77D] underline-offset-2 hover:underline">{volume}%</button></div></div>
    <button type="button" className={button} aria-label={muted?'Unmute background audio':'Mute background audio'} onClick={()=>{setMuted(!muted);put('sufipulse-atmosphere-muted',muted?'0':'1');}}>{muted?<VolumeX size={16}/>:<Volume2 size={16}/>}</button>
    <button type="button" className={button} aria-label="Close background audio" onClick={()=>{put(PREF,'closed');setAutoplayBlocked(false);setVolumeOpen(false);unload('Closed');setClosed(true);}}><X size={16}/></button>
   </div>
   {volumeOpen&&<div id="atmosphere-volume" role="group" aria-label="Volume adjustment" className="mt-2 border-t border-white/10 pt-2 text-[11px] text-slate-300" style={{display:"grid",gridTemplateColumns:"auto minmax(0,1fr) 36px",alignItems:"center",columnGap:"12px"}}><span className="!m-0 whitespace-nowrap !text-[11px] !leading-none">Volume</span><input aria-label="Background audio volume" className="!m-0 !p-0 !h-5 !w-full min-w-0 self-center accent-[#E8C77D]" type="range" min={0} max={100} value={volume} onChange={e=>{setVolume(Number(e.target.value));put('sufipulse-atmosphere-volume',e.target.value);}}/><span className="!m-0 whitespace-nowrap text-right tabular-nums !text-[11px] !leading-none">{volume}%</span></div>}
  </section>}
 </div>;
}
