'use client';
import {useEffect,useRef,type RefObject} from 'react';

const count=56;
export default function SufiWaveVisualizer({audioRef,trackKey}:{audioRef:RefObject<HTMLAudioElement|null>;trackKey:string}){
 const canvasRef=useRef<HTMLCanvasElement>(null);
 useEffect(()=>{
  const canvas=canvasRef.current;if(!canvas)return;
  const drawing=canvas.getContext('2d');if(!drawing)return;
  const audio=audioRef.current;
  let context:AudioContext|null=null,source:MediaElementAudioSourceNode|null=null,analyser:AnalyserNode|null=null;
  let frame=0,disposed=false;const frequency=new Uint8Array(1024);
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
  const draw=(live=false)=>{
   const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
   const ratio=Math.min(window.devicePixelRatio||1,2);
   if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);}
   drawing.setTransform(ratio,0,0,ratio,0,0);
   drawing.clearRect(0,0,w,h);
   if(!live||!audio||audio.currentTime<=0.01){canvas.dataset.signal="idle";return;}
   if(live&&analyser)analyser.getByteFrequencyData(frequency);
   const gradient=drawing.createLinearGradient(0,0,0,h);gradient.addColorStop(0,'#8D7447');gradient.addColorStop(.5,'#F2D79C');gradient.addColorStop(1,'#8D7447');
   drawing.fillStyle=gradient;
   const pad=w*.06,step=(w-2*pad)/count,bar=Math.max(1,step*.52);
   for(let i=0;i<count;i++){
    const mirrored=Math.abs(i-(count-1)/2)/((count-1)/2);
    const bin=Math.min(frequency.length-1,Math.floor(2+Math.pow(mirrored,1.8)*320));
    const amplitude=live?frequency[bin]/255:0;
    
    const height=amplitude*h*.76;
    if(height<1)continue;
    drawing.globalAlpha=.55+amplitude*.45;
    drawing.fillRect(pad+i*step+(step-bar)/2,(h-height)/2,bar,height);
   }
   drawing.globalAlpha=1;
   canvas.dataset.signal=live?'live':'idle';
  };
  const stop=()=>{if(frame)cancelAnimationFrame(frame);frame=0;draw(false);};
  const tick=()=>{
   frame=0;
   if(disposed||!audio||audio.paused||audio.ended||!analyser||context?.state!=='running'){draw(false);return;}
   draw(true);if(!reduced.matches)frame=requestAnimationFrame(tick);
  };
  const start=async()=>{
   if(!audio||disposed||audio.paused)return;
   try{
    if(!context){
     const AudioContextClass=window.AudioContext;if(!AudioContextClass)return;
     context=new AudioContextClass();
     analyser=context.createAnalyser();analyser.fftSize=2048;analyser.smoothingTimeConstant=.8;
     source=context.createMediaElementSource(audio);source.connect(analyser);analyser.connect(context.destination);
    }
    if(context.state==='suspended')await context.resume();
    if(disposed||audio.paused)return;
    if(frame)cancelAnimationFrame(frame);tick();
   }catch{stop();}
  };
  const resume=()=>{if(context?.state==='suspended'&&!audio?.paused)void start();};
  const resize=new ResizeObserver(()=>draw(!!analyser&&context?.state==='running'&&!audio?.paused&&!audio?.ended));resize.observe(canvas);
  draw(false);
  audio?.addEventListener('play',start);audio?.addEventListener('playing',start);
  audio?.addEventListener('pause',stop);audio?.addEventListener('ended',stop);audio?.addEventListener('emptied',stop);
  audio?.addEventListener('pointerup',resume);audio?.addEventListener('keyup',resume);
  const onMotion=()=>{if(reduced.matches){if(frame)cancelAnimationFrame(frame);frame=0;draw(false);}else if(!audio?.paused)void start();};
  reduced.addEventListener('change',onMotion);
  if(audio&&!audio.paused)void start();
  return()=>{disposed=true;stop();resize.disconnect();reduced.removeEventListener('change',onMotion);
   audio?.removeEventListener('play',start);audio?.removeEventListener('playing',start);audio?.removeEventListener('pause',stop);audio?.removeEventListener('ended',stop);audio?.removeEventListener('emptied',stop);audio?.removeEventListener('pointerup',resume);audio?.removeEventListener('keyup',resume);
   source?.disconnect();analyser?.disconnect();if(context)void context.close().catch(()=>{});
  };
 },[audioRef,trackKey]);
 return <div className="mt-5 overflow-hidden rounded-[6px] border border-[#D4AF77]/25 bg-[#0D1420] px-3 py-3" aria-label="SufiWave audio visualizer">
  <div className="text-center text-[10px] font-semibold uppercase tracking-[0.24em] !text-[#D4AF77]">SufiWave | Diwan-e-Saut</div>
  <canvas ref={canvasRef} className="block h-28 w-full sm:h-36" aria-hidden="true" data-signal="idle"/>
 </div>;
}
