import 'server-only';
import crypto from 'node:crypto';
export const MAX_SYNC_BYTES=16*1024*1024;
export function signWebsiteSync(body:Buffer,stamp:string,key:string){
 return crypto.createHmac('sha256',key).update('sufipulse:website-stage:v1\n'+stamp+'\n').update(body).digest('hex');
}
export function validWebsiteSyncHeaders(stamp:string,signature:string,key:string,now=Date.now()){
 return key.length>=32&&/^\d{13}$/.test(stamp)&&/^[a-f0-9]{64}$/.test(signature)&&Math.abs(now-Number(stamp))<=300000;
}
export function authenticateWebsiteSync(body:Buffer,stamp:string,signature:string,key:string,now=Date.now()){
 if(body.length===0||body.length>MAX_SYNC_BYTES||!validWebsiteSyncHeaders(stamp,signature,key,now))return false;
 return crypto.timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(signWebsiteSync(body,stamp,key),'hex'));
}
export async function readWebsiteSyncBody(request:Request){
 const size=request.headers.get('content-length');
 if(size&&(!/^\d+$/.test(size)||Number(size)>MAX_SYNC_BYTES))throw Error('PACKAGE_TOO_LARGE');
 const reader=request.body?.getReader();if(!reader)throw Error('PACKAGE_INVALID');
 const chunks:Uint8Array[]=[];let length=0;
 try{while(true){const v=await reader.read();if(v.done)break;length+=v.value.byteLength;if(length>MAX_SYNC_BYTES)throw Error('PACKAGE_TOO_LARGE');chunks.push(v.value);}}finally{await reader.cancel().catch(()=>{});}
 return Buffer.concat(chunks);
}
