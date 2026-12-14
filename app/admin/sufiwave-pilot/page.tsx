'use client';
import {useEffect,useState,useCallback} from 'react';
import DashboardLayout from '@/app/components/layout/DashboardLayout';
import TemporaryStreamAudioPlayer,{type TemporaryAudioPlayerAdapter} from '@/app/components/release/TemporaryStreamAudioPlayer';
type Lang='ur'|'en-rom'|'hi'|'en';
type Cue={start:number;end:number;text:Record<Lang,string>};
type Pilot={title:string;duration:number;cues:Cue[];wordCount:number;audioUrl:string;privatePreview:true;publicStreamingAuthorized:false};
const languages:{key:Lang;label:string}[]=[{key:'ur',label:'Urdu'},{key:'en-rom',label:'Roman Urdu'},{key:'hi',label:'Devanagari'},{key:'en',label:'English'}];
export default function SufiWavePilot(){
 const [data,setData]=useState<Pilot|null>(null),[error,setError]=useState(''),[adapter,setAdapter]=useState<TemporaryAudioPlayerAdapter|null>(null),[time,setTime]=useState(0),[language,setLanguage]=useState<Lang>('ur');
 const ready=useCallback((a:TemporaryAudioPlayerAdapter)=>setAdapter(a),[]);
 useEffect(()=>{let active=true;fetch('/api/admin/sufiwave/pilot',{cache:'no-store'}).then(async r=>{if(!r.ok)throw Error('Administrator access or approved pilot required');return r.json()}).then(d=>{if(active)setData(d)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[]);
 useEffect(()=>{if(!adapter)return;const timer=setInterval(()=>setTime(adapter.getCurrentTime()),100);return()=>clearInterval(timer)},[adapter]);
 const cue=data?.cues.find(c=>time>=c.start&&time<c.end);
 return <DashboardLayout><div className="max-w-5xl mx-auto p-4 md:p-8 space-y-4"><h1 className="text-2xl font-bold">SufiWave | Private Studio Pilot</h1><p className="text-sm">Noor Ka Tarjuman. Internal technical rehearsal only. Public streaming and downloads remain disabled. Existing master WAV and approved audio-relative Studio timing are reused without creating another audio file.</p>
 {error&&<p role="alert">{error}</p>}{!data&&!error&&<p>Verifying approved master and timeline?</p>}
 {data&&<><p className="text-sm">{data.cues.length} vocal lines ? {data.wordCount} timed words ? {data.duration} seconds</p><TemporaryStreamAudioPlayer title={data.title} audioUrl={data.audioUrl} onReady={ready}/>
 <section className="rounded-xl border border-[var(--dash-border)] p-4 space-y-3"><h2 className="font-bold">Synchronized lyrics</h2><div className="flex flex-wrap gap-2">{languages.map(l=><button key={l.key} aria-pressed={language===l.key} onClick={()=>setLanguage(l.key)} className={'rounded-lg border px-3 py-2 text-sm '+(language===l.key?'bg-amber-400 !text-black':'')}>{l.label}</button>)}</div><div className="min-h-24 text-center p-4 rounded-lg bg-[#0D1420] !text-white" aria-label="Current lyric" lang={language==='hi'?'ur-Deva':language==='en-rom'?'ur-Latn':language} dir={language==='ur'?'rtl':'ltr'}>{cue?.text[language]||'Instrumental / vocal pause'}</div><div className="max-h-64 overflow-y-auto space-y-1">{data.cues.map((c,i)=><button key={i} onClick={()=>{adapter?.seekTo(c.start);setTime(c.start)}} dir={language==='ur'?'rtl':'ltr'} className={'block w-full text-start rounded p-2 text-sm '+(c===cue?'bg-amber-400/20':'')}><span className="text-xs opacity-70 me-2">{Math.floor(c.start/60)}:{String(Math.floor(c.start%60)).padStart(2,'0')}</span>{c.text[language]}</button>)}</div></section></>}
 </div></DashboardLayout>;
}
