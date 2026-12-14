import 'server-only';
import {createHash} from 'node:crypto';
import {resolveRenewableAudio,renewableSourceStatus} from './sufi-suno-renewable-source';
import type {SufiWaveSourceProof} from '@/lib/sufiwave-distribution';
const MAX_BYTES=30_000_000,TTL=60_000;
const cache=new Map<string,{bytes:Buffer;expires:number;url:string}>();
const pending=new Map<string,Promise<Buffer>>();
export async function readExternalAudio(assetId:string,signal:AbortSignal){
 let source=await resolveRenewableAudio(assetId);
 const request=()=>fetch(source.url,{redirect:'error',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(45000)])});
 let r=await request();
 if([401,403,410].includes(r.status)){await r.body?.cancel();source=await resolveRenewableAudio(assetId,true);r=await request();}
 const length=Number(r.headers.get('content-length'));
 if(r.status!==200||!/^audio\/mpeg(?:;|$)/i.test(r.headers.get('content-type')||'')||!Number.isSafeInteger(length)||length<=0||length>MAX_BYTES){await r.body?.cancel();throw Error('EXTERNAL_AUDIO_UNAVAILABLE');}
 const reader=r.body?.getReader();if(!reader)throw Error('EMPTY_SOURCE');const chunks:Buffer[]=[];let size=0;
 try{while(true){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>length||size>MAX_BYTES)throw Error('SOURCE_LIMIT');chunks.push(Buffer.from(next.value));}}finally{await reader.cancel().catch(()=>{});}
 if(size!==length)throw Error('SOURCE_LENGTH_MISMATCH');
 const bytes=Buffer.concat(chunks,size);if(!(bytes.toString('ascii',0,3)==='ID3'||bytes[0]===255&&(bytes[1]&224)===224))throw Error('INVALID_MP3');
 return {bytes,url:source.url,expiresAt:source.expiresAt};
}
export async function verifiedExternalBytes(proof:SufiWaveSourceProof,signal:AbortSignal){
 if(!/^[a-f0-9]{64}$/.test(proof.sourceHash)||!Number.isSafeInteger(proof.sourceBytes)||proof.sourceBytes<1||proof.sourceBytes>MAX_BYTES)throw Error('INVALID_SOURCE_PROOF');
 if(signal.aborted||!renewableSourceStatus().connected)throw Error('SOURCE_CONNECTION_REQUIRED');
 const source=await resolveRenewableAudio(proof.assetId),key=proof.assetId+':'+proof.sourceHash;
 const cached=cache.get(key);
 if(cached&&cached.expires>Date.now()&&cached.url===source.url)return cached.bytes;
 cache.delete(key);
 let job=pending.get(key);
 if(!job){if(pending.size>=2)throw Error('SOURCE_BUSY');job=(async()=>{
  const r=await readExternalAudio(proof.assetId,AbortSignal.timeout(50000));
  if(r.bytes.length!==proof.sourceBytes||createHash('sha256').update(r.bytes).digest('hex')!==proof.sourceHash)throw Error('SOURCE_CHANGED_REVERIFY');
  if(!renewableSourceStatus().connected)throw Error('SOURCE_CONNECTION_REQUIRED');
  if(cache.size>=2)cache.delete(cache.keys().next().value!);
  const expires=Math.min(Date.now()+TTL,r.expiresAt-10000);const entry={bytes:r.bytes,expires,url:r.url};
  cache.set(key,entry);const timer=setTimeout(()=>{if(cache.get(key)===entry)cache.delete(key)},Math.max(0,expires-Date.now()));timer.unref();return r.bytes;
 })();pending.set(key,job);job.finally(()=>pending.delete(key)).catch(()=>{});}
 const bytes=await job;if(signal.aborted||!renewableSourceStatus().connected)throw Error('SOURCE_CONNECTION_REQUIRED');return bytes;
}
export function externalAudioResponse(bytes:Buffer,range:string|null,filename?:string){
 const size=bytes.length,headers=new Headers({'Content-Type':'audio/mpeg','Accept-Ranges':'bytes','Cache-Control':'private, no-store, max-age=0','Content-Disposition':filename?'attachment; filename="'+filename.replace(/[^a-zA-Z0-9_.-]/g,'-')+'"':'inline','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin'});
 const invalid=()=>new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size,'Cache-Control':'no-store'}});
 let start=0,end=size-1;
 if(range&&!filename){const m=/^bytes=(\d*)-(\d*)$/.exec(range);if(!m||!m[1]&&!m[2])return invalid();
  if(m[1]){start=Number(m[1]);end=m[2]?Math.min(size-1,Number(m[2])):size-1;}else{const suffix=Number(m[2]);if(!Number.isSafeInteger(suffix)||suffix<=0)return invalid();start=Math.max(0,size-suffix);}
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=size||end<start)return invalid();headers.set('Content-Range','bytes '+start+'-'+end+'/'+size);
 }
 headers.set('Content-Length',String(end-start+1));return new Response(new Uint8Array(bytes.subarray(start,end+1)),{status:range&&!filename?206:200,headers});
}
