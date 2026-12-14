'use client';

import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import SufiWaveVisualizer from './SufiWaveVisualizer';
import {useWaveListening} from './useWaveListening';
import SufiWaveGlobalReach from '@/app/components/releases/SufiWaveGlobalReach';
import { PlatformCalligraphicSignature, PlatformHeartbeatStyles } from '@/app/components/ui/PlatformCalligraphicSignature';
import { HeroContributorInvite } from '@/app/components/home/HeroContributorInvite';
import { AudioLines, Play, Radio, CalendarDays, Search, Music2, Headphones, ArrowUpRight, Video, Clock3, ChevronLeft, ChevronRight, LockKeyhole, BookOpen, Globe2, Download, Share2, Copy } from 'lucide-react';

const languages = [{ key: 'urdu', label: 'Urdu' }, { key: 'roman_urdu', label: 'Roman Urdu' }, { key: 'hindi', label: 'Devanagari' }, { key: 'english', label: 'English' }] as const;
type LyricLanguage = typeof languages[number]['key'];
type PilotCue={start:number;end:number;text:Record<'ur'|'en-rom'|'hi'|'en',string>};
const pilotLanguage={urdu:'ur',roman_urdu:'en-rom',hindi:'hi',english:'en'} as const;
export type WaveTrack = { slug: string; title: string; artist: string; artwork: string; youtubeUrl?: string; shareEnabled?: boolean; published: string; duration: number; lyrics: Partial<Record<LyricLanguage, string[]>>; privatePilot?:boolean; audioUrl?:string; downloadUrl?:string; cues?:PilotCue[] };
const pageSize = 12;
const time = (s: number) => s > 0 ? Math.floor(Math.round(s) / 60) + ':' + String(Math.round(s) % 60).padStart(2, '0') : '—';

function WaveCover({className=''}:{className?:string}){
 return <div className={'relative shrink-0 overflow-hidden rounded-[6px] border border-[#D4AF77]/20 bg-[#0D1420] flex items-center justify-center '+className} aria-hidden="true"><AudioLines className="h-1/2 w-1/2 !text-[#D4AF77]"/></div>;
}

export default function SufiWaveCatalogue({ tracks: publishedTracks, loadFailed, initialTrack = '', sharedArrival = false, listeningView: initialListeningView = false }: { tracks: WaveTrack[]; loadFailed: boolean; initialTrack?: string; sharedArrival?: boolean; listeningView?:boolean }) {
  const params=useSearchParams();
  const listeningView=params?params.get("view")==="audio":initialListeningView;
  const listeningSlug=params?.get("track")||initialTrack;
  const [pilots,setPilots]=useState<WaveTrack[]>([]);
  const [pilotLoading,setPilotLoading]=useState(true);
  const [audioTime,setAudioTime]=useState(0);
  const [audioError,setAudioError]=useState(false);
  const [readySlug,setReadySlug]=useState("");
  const [downloading,setDownloading]=useState(false);
  const [downloadMessage,setDownloadMessage]=useState("");
  const [downloadLogin,setDownloadLogin]=useState(false);
  const audioRef=useRef<HTMLAudioElement>(null);
  const lyricsRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const controller=new AbortController();
    fetch('/api/admin/sufiwave/pilot?catalogue=1',{cache:'no-store',signal:controller.signal})
      .then(async r=>r.ok?await r.json():null)
      .then(data=>{
        if(!Array.isArray(data?.tracks)||controller.signal.aborted)return;
        const items:WaveTrack[]=data.tracks.flatMap((d:any)=>{
          if(d.privatePreview!==true||d.publicStreamingAuthorized!==false||typeof d.slug!=='string'||!Array.isArray(d.cues)||typeof d.audioUrl!=='string'||!d.audioUrl.startsWith('/api/admin/sufiwave/audio?draft='))return [];
          const lyrics:WaveTrack['lyrics']={};
          for(const l of languages)lyrics[l.key]=d.cues.map((c:PilotCue)=>c.text[pilotLanguage[l.key]]);
          return [{slug:d.slug,title:d.title,artist:'SufiPulse Studio USA',artwork:d.artwork||'',youtubeUrl:d.youtubeUrl||undefined,published:d.published||'',duration:d.duration,lyrics,shareEnabled:false,privatePilot:true,audioUrl:d.audioUrl,downloadUrl:typeof d.downloadUrl==="string"&&d.downloadUrl.startsWith("/api/admin/sufiwave/download?draft=")?d.downloadUrl:undefined,cues:d.cues}];
        });
        setPilots(items);
      }).catch(()=>{}).finally(()=>{if(!controller.signal.aborted)setPilotLoading(false)});
    return()=>controller.abort();
  },[]);
  const tracks=useMemo(()=>[...publishedTracks,...pilots.filter(p=>!publishedTracks.some(t=>t.slug===p.slug))],[pilots,publishedTracks]);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('latest');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(initialTrack);
  const [language, setLanguage] = useState<LyricLanguage>('urdu');
  const [expandedLyrics, setExpandedLyrics] = useState(false);
  const [shareOpen,setShareOpen]=useState(false);
  const [shareStatus,setShareStatus]=useState('');
  const arrivalRecorded=useRef(false);
  const sendDistributionEvent=(slug:string,event:'share_copy'|'share_native'|'shared_link_visit')=>{
    if(navigator.doNotTrack==='1'||(navigator as Navigator & {globalPrivacyControl?:boolean}).globalPrivacyControl||!globalThis.crypto?.randomUUID)return;
    void fetch('/api/public/sufiwave/distribution-events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:crypto.randomUUID(),slug,event}),keepalive:true}).catch(()=>{});
  };
  useEffect(()=>{
    if(!sharedArrival||arrivalRecorded.current||!tracks.some(t=>t.slug===initialTrack&&t.shareEnabled!==false))return;
    arrivalRecorded.current=true;
    sendDistributionEvent(initialTrack,'shared_link_visit');
  },[sharedArrival,initialTrack,tracks]);
  const shareUrl=(slug:string)=>{const u=new URL('/sufiwave',window.location.origin);u.searchParams.set('track',slug);u.searchParams.set('view','audio');u.searchParams.set('via','share');return u.toString();};
  const copyShare=async(t:WaveTrack)=>{try{await navigator.clipboard.writeText(shareUrl(t.slug));setShareStatus('Link copied');sendDistributionEvent(t.slug,'share_copy');}catch{setShareStatus('Copy the link manually.');}};
  const nativeShare=async(t:WaveTrack)=>{try{if(navigator.share){await navigator.share({title:t.title+' | SufiWave',url:shareUrl(t.slug)});setShareStatus('Share completed');sendDistributionEvent(t.slug,'share_native');}else{setShareOpen(true);}}catch(e){if(!(e instanceof Error&&e.name==='AbortError'))setShareStatus('Use Copy link instead.');}};

  const sorted = useMemo(() => [...tracks].sort((a,b) => sort === 'title' ? a.title.localeCompare(b.title) : (Date.parse(b.published) || 0) - (Date.parse(a.published) || 0)), [tracks,sort]);
  const featured = sorted[0];
  const current = tracks.find(t => t.slug === (listeningView?listeningSlug:selected)) || (listeningView?undefined:featured);
  useWaveListening(audioRef,current?.slug,Boolean(current?.audioUrl&&!current.privatePilot));
  const shareTrack = publishedTracks.find(t=>t.slug===current?.slug && t.shareEnabled!==false);
  const activeCue=current?.cues?.length?current.cues?.findIndex(c=>audioTime>=c.start&&audioTime<c.end)??-1:-1;
  useEffect(()=>{setAudioTime(0);setAudioError(false);setDownloadMessage("");setDownloadLogin(false)},[current?.slug]);
  const filtered = sorted.filter(t => (t.title + ' ' + t.artist).toLowerCase().includes(query.trim().toLowerCase()) && (filter === 'all' || Object.values(t.lyrics).some(lines => lines?.length)));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);
  const activeLanguage = current?.lyrics[language]?.length ? language : languages.find(l => current?.lyrics[l.key]?.length)?.key;
  const lyricLines = activeLanguage ? current?.lyrics[activeLanguage] || [] : [];
  // Scroll only the lyrics viewport, never the document or the sticky track card.
  useEffect(()=>{
    if(!current?.cues?.length||activeCue<0||expandedLyrics)return;
    const panel=lyricsRef.current;
    const line=panel?.querySelector<HTMLElement>('[aria-current="true"]');
    if(!panel||!line)return;
    const panelBox=panel.getBoundingClientRect(),lineBox=line.getBoundingClientRect();
    const target=panel.scrollTop+lineBox.top-panelBox.top-(panel.clientHeight-lineBox.height)/2;
    const top=Math.max(0,Math.min(target,panel.scrollHeight-panel.clientHeight));
    if(Math.abs(top-panel.scrollTop)>1){
      panel.scrollTo({top,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    }
  },[activeCue,activeLanguage,current?.slug,current?.cues,expandedLyrics]);
  const downloadTrack=async(t:WaveTrack)=>{
    if(!t.downloadUrl||downloading)return;
    setDownloading(true);setDownloadLogin(false);setDownloadMessage("Preparing MP3...");
    try{
      const response=await fetch(t.downloadUrl,{cache:"no-store"});
      if(response.status===401){setDownloadLogin(true);setDownloadMessage("Sign in or create an account to download this MP3.");return;}
      if(response.status===403||response.status===404){setDownloadMessage("This recording is not currently authorized for your download.");return;}
      if(response.status===429){setDownloadMessage("Too many requests. Please try again later.");return;}
      if(response.status===503){setDownloadMessage("Audio temporarily unavailable. Please try again.");return;}
      if(!response.ok||!response.headers.get("content-type")?.includes("audio/mpeg"))throw Error("Private export unavailable");
      const blob=await response.blob();
      const length=Number(response.headers.get("content-length"));
      if(!blob.size||(length>0&&blob.size!==length))throw Error("Incomplete MP3 download");
      const url=URL.createObjectURL(blob),a=document.createElement("a");
      a.href=url;a.download=t.slug+".mp3";document.body.appendChild(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),60000);
      setDownloadMessage("MP3 ready. Check your browser downloads.");
    }catch{setDownloadMessage("Unable to complete MP3 download. Please retry.");}
    finally{setDownloading(false);}
  };
  const choose = (t: WaveTrack) => {setDownloadMessage(""); if(t.slug!==current?.slug){audioRef.current?.pause();setAudioTime(0);setAudioError(false);setReadySlug("");} setSelected(t.slug); setExpandedLyrics(false); setShareOpen(false); setShareStatus(''); };

  const listeningHref=(slug:string)=>"/sufiwave?view=audio&track="+encodeURIComponent(slug);
  const navigateWave=(event:MouseEvent<HTMLAnchorElement>,href:string,slug?:string)=>{
    if(event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    if(slug&&slug!==current?.slug){audioRef.current?.pause();setAudioTime(0);setAudioError(false);setReadySlug("");}
    if(slug)setSelected(slug);
    window.history.pushState(null,"",href);
    if(slug)window.scrollTo({top:0,behavior:"instant"});
    else requestAnimationFrame(()=>document.getElementById("wave-catalogue")?.scrollIntoView({block:"start",behavior:"instant"}));
  };

  return <>
    <style>{`
      .sufiwave-audio-controls::-webkit-media-controls-enclosure,
      .sufiwave-audio-controls::-webkit-media-controls-panel { border-radius: 5px !important; }
    `}</style>
    {!listeningView&&<section className="hero-bleed relative flex min-h-[85vh] w-full flex-col justify-center overflow-hidden border-b border-[var(--color-border)] bg-[var(--color-midnight)] pb-16 md:min-h-[90vh] md:pb-24" aria-labelledby="sufiwave-title">
      <PlatformHeartbeatStyles />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <Image src="/banner8.png" alt="" fill priority sizes="100vw" quality={85} className="object-cover object-center scale-105" />
        <div className="absolute inset-0" style={{background:'linear-gradient(180deg,rgba(11,17,30,.82) 0%,rgba(11,17,30,.68) 48%,rgba(15,23,42,.96) 100%)'}}/>
        <div className="absolute inset-0" style={{background:'radial-gradient(ellipse at center,rgba(85,70,46,.15) 0%,rgba(11,17,30,.12) 55%,rgba(15,23,42,.70) 100%)'}} />
        <svg className="absolute inset-0 h-full w-full opacity-25" viewBox="0 0 1440 780" preserveAspectRatio="xMidYMid slice" fill="none">
          <defs>
            <radialGradient id="wave-hero-glow"><stop stopColor="#D4AF77" stopOpacity=".45"/><stop offset="1" stopColor="#D4AF77" stopOpacity="0"/></radialGradient>
            <linearGradient id="wave-hero-line"><stop stopColor="#D4AF77" stopOpacity="0"/><stop offset=".5" stopColor="#D4AF77"/><stop offset="1" stopColor="#D4AF77" stopOpacity="0"/></linearGradient>
          </defs>
          <ellipse cx="720" cy="320" rx="530" ry="360" fill="url(#wave-hero-glow)"/>
          {[88,132,176,220,264,308,352,396].map(r=><circle key={r} cx="720" cy="320" r={r} stroke="#D4AF77" strokeOpacity=".35" strokeWidth="1"/>)}
          {Array.from({length:121},(_,i)=>{const x=i*12;const envelope=Math.sin(Math.PI*i/120);const h=Number((8+envelope*(35+Math.abs(Math.sin(i*1.29)*Math.cos(i*.19))*260)).toFixed(2));const y=Number((320-h/2).toFixed(2));return <rect key={i} x={x} y={y} width="4" height={h} rx="2" fill="url(#wave-hero-line)" opacity=".8"/>;})}
          {[0,1,2].map(i=><path key={i} d={['M0 510 C240 310 440 690 720 490 S1200 290 1440 510','M0 545 C240 345 440 725 720 525 S1200 325 1440 545','M0 580 C240 380 440 760 720 560 S1200 360 1440 580'][i]} stroke="url(#wave-hero-line)" strokeWidth="1.3" opacity=".45"/>)}
        </svg>
        <div className="absolute inset-x-0 bottom-0 h-1/4" style={{background:'linear-gradient(transparent,#0F172A)'}}/>
      </div>
      <div className="relative z-10 mx-auto w-full max-w-5xl px-4 pt-20 text-center text-slate-100 sm:px-6 md:pt-32">
        <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[var(--color-gold)]/30 bg-[var(--color-midnight)]/80 px-4 py-1 shadow-lg shadow-[var(--color-gold)]/5 backdrop-blur-md">
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--color-gold)]" />
          <span className="text-[11px] font-semibold uppercase tracking-widest text-[var(--color-gold)] md:text-xs">
            Official Audio Platform · A SufiPulse USA Experience
          </span>
        </div>

        <h1 id="sufiwave-title" className="mb-2.5">
          <span className="flex flex-col items-center justify-center gap-1.5 md:flex-row md:items-baseline md:gap-4 lg:gap-5">
            <span className="font-serif text-5xl font-bold leading-tight tracking-tight text-[var(--color-text-primary)] drop-shadow-md sm:text-6xl md:text-6xl lg:text-7xl">
              SufiWave
            </span>
            <PlatformCalligraphicSignature variant="sur-se-rooh-tak" />
          </span>
          <span className="mt-3 block font-sans text-2xl font-medium leading-snug tracking-normal text-[var(--color-gold)] drop-shadow-md sm:text-3xl md:mt-3.5 md:text-4xl">
            Where Every Note Awakens the Soul
          </span>
        </h1>

        <p className="mb-3 font-serif text-lg italic tracking-wide text-[#E8C77D] drop-shadow sm:text-xl">
          Diwan-e-Saut · Music Beyond the Senses
        </p>

        <p className="mx-auto mb-3.5 max-w-3xl text-base font-light leading-[var(--leading-relaxed)] text-[var(--color-text-secondary)] drop-shadow sm:text-lg md:text-xl">
          Immerse yourself in original Sufi recordings, sacred Kalam, mystical poetry and contemporary soundscapes that speak to the heart and awaken the soul.
        </p>

        <p className="mx-auto mb-7 max-w-3xl text-xs leading-relaxed tracking-wide text-[var(--color-text-tertiary)] sm:text-sm">
          <Link href="/official-identity" className="transition-colors hover:text-[var(--color-gold)]">
            SufiPulse USA
          </Link>{' '}
          ·{' '}
          <Link href="/studio" className="transition-colors hover:text-[var(--color-gold)]">
            SufiPulse Studio USA
          </Link>{' '}
          · Managed by Dr. Kumar Foundation USA
        </p>

        {/* Four Compact, Equally Prominent Platform CTAs */}
        <div className="mx-auto mb-3.5 grid max-w-sm grid-cols-2 gap-2.5 sm:max-w-2xl sm:grid-cols-4 sm:gap-3">
          <a
            href="#wave-catalogue"
            className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent bg-[#B89958] px-4 py-2.5 text-sm font-semibold !text-[#101010] shadow-md transition-colors hover:bg-[#CEB477] hover:!text-[#101010] visited:!text-[#101010] focus-visible:!text-[#101010] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]"
          >
            <AudioLines size={16} aria-hidden="true" className="shrink-0" />
            Listen Now
          </a>
          <Link
            href="/releases"
            className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent bg-[#FF0000] px-4 py-2.5 text-sm font-semibold !text-white shadow-md transition-colors hover:bg-[#CC0000] hover:!text-white visited:!text-white focus-visible:!text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]"
          >
            <Play size={16} aria-hidden="true" className="shrink-0" />
            SufiTube
          </Link>
          <Link
            href="/sufi-fm"
            className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent bg-[#1D4ED8] px-4 py-2.5 text-sm font-semibold !text-white shadow-md transition-colors hover:bg-[#1E40AF] hover:!text-white visited:!text-white focus-visible:!text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]"
          >
            <Radio size={16} aria-hidden="true" className="shrink-0" />
            Sufi FM
          </Link>
          <Link
            href="/release-premieres"
            className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-white/10 bg-[#25354D] px-4 py-2.5 text-sm font-semibold !text-white shadow-md transition-colors hover:bg-[#344963] hover:!text-white visited:!text-white focus-visible:!text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F172A]"
          >
            <CalendarDays size={16} aria-hidden="true" className="shrink-0" />
            Premieres
          </Link>
        </div>

        {/* Secondary Contributor Invitation CTA */}
        <div className="mb-12 flex justify-center md:mb-14">
          <HeroContributorInvite />
        </div>

        <div className="grid grid-cols-2 gap-4 rounded-2xl border border-white/5 border-t-[var(--color-border-strong)] bg-[var(--color-midnight)]/60 p-6 shadow-2xl backdrop-blur-md md:grid-cols-4 md:gap-6">
          {[
            { icon: Music2, title: 'Original Recordings', description: 'Discover original Sufi compositions and contemporary musical expressions.' },
            { icon: BookOpen, title: 'Multilingual Lyrics', description: 'Explore Urdu, Roman Urdu, Devanagari and English lyrics.' },
            { icon: Headphones, title: 'On-Demand Listening', description: 'Choose your favourite recordings and listen at your own pace.' },
            { icon: Globe2, title: 'Global Listening', description: 'Experience Sufi poetry and music across borders and cultures.' },
          ].map(({ icon: Icon, title, description }) => (
            <div key={title} className="p-2 text-center">
              <Icon aria-hidden="true" className="mx-auto mb-2 h-6 w-6 text-[var(--color-gold)]" />
              <h2 className="mb-1 font-sans text-sm font-bold text-slate-100 md:text-base">{title}</h2>
              <p className="text-xs leading-snug text-slate-400">{description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>}
    <div className={listeningView?"mx-auto max-w-4xl px-4 py-8 sm:px-6 text-slate-100":"mx-auto max-w-[1400px] px-4 pb-12 sm:px-6 lg:px-8 text-slate-100"}>
    {listeningView&&<div className="flex flex-wrap items-center justify-between gap-3"><Link href="/sufiwave#wave-catalogue" onClick={e=>navigateWave(e,"/sufiwave#wave-catalogue")} className="inline-flex items-center gap-2 text-sm !text-[#D4AF77]"><ChevronLeft size={18}/> Back to SufiWave catalogue</Link><span className="text-xs uppercase tracking-widest text-[#D4AF77]">SufiWave | Audio listening</span></div>}

    {!listeningView&&featured && <section className="mt-6 flex flex-col gap-4 rounded-[8px] border border-white/10 bg-[#151D2B] p-4 sm:flex-row sm:items-center sm:p-6">
      <WaveCover className="aspect-square w-28 sm:w-36"/>
      <div className="min-w-0 flex-1">
        <p className="text-xs uppercase tracking-widest text-[#D4AF77]">{featured.privatePilot?'Private Studio rehearsal':'Catalogue spotlight'}</p>
        <h2 className="mt-2 text-2xl font-semibold break-words">{featured.title}</h2>
        <p className="mt-1 text-sm text-slate-300">{featured.artist} · SufiPulse USA</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <button onClick={() => choose(featured)} className="rounded-[6px] bg-[#D4AF77] px-4 py-2 text-sm font-semibold text-[#10141C]">View track</button>
          {featured.youtubeUrl && <a href={featured.youtubeUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-[6px] border border-white/15 px-4 py-2 text-sm">YouTube <ArrowUpRight size={15}/></a>}
        </div>
      </div>
    </section>}

    <div id="wave-catalogue" className={listeningView?"mt-5":"mt-8 grid scroll-mt-28 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(300px,360px)]"}>
      {!listeningView&&<section className="min-w-0 rounded-[8px] border border-white/10 bg-[#111926] p-4 sm:p-6" aria-labelledby="catalogue-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 id="catalogue-heading" className="text-xl font-semibold">Explore the catalogue</h2><span className="text-xs text-slate-400">{publishedTracks.length} published audio releases{pilots.length?(' | '+pilots.length+' private rehearsal'+(pilots.length===1?'':'s')):''}</span></div>
        <p className="mt-2 text-sm text-slate-400">Discover independently published audio recordings from SufiPulse Studio. A video is optional.</p>
        <div className="mt-5 grid min-w-0 grid-cols-1 items-center gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="relative h-12 min-w-0 w-full">
            <Search size={18} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-slate-400" />
            <input type="search" aria-label="Search tracks" value={query} onChange={e => {setQuery(e.target.value);setPage(1);}} placeholder="Search titles or vocalists" className="!m-0 !block !h-12 !min-h-0 !w-full !rounded-[6px] !border !border-white/15 !bg-[#0D1420] !py-0 !pl-10 !pr-3 !text-sm !leading-normal !text-slate-100 outline-none focus-visible:!border-[#D4AF77] focus-visible:ring-1 focus-visible:ring-[#D4AF77]" />
          </div>
          <select aria-label="Sort tracks" value={sort} onChange={e => {setSort(e.target.value);setPage(1);}} className="!m-0 !h-12 !min-h-0 w-full sm:!w-auto !rounded-[6px] !border !border-white/15 !bg-[#0D1420] !px-3 !py-0 !text-sm !leading-normal !text-slate-100 focus-visible:!border-[#D4AF77] focus-visible:ring-1 focus-visible:ring-[#D4AF77]"><option value="latest">Latest releases</option><option value="title">Title A-Z</option></select>
        </div>
        <div className="mt-4 flex gap-2" aria-label="Catalogue filters">{[{key:'all',label:'All audio releases'},{key:'lyrics',label:'With published lyrics'}].map(f => <button key={f.key} aria-pressed={filter===f.key} onClick={() => {setFilter(f.key);setPage(1);}} className={'rounded-[6px] px-3 py-2 text-xs font-semibold '+(filter===f.key?'bg-[#D4AF77] text-[#10141C]':'bg-[#222C3A] text-slate-200')}>{f.label}</button>)}</div>
        {loadFailed ? <p role="alert" className="mt-8 text-sm text-slate-300">The catalogue is temporarily unavailable.</p> : !visible.length ? <p className="mt-8 text-sm text-slate-300">{tracks.length ? 'No matching audio releases.' : 'No audio releases have been published yet.'}</p> : <ul className="mt-5 divide-y divide-white/10">
          {visible.map((t,i) => <li key={t.slug} className={'flex min-w-0 items-center gap-3 rounded-[6px] py-3 '+(current?.slug===t.slug?'bg-[#D4AF77]/10':'')}>
            <span className="hidden w-6 shrink-0 text-center text-xs text-slate-400 sm:block">{(page-1)*pageSize+i+1}</span>
            <button onClick={() => choose(t)} aria-pressed={current?.slug===t.slug} className="flex min-w-0 flex-1 items-center gap-3 rounded-[4px] text-left focus-visible:ring-2 focus-visible:ring-[#D4AF77]">
              <WaveCover className="h-12 w-12 sm:h-14 sm:w-14"/>
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{t.title}</span><span className="block truncate text-xs text-slate-400">{t.artist}{t.privatePilot?' | Private rehearsal':''}</span></span>
            </button>
            <span className="hidden shrink-0 text-xs tabular-nums text-slate-400 sm:block">{time(t.duration)}</span>
            <Link href={listeningHref(t.slug)} onClick={e=>navigateWave(e,listeningHref(t.slug),t.slug)} aria-label={"Open audio: "+t.title} title="Open dedicated audio listening page" className="inline-flex shrink-0 items-center gap-1 rounded-[6px] border border-[#D4AF77]/35 p-2 text-xs font-semibold !text-[#D4AF77] hover:bg-[#D4AF77]/10"><Headphones size={17}/><span className="hidden sm:inline">Open audio</span><ArrowUpRight size={13}/></Link>
            {t.youtubeUrl && <a href={t.youtubeUrl} target="_blank" rel="noopener noreferrer" aria-label={'Watch on YouTube: '+t.title} className="shrink-0 rounded-[4px] p-2 text-slate-300 hover:text-[#D4AF77]"><Video size={17} className="!text-[#FF0000] shrink-0" /></a>}
          </li>)}
        </ul>}
        {pages>1 && <div className="mt-5 flex items-center justify-between gap-2 text-sm"><button disabled={page===1} onClick={() => setPage(p=>p-1)} className="flex items-center gap-1 rounded-[6px] border border-white/15 p-2 disabled:opacity-30"><ChevronLeft size={17}/> Previous</button><span className="text-xs text-slate-400">{page} / {pages}</span><button disabled={page>=pages} onClick={() => setPage(p=>p+1)} className="flex items-center gap-1 rounded-[6px] border border-white/15 p-2 disabled:opacity-30">Next <ChevronRight size={17}/></button></div>}
      </section>}

      <aside className={'min-w-0 flex flex-col rounded-[8px] border border-white/10 bg-[#151D2B] p-5 '+(listeningView?'w-full sm:p-8':current?'self-start lg:sticky lg:top-28':'self-stretch')} aria-label="Selected track">
        <div className="flex items-center gap-2 text-sm font-medium text-[#D4AF77]"><Headphones size={19}/> {listeningView?"Now listening":"Selected track"}</div>
        {current ? <>
          <SufiWaveVisualizer key={current.slug} audioRef={audioRef} trackKey={current.slug}/>
          <h2 className="mt-5 text-xl font-semibold break-words">{current.title}</h2>
          <p className="mt-1 text-sm text-slate-400">{current.artist}</p>
          {!listeningView&&<Link href={listeningHref(current.slug)} onClick={e=>navigateWave(e,listeningHref(current.slug),current.slug)} className="mt-3 inline-flex items-center justify-center gap-2 rounded-[6px] border border-[#D4AF77]/40 px-3 py-2 text-sm !text-[#D4AF77]"><Headphones size={17}/> Open audio separately <ArrowUpRight size={15}/></Link>}
          {current.audioUrl?<div className="mt-4 rounded-[6px] border border-[#D4AF77]/30 bg-[#0D1420] p-3 text-xs text-slate-300"><p className="!m-0 font-medium !text-[#D4AF77]">{current.privatePilot?'Private Studio rehearsal':'SufiWave | Streaming audio'}</p><div className="relative mt-3 min-h-[54px]"><audio key={current.slug} ref={audioRef} src={current.audioUrl} controls preload="metadata" className={"sufiwave-audio-controls block w-full max-w-full rounded-[5px] overflow-hidden "+(readySlug===current.slug?"":"invisible pointer-events-none")} aria-label={current.title+" audio player"} onLoadedMetadata={()=>setReadySlug(current.slug)} onEmptied={()=>setReadySlug("")} onTimeUpdate={e=>setAudioTime(e.currentTarget.currentTime)} onSeeked={e=>setAudioTime(e.currentTarget.currentTime)} onError={()=>{setAudioError(true);setReadySlug("")}}/>{readySlug!==current.slug&&<div className="absolute inset-0 flex items-center justify-between gap-2 rounded-[5px] border border-white/10 bg-[#151D2B] px-3 text-xs text-slate-400" role="status"><span>{audioError?"Audio unavailable":"Preparing audio..."}</span><span className="tabular-nums">0:00 / {time(current.duration)}</span></div>}</div>{audioError&&<p role="alert" className="mt-2">Audio unavailable. Please reload and try again.</p>}{current.privatePilot && <p className="mt-2">Administrator preview and private MP3 export only.</p>}</div>:<div className="mt-4 rounded-[6px] border border-white/10 bg-[#0D1420] p-3 text-xs text-slate-300"><div className="flex items-center gap-2 font-medium"><LockKeyhole size={14}/> Audio not yet available</div><p className="mt-1">Studio audio playback is currently unavailable.</p></div>}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-x-2 gap-y-2 text-xs text-slate-400" aria-label="Audio distribution">
            <span className="inline-flex shrink-0 items-center gap-1"><Clock3 size={14}/> {time(current.duration)}</span>
            <button type="button" disabled={!current.downloadUrl||downloading} onClick={()=>void downloadTrack(current)} title={current.downloadUrl?"Download MP3 (sign-in required)":"Downloads require individual distribution approval"} className="!m-0 !inline-flex !w-auto !min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-[4px] border border-white/10 bg-[#222C3A] !px-2 !py-1 !text-xs !leading-normal text-slate-400 disabled:opacity-50"><Download size={13} className="!text-[#22C55E] shrink-0" /> {downloading?"Preparing...":current.downloadUrl?"MP3 Download":"MP3 unavailable"}</button>
            {shareTrack && <button type="button" aria-label="Share" title="Share" aria-expanded={shareOpen} onClick={()=>{setShareOpen(v=>!v);setShareStatus("")}} className="!m-0 !inline-flex !w-auto !min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-[4px] bg-[#222C3A] !px-2 !py-1 !text-xs !leading-normal text-slate-200"><Share2 size={14} className="!text-blue-400"/><span className="hidden sm:inline">Share</span></button>}
            {current.youtubeUrl && <a className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 !text-[#FF6464] rounded-md focus-visible:ring-2 focus-visible:ring-[#D4AF77]" aria-label="YouTube" href={current.youtubeUrl} target="_blank" rel="noopener noreferrer"><Video size={15} className="!text-[#FF0000] shrink-0" /> <span className="hidden sm:inline">YouTube</span></a>}
          </div>
          {!current.downloadUrl&&<p className="mt-2 text-xs text-slate-400">Streaming only. MP3 downloads are not yet authorized for this recording.</p>}
          {downloadMessage&&<p role="status" className="mt-2 text-xs text-slate-300">{downloadMessage} {downloadLogin&&<><Link href={"/login?returnTo="+encodeURIComponent(listeningHref(current.slug))} className="!text-[#D4AF77] underline">Sign in</Link>{" · "}<Link href={"/register?returnTo="+encodeURIComponent(listeningHref(current.slug))} className="!text-[#D4AF77] underline">Create account</Link></>}</p>}

          {shareOpen&&shareTrack&&<div className="mt-3 space-y-2 rounded-[6px] border border-white/10 bg-[#0D1420] p-3">
            <input aria-label="Share link" readOnly value={typeof window!=='undefined'?shareUrl(current.slug):''} className="!w-full !text-xs" onFocus={e=>e.target.select()}/>
            <div className="flex flex-wrap gap-2"><button type="button" onClick={()=>copyShare(shareTrack)} className="inline-flex items-center gap-1 rounded-[4px] border border-white/15 px-3 py-2 text-xs"><Copy size={14}/> Copy link</button><button type="button" onClick={()=>nativeShare(shareTrack)} className="inline-flex items-center gap-1 rounded-[4px] border border-white/15 px-3 py-2 text-xs"><Share2 size={14}/> Share via device</button></div>
            <p role="status" className="!m-0 text-xs text-slate-300">{shareStatus}</p>
          </div>}
          <section className="mt-5 border-t border-white/10 pt-5" aria-label="Track lyrics">
            <div className="flex items-center justify-between gap-2">
              <h3 className="!m-0 flex items-center gap-2 !text-lg font-semibold"><BookOpen size={18} className="text-[#D4AF77]" aria-hidden="true"/> Lyrics</h3>
              {lyricLines.length>0 && <button type="button" onClick={()=>setExpandedLyrics(v=>!v)} aria-expanded={expandedLyrics} aria-controls="wave-lyrics-text" className="rounded-[4px] border border-white/15 px-2.5 py-2 !text-xs !text-[#D4AF77] hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-[#D4AF77]">{expandedLyrics?'Collapse':'Expand'}</button>}
            </div>
            <div className="mt-4 grid grid-cols-[0.8fr_1.25fr_1.25fr_0.9fr] gap-1.5" role="group" aria-label="Lyric language">{languages.map(l=><button type="button" key={l.key} disabled={!current.lyrics[l.key]?.length} title={!current.lyrics[l.key]?.length?'Published lyrics unavailable':undefined} aria-pressed={activeLanguage===l.key} onClick={()=>setLanguage(l.key)} className={'!m-0 !min-h-[28px] min-w-0 whitespace-nowrap rounded-[4px] !px-1 !py-1 !text-[11px] font-medium !leading-normal focus-visible:ring-2 focus-visible:ring-[#D4AF77] '+(activeLanguage===l.key?'bg-[#D4AF77] !text-[#10141C]':'border border-white/10 bg-[#222C3A] !text-slate-200')+' disabled:cursor-not-allowed disabled:opacity-45'}>{l.label}</button>)}</div>
            {lyricLines.length>0 && <p className="!mb-0 mt-3 text-center !text-xs !text-slate-400">{current.cues?.length?(current.privatePilot?'Audio-relative synchronized lyrics | Private rehearsal':'Audio-relative synchronized lyrics'):'Published lyrics | Not synchronized'}</p>}
            <div ref={lyricsRef} id="wave-lyrics-text" key={current.slug+':'+activeLanguage} role="region" aria-label="Published lyric text" tabIndex={lyricLines.length?0:undefined} className={'mt-3 rounded-[6px] border border-white/5 bg-[#0D1420] px-4 py-5 text-center focus-visible:ring-2 focus-visible:ring-[#D4AF77] '+(expandedLyrics?'':'max-h-80 overflow-y-auto [scrollbar-width:thin] [scrollbar-color:#736344_#0D1420]')} dir={activeLanguage==='urdu'?'rtl':'ltr'} lang={activeLanguage==='urdu'?'ur':activeLanguage==='hindi'?'ur-Deva':activeLanguage==='roman_urdu'?'ur-Latn':'en'}>
              {!!current.cues?.length&&activeLanguage&&<p className="!mt-0 mb-4 rounded-[4px] border border-[#D4AF77]/30 p-2 !text-[#D4AF77] text-sm" aria-label="Current synchronized lyric">{activeCue>=0?lyricLines[activeCue]:'Instrumental / vocal pause'}</p>}{lyricLines.length ? <div className={'flex flex-col gap-3 '+(activeLanguage==='urdu'?'font-nastaliq':'')}>{lyricLines.map((line,i)=>current.cues?.length?<button key={i} onClick={()=>{const cue=current.cues?.[i];if(cue&&audioRef.current){audioRef.current.currentTime=cue.start;setAudioTime(cue.start)}}} aria-current={activeCue===i?'true':undefined} className={'w-full rounded-[4px] p-1 whitespace-pre-wrap break-words '+(activeCue===i?'bg-[#D4AF77]/15 !text-[#D4AF77]':'!text-slate-100')}>{line}</button>:<p key={i} className={'!m-0 whitespace-pre-wrap break-words !text-slate-100 '+(activeLanguage==='urdu'?'!text-base !leading-[2.2]':'!text-sm !leading-relaxed')}>{line}</p>)}</div> : <p className="!m-0 !text-sm !text-slate-400">Published lyrics are not available in this preview.</p>}
            </div>
          </section>
        </> : <div className="flex min-h-40 flex-1 flex-col items-center justify-center gap-3 py-8 text-center text-slate-400"><Music2 className="h-7 w-7" aria-hidden="true"/><p className="!m-0 text-sm">{listeningView?(pilotLoading?'Loading audio release...':'Audio release unavailable or administrator access required.'):'Select a release'}</p></div>}
      </aside>
    </div>

    {!listeningView&&<section className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#D4AF77]/20 bg-[#151D2B] p-4" aria-label="Audio player availability">
      <div className="flex min-w-0 items-center gap-3"><AudioLines className="shrink-0 text-[#D4AF77]"/><div className="min-w-0"><p className="truncate text-sm font-semibold">{current?.title || 'SufiWave'}</p><p className="text-xs text-slate-400">{current?.privatePilot?'SufiPulse Studio ? Private rehearsal':current?.audioUrl?'SufiWave | Streaming audio':'SufiPulse Studio | Audio access pending'}</p></div></div>
      {current?.youtubeUrl && <a href={current.youtubeUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-[6px] border border-red-500/50 bg-[#FF0000] hover:bg-[#CC0000] px-4 py-2 text-sm !text-white"><Video size={17} className="!text-white shrink-0" /> Watch on YouTube</a>}
    </section>}
    {!listeningView&&<SufiWaveGlobalReach />}
    </div>
  </>;
}
