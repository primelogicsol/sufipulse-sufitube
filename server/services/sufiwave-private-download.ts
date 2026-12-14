import 'server-only';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
const MAX_INPUT=100*1024*1024,MAX_OUTPUT=20*1024*1024;
let active=false;
export async function encodePrivateDownload(file:string,sha256:string,signal:AbortSignal):Promise<Buffer>{
 if(active)throw Error('Encoder busy');
 active=true;
 try{
  if(signal.aborted)throw Error('Request cancelled');
  const stat=await fs.stat(file);if(!stat.isFile()||stat.size>MAX_INPUT)throw Error('Master exceeds private export limit');
  const wav=await fs.readFile(file);
  if(wav.length>MAX_INPUT||createHash('sha256').update(wav).digest('hex')!==sha256)throw Error('Master changed');
  if(signal.aborted)throw Error('Request cancelled');
  return await new Promise<Buffer>((resolve,reject)=>{
   const child=spawn(process.env.SUFI_FM_FFMPEG_PATH||'ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-protocol_whitelist','pipe','-f','wav','-i','pipe:0','-map','0:a:0','-map_metadata','-1','-vn','-sn','-dn','-c:a','libmp3lame','-b:a','192k','-ar','48000','-ac','2','-f','mp3','pipe:1'],{stdio:['pipe','pipe','ignore'],windowsHide:true});
   const chunks:Buffer[]=[];let length=0,settled=false;
   const finish=(error?:Error)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',abort);if(error){child.kill();reject(error);}else resolve(Buffer.concat(chunks,length));};
   const abort=()=>finish(Error('Request cancelled'));
   const timer=setTimeout(()=>finish(Error('Encoding timeout')),60000);
   signal.addEventListener('abort',abort,{once:true});
   child.stdout.on('data',(chunk:Buffer)=>{length+=chunk.length;if(length>MAX_OUTPUT){finish(Error('Export limit exceeded'));return;}chunks.push(chunk);});
   child.stdin.on('error',()=>finish(Error('Encoder input failed')));
   child.on('error',()=>finish(Error('Encoder unavailable')));
   child.on('close',code=>code===0&&length>0?finish():finish(Error('Encoding failed')));
   if(signal.aborted)abort();else child.stdin.end(wav);
  });
 }finally{active=false;}
}
