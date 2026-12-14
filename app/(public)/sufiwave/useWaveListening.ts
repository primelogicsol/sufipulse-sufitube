'use client';
import {useEffect,type RefObject} from 'react';
export function useWaveListening(audioRef:RefObject<HTMLAudioElement|null>,slug:string|undefined,publicTrack:boolean){
 useEffect(()=>{
 const element=audioRef.current;if(!element||!slug||!publicTrack||navigator.doNotTrack==='1'||(navigator as Navigator&{globalPrivacyControl?:boolean}).globalPrivacyControl)return;
 const audio:HTMLAudioElement=element;
 let token='',starting=false,disposed=false,disabled=false,total=0,lastTime=audio.currentTime,lastWall=performance.now(),lastSent=0,playing=false,finished=false;
 const api='/api/public/sufiwave/listening';
 async function start(){if(token||starting||disabled||disposed)return;starting=true;try{const r=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'start',slug})});const d=await r.json();if(r.ok&&typeof d.token==='string'&&!disposed){token=d.token;}else disabled=true;}catch{disabled=true;}finally{starting=false;}}
 function sample(){const t=audio.currentTime,w=performance.now(),delta=t-lastTime,elapsed=(w-lastWall)/1000;if(playing&&!audio.seeking&&delta>0&&delta<=elapsed*Math.max(1,audio.playbackRate)+0.35)total+=Math.min(delta,elapsed);lastTime=t;lastWall=w;}
 function send(ended=false){if(!token||disabled||finished)return;const listened=Math.floor(total*10)/10;if(!ended&&listened<=lastSent)return;lastSent=listened;if(ended)finished=true;void fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'update',slug,token,listened,ended}),keepalive:true}).catch(()=>{});}
 function onPlaying(){if(finished){token='';total=0;lastSent=0;finished=false;}lastTime=audio.currentTime;lastWall=performance.now();playing=true;void start();}
 function onPause(){sample();playing=false;send();}
 function onSeek(){playing=false;lastTime=audio.currentTime;lastWall=performance.now();}
 function onSeeked(){lastTime=audio.currentTime;lastWall=performance.now();playing=!audio.paused&&!audio.ended;}
 function onEnded(){sample();playing=false;send(true);}
 function onHide(){sample();send();}
 audio.addEventListener('playing',onPlaying);audio.addEventListener('pause',onPause);audio.addEventListener('seeking',onSeek);audio.addEventListener('seeked',onSeeked);audio.addEventListener('timeupdate',sample);audio.addEventListener('ended',onEnded);window.addEventListener('pagehide',onHide);
 const timer=window.setInterval(()=>{sample();send();},15000);if(!audio.paused)onPlaying();
 return()=>{sample();send();disposed=true;clearInterval(timer);audio.removeEventListener('playing',onPlaying);audio.removeEventListener('pause',onPause);audio.removeEventListener('seeking',onSeek);audio.removeEventListener('seeked',onSeeked);audio.removeEventListener('timeupdate',sample);audio.removeEventListener('ended',onEnded);window.removeEventListener('pagehide',onHide);};
 },[audioRef,slug,publicTrack]);
}
