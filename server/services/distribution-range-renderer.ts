import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {getFfmpegPath,getFfprobePath} from './video-renderer';
import {nativeVideoRange,type NativeSource} from '@/lib/distribution-media-source';
import type {ClipRange} from '@/lib/distribution-clip-selection';

const PROFILE='SUAAE-native-range-v2';
export type ClipReceipt={id:string;sha256:string;size:number;duration:number;width:number;height:number;sourceSha256:string;sourceKey:string;range:ClipRange;videoStart:number;introSeconds:0;profile:string};
export async function sha256File(file:string){
 const h=crypto.createHash('sha256');
 for await(const chunk of fs.createReadStream(file))h.update(chunk);
 return h.digest('hex');
}
async function run(bin:string,args:string[],timeout=240000):Promise<string>{
 return new Promise((resolve,reject)=>{
  const proc=spawn(bin,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});
  let out='',err='',timedOut=false;
  const timer=setTimeout(()=>{timedOut=true;proc.kill();},timeout);
  proc.stdout.on('data',b=>{out=(out+b.toString()).slice(-1048576);});
  proc.stderr.on('data',b=>{err=(err+b.toString()).slice(-8192);});
  proc.on('error',e=>{clearTimeout(timer);reject(e);});
  proc.on('close',code=>{clearTimeout(timer);if(code===0&&!timedOut)resolve(out);else reject(new Error(timedOut?'MEDIA_PROCESS_TIMEOUT':'MEDIA_PROCESS_FAILED: '+err.slice(-500)));});
 });
}
async function probe(file:string){
 const data=JSON.parse(await run(getFfprobePath(),['-v','error','-show_streams','-show_format','-of','json',file],30000));
 const v=data.streams.filter((x:any)=>x.codec_type==='video'),a=data.streams.filter((x:any)=>x.codec_type==='audio');
 return {v,a,duration:Number(data.format.duration),size:Number(data.format.size)};
}
async function verifyOutput(file:string,source:NativeSource,duration:number){
 const p=await probe(file),v=p.v[0],a=p.a[0];
 if(p.v.length!==1||p.a.length!==1||!v||!a||v.width!==source.width||v.height!==source.height||v.codec_name!=='h264'||a.codec_name!=='aac'||v.pix_fmt!=='yuv420p'||!Number.isFinite(p.duration)||Math.abs(p.duration-duration)>.12||p.size<=0)throw new Error('CLIP_OUTPUT_INVALID');
 // Decode the entire derivative, not just its container header.
 await run(getFfmpegPath(),['-nostdin','-v','error','-xerror','-i',file,'-map','0:v:0','-map','0:a:0','-f','null','-']);
 return {duration:p.duration,size:p.size,sha256:await sha256File(file)};
}
/** Internal renderer: caller must enforce publication/approval gates. Output root is server-owned. */
export async function renderNativeRange(input:{source:NativeSource;sourcePath:string;range:ClipRange;cacheRoot:string;binding:string;recheck:()=>Promise<void>}){
 const {source,sourcePath,range,cacheRoot,binding,recheck}=input;
 const span=nativeVideoRange(source,range);
 if(span.duration<5||!binding||!/^[a-f0-9]{64}$/.test(source.sha256))throw new Error('INVALID_RENDER_REQUEST');
 const id=crypto.createHash('sha256').update(JSON.stringify([PROFILE,binding,source,span])).digest('hex');
 fs.mkdirSync(cacheRoot,{recursive:true});
 const final=path.join(cacheRoot,id),lock=final+'.lock',output=path.join(final,'clip.mp4'),receiptPath=path.join(final,'receipt.json');
 let fd:number;
 try{fd=fs.openSync(lock,'wx',0o600);}catch{throw new Error('CLIP_RENDER_BUSY_OR_RECOVERY_REQUIRED');}
 const stage=final+'.'+crypto.randomUUID()+'.partial';
 try{
  await recheck();
  if(await sha256File(sourcePath)!==source.sha256)throw new Error('SOURCE_CHECKSUM_MISMATCH');
  if(fs.existsSync(final)){
   let r:ClipReceipt;
   try{r=JSON.parse(fs.readFileSync(receiptPath,'utf8'));}
   catch{throw new Error('CLIP_CACHE_RECOVERY_REQUIRED');}
   if(r.id!==id||r.sourceSha256!==source.sha256||r.profile!==PROFILE||r.sourceKey!==source.key||r.width!==source.width||r.height!==source.height||r.range.start!==range.start||r.range.end!==range.end||r.videoStart!==span.start||r.introSeconds!==0||!fs.existsSync(output)||fs.statSync(output).size!==r.size||await sha256File(output)!==r.sha256)throw new Error('CLIP_CACHE_INTEGRITY_FAILED');
   await recheck();
   return {receipt:r,cached:true,file:output};
  }
  const p=await probe(sourcePath);
  if(p.v.length!==1||p.a.length!==1||p.v[0].width!==source.width||p.v[0].height!==source.height||p.duration<span.end-.05)throw new Error('SOURCE_STREAM_MISMATCH');
  fs.mkdirSync(stage);
  const tmp=path.join(stage,'clip.mp4');
  // Accurate input seek + re-encode. No scale/crop, overlay, regenerated subtitles or outro.
  await run(getFfmpegPath(),['-nostdin','-v','error','-xerror','-ss',String(span.start),'-i',sourcePath,'-t',String(span.duration),'-map','0:v:0','-map','0:a:0','-map_metadata','-1','-map_chapters','-1','-c:v','libx264','-preset','fast','-crf','19','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-movflags','+faststart','-n',tmp]);
  const verified=await verifyOutput(tmp,source,span.duration);
  if(await sha256File(sourcePath)!==source.sha256)throw new Error('SOURCE_CHANGED_DURING_RENDER');
  await recheck();
  const receipt:ClipReceipt={id,...verified,width:source.width,height:source.height,sourceSha256:source.sha256,sourceKey:source.key,range:{start:range.start,end:range.end},videoStart:span.start,introSeconds:0,profile:PROFILE};
  fs.writeFileSync(path.join(stage,'receipt.json'),JSON.stringify(receipt,null,2),{flag:'wx',mode:0o600});
  fs.renameSync(stage,final);
  return {receipt,cached:false,file:output};
 }finally{try{fs.rmSync(stage,{recursive:true,force:true});}finally{fs.closeSync(fd);fs.rmSync(lock,{force:true});}}
}