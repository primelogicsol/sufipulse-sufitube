import 'server-only';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {broadcastControl} from '@/server/storage/sufi-fm-broadcast-control';
import {sufiFMProgrammes} from '@/server/storage/sufi-fm-programmes';
import {getRadioRightsContext} from '@/server/services/sufi-fm-rights';
import {evaluateRadioEligibility} from '@/lib/sufi-fm-rights';
import {controlAllows,slotAt,validateTimeline,type BroadcastControl} from '@/lib/sufi-fm-playout';
import type {SavedProgramme,RadioSlot} from '@/lib/sufi-fm-scheduling';
import {fetchConfiguredPrivateAudioStream} from '@/server/integrations/private-audio-stream';
import {isPrivateAudioStreamConfigured} from '@/server/integrations/private-audio-connection-resolver';
const executable=()=>process.env.SUFI_FM_FFMPEG_PATH||'ffmpeg';
export async function ffmpegAvailable():Promise<boolean>{return new Promise(resolve=>{let done=false;const finish=(v:boolean)=>{if(done)return;done=true;clearTimeout(timer);resolve(v);};const child=spawn(executable(),['-version'],{stdio:'ignore',windowsHide:true});const timer=setTimeout(()=>{child.kill();finish(false)},5000);child.once('error',()=>finish(false));child.once('exit',code=>finish(code===0));});}
export async function checkedSlot(p:SavedProgramme,s:RadioSlot,now=Date.now()){
 const c=await getRadioRightsContext(s.releaseId);if(!c||!c.record||!c.fingerprint||!c.sourceAssetId||c.fingerprint!==s.fingerprint||c.record.revision!==s.rightsRevision||Math.ceil(c.durationSeconds*1000)!==Date.parse(s.endAt)-Date.parse(s.startAt))throw Error('Audio source or rights revision changed');
 const territory=p.request.territory==='WORLDWIDE'?undefined:p.request.territory;
 for(const t of [now,Math.max(now,Date.parse(s.startAt)),Date.parse(s.endAt)-1])if(!evaluateRadioEligibility(c.record,c.fingerprint,c.releaseEligible,territory,new Date(t)).eligible)throw Error('Radio rights unavailable');
 return c.sourceAssetId;
}
export function activeProgramme(c:BroadcastControl){return c.programmeId?sufiFMProgrammes.list().find(p=>p.id===c.programmeId&&p.status==='draft')||null:null;}
export async function checkArm(p:SavedProgramme){
 const t=validateTimeline(p);if(t.playableEnd<=Date.now())throw Error('Programme has ended');
 if(!isPrivateAudioStreamConfigured())throw Error('Private audio connection not configured');
 if(!await ffmpegAvailable())throw Error('FFmpeg unavailable');
 for(const s of p.slots.filter(s=>Date.parse(s.endAt)>Date.now()))await checkedSlot(p,s);
 return t;
}
// Streaming normalization only: no disk media, no provider URL passed to FFmpeg.
export function normalizedMp3(input:ReadableStream<Uint8Array>,offsetSeconds:number,durationSeconds:number,signal:AbortSignal){
 const child=spawn(executable(),['-hide_banner','-loglevel','error','-nostdin','-protocol_whitelist','pipe','-i','pipe:0','-ss',String(offsetSeconds),'-t',String(durationSeconds),'-map','0:a:0','-vn','-sn','-dn','-ac','2','-ar','44100','-c:a','libmp3lame','-b:a','128k','-write_xing','0','-id3v2_version','0','-f','mp3','pipe:1'],{stdio:['pipe','pipe','ignore'],windowsHide:true});
 const stop=()=>{child.kill();child.stdin.destroy();child.stdout.destroy();};
 signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();
 const exit=new Promise<number|null>(resolve=>{child.once('error',()=>resolve(-1));child.once('close',resolve);});
 const feeding=pipeline(Readable.fromWeb(input as any),child.stdin,{signal}).catch(()=>{if(!child.stdin.destroyed)child.stdin.destroy();});
 return {output:child.stdout,exit,feeding,close:()=>{signal.removeEventListener('abort',stop);stop();}};
}
const sessionKey=Symbol.for('sufi.fm.private.playout.session');
const processState=globalThis as typeof globalThis&{[sessionKey]?:string|boolean};
export function acquireSession():string|null{if(processState[sessionKey])return null;const lease=randomUUID();processState[sessionKey]=lease;return lease;}
export function releaseSession(lease:string){if(processState[sessionKey]===lease)delete processState[sessionKey];}
export function privatePlayout(control:BroadcastControl,requestSignal:AbortSignal,lease:string,authorize:()=>Promise<boolean>){
 const abort=new AbortController(),signal=abort.signal;
 const stop=()=>abort.abort();requestSignal.addEventListener('abort',stop,{once:true});if(requestSignal.aborted)stop();
 let started=false,checking=false;const deadline=Date.now()+10*60000;
 const dispose=()=>{clearTimeout(timer);clearInterval(guard);requestSignal.removeEventListener('abort',stop);releaseSession(lease);};
 const timer=setTimeout(()=>{stop();if(!started)dispose();},10*60000);
 const guard=setInterval(async()=>{if(checking||signal.aborted)return;checking=true;try{const c=broadcastControl.read();if(!controlAllows(c,control.revision,control.programmeId!)||!activeProgramme(c)||!await authorize())stop();}catch{stop();}finally{checking=false;}},1000);
 async function* generate(){
 started=true;
 try{
 if(signal.aborted||!await authorize())throw Error('Private session authorization unavailable');
 let previousEnd=0;
 while(!signal.aborted&&Date.now()<deadline){
 const c=broadcastControl.read();if(!controlAllows(c,control.revision,control.programmeId!))throw Error('Private playout stopped');
 const p=activeProgramme(c);if(!p)throw Error('Programme unavailable');
 const now=Date.now();const slot=slotAt(p,Math.max(now,previousEnd));if(!slot)break;
 const asset=await checkedSlot(p,slot,now);
 const response=await fetchConfiguredPrivateAudioStream(asset,undefined,signal);
 if(response.status!==200||!response.body){await response.body?.cancel();throw Error('Audio source unavailable');}
 const join=Date.now(),end=Date.parse(slot.endAt),start=Date.parse(slot.startAt),offset=Math.max(0,(join-start)/1000);
 if(join>=end){await response.body.cancel();throw Error('Source connection missed slot');}
 if(previousEnd&&join-previousEnd>2500){await response.body.cancel();throw Error('Source transition missed continuity window');}
 const duration=Math.min((end-join)/1000,(deadline-join)/1000);
 const local=new AbortController();const localStop=()=>local.abort();signal.addEventListener('abort',localStop,{once:true});
 const watchdog=setTimeout(localStop,Math.ceil(duration*1000)+5000);
 const transcoder=normalizedMp3(response.body,offset,duration,local.signal);
 let bytes=0,lastCheck=0;
 try{
 for await(const part of transcoder.output){
 if(signal.aborted||local.signal.aborted)throw Error('Private playout stopped');
 const chunk=Buffer.from(part);if(Date.now()-lastCheck>=1000){
 const latest=broadcastControl.read();if(!controlAllows(latest,control.revision,p.id)||!activeProgramme(latest)||!await authorize())throw Error('Private playout stopped');
 await checkedSlot(p,slot);lastCheck=Date.now();
 }
 // CBR output paced to the live clock, with at most 250 ms of lead.
 const wait=join+(bytes/16000)*1000-Date.now()-250;if(wait>0)await delay(wait,undefined,{signal});
 for(let i=0;i<chunk.length;i+=2048){const piece=chunk.subarray(i,i+2048);const pace=join+(bytes/16000)*1000-Date.now()-250;if(pace>0)await delay(pace,undefined,{signal});if(signal.aborted||local.signal.aborted||Date.now()>end+2500)throw Error('Playout timing exceeded slot');if(Date.now()-lastCheck>=1000){const latest=broadcastControl.read();if(!controlAllows(latest,control.revision,p.id)||!activeProgramme(latest)||!await authorize())throw Error('Private playout stopped');await checkedSlot(p,slot);lastCheck=Date.now();}bytes+=piece.length;yield new Uint8Array(piece);}
 }
 const code=await transcoder.exit;
 if(code!==0||local.signal.aborted||bytes<Math.max(0.1,duration-0.35)*16000)throw Error('Incomplete audio source');
 }finally{clearTimeout(watchdog);signal.removeEventListener('abort',localStop);local.abort();transcoder.close();await transcoder.feeding;}
 if(Date.now()<end&&end<deadline)await delay(end-Date.now(),undefined,{signal});
 previousEnd=end;
 }
 }finally{abort.abort();dispose();}
 }
 const iterator=generate();
 const terminate=()=>{void iterator.return(undefined).catch(()=>{}).finally(dispose);};
 signal.addEventListener('abort',terminate,{once:true});if(signal.aborted)terminate();
 return new ReadableStream<Uint8Array>({async pull(controller){try{const r=await iterator.next();if(r.done)controller.close();else if(signal.aborted)throw Error('Stopped');else controller.enqueue(r.value);}catch{stop();try{await iterator.return(undefined);}finally{dispose();}controller.error(new Error('Private playout ended'));}},async cancel(){stop();try{await iterator.return(undefined);}finally{dispose();}}});
}
