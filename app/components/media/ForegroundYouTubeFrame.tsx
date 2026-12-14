'use client';
import {useEffect,useRef,type IframeHTMLAttributes} from 'react';
import {reportForeground} from './foreground';
let loading:Promise<any>|null=null;
function loadAPI(){
 if(window.YT?.Player)return Promise.resolve(window.YT);
 if(loading)return loading;
 loading=new Promise((resolve,reject)=>{
  const prior=window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady=()=>{try{prior?.();}finally{resolve(window.YT);}};
  let script=document.querySelector<HTMLScriptElement>('script[src="https://www.youtube.com/iframe_api"]');
  if(!script){script=document.createElement('script');script.src='https://www.youtube.com/iframe_api';document.body.appendChild(script);}
  const timer=window.setTimeout(()=>{if(window.YT?.Player)resolve(window.YT);else reject(Error('YouTube API unavailable'));},10000);
  script.addEventListener('error',()=>{clearTimeout(timer);reject(Error('YouTube API unavailable'));},{once:true});
 });
 return loading;
}
export function ForegroundYouTubeFrame(props:IframeHTMLAttributes<HTMLIFrameElement>){
 const ref=useRef<HTMLIFrameElement>(null);
 useEffect(()=>{
  const iframe=ref.current;if(!iframe)return;let disposed=false,player:any;
  const handler=(e:any)=>{if(!disposed)reportForeground(iframe,e.data===1||e.data===3);};
  void loadAPI().then(YT=>{if(disposed||!iframe.isConnected)return;player=new YT.Player(iframe,{events:{onStateChange:handler,onReady:(e:any)=>{const state=e.target.getPlayerState();handler({data:state});}}});}).catch(()=>{});
  return()=>{disposed=true;reportForeground(iframe,false);try{player?.removeEventListener?.('onStateChange',handler);}catch{}};
 },[props.src]);
 return <iframe {...props} ref={ref}/>;
}
