import 'server-only';
import {validFacebookPostId,verifyFacebookEvidence,type FacebookIntent} from '@/lib/distribution-facebook-execution';
export type FacebookConfig={pageId:string;token:string;version:string};
export function facebookConfig(accountKey:string):FacebookConfig|null{
 const prefix=accountKey==='sufipulse-facebook'?'META':accountKey==='zarf-e-noori-facebook'?'META_ZARF':null;
 if(!prefix)return null;
 const pageId=process.env[prefix+'_PAGE_ID']||'',token=process.env[prefix+'_ACCESS_TOKEN']||'',version=process.env.META_GRAPH_API_VERSION||'';
 if(!/^\d{1,30}$/.test(pageId)||!token||!/^v\d{1,2}\.\d$/.test(version))return null;
 return {pageId,token,version};
}
export function createFacebookTransport(c:FacebookConfig,request:typeof fetch=fetch){
 if(!/^\d{1,30}$/.test(c.pageId)||!c.token||!/^v\d{1,2}\.\d$/.test(c.version))throw Error('FACEBOOK_CONFIGURATION_INVALID');
 const call=async(endpoint:string,fields?:string,body?:URLSearchParams)=>{
  const u=new URL('https://graph.facebook.com/'+c.version+'/'+endpoint);if(fields)u.searchParams.set('fields',fields);
  const r=await request(u,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+c.token,...(body?{'Content-Type':'application/x-www-form-urlencoded'}:{})},body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('FACEBOOK_PROVIDER_UNAVAILABLE');
  const reader=r.body?.getReader();if(!reader)throw Error('FACEBOOK_RESPONSE_EMPTY');
  const chunks:Uint8Array[]=[];let size=0;
  try{while(true){const v=await reader.read();if(v.done)break;size+=v.value.length;if(size>262144)throw Error('FACEBOOK_RESPONSE_TOO_LARGE');chunks.push(v.value);}}finally{await reader.cancel().catch(()=>{});}
  const result=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(result?.error)throw Error('FACEBOOK_PROVIDER_UNAVAILABLE');return result;
 };
 return {
  async verifyIdentity(){const me=await call('me','id');const page=await call(c.pageId,'id');return me.id===c.pageId&&page.id===c.pageId;},
  async publish(i:FacebookIntent){
   if(process.env.SUFIPULSE_FACEBOOK_DISPATCH_ENABLED!=='true')throw Error('FACEBOOK_DISPATCH_DISABLED');
   if(i.pageId!==c.pageId||i.destination!=='https://www.youtube.com/watch?v='+i.videoId||!/^[A-Za-z0-9_-]{11}$/.test(i.videoId))throw Error('FACEBOOK_INTENT_INVALID');
   const body=new URLSearchParams({message:i.message,link:i.destination,published:'true',call_to_action:JSON.stringify({type:'WATCH_MORE',value:{link:i.destination}})});
   const result=await call(c.pageId+'/feed',undefined,body);
   if(!validFacebookPostId(result.id,c.pageId))throw Error('FACEBOOK_REMOTE_ID_UNCONFIRMED');return result.id as string;
  },
  async verify(i:FacebookIntent,id:string,now:number){
   if(i.pageId!==c.pageId||!validFacebookPostId(id,c.pageId))throw Error('FACEBOOK_REMOTE_ID_UNCONFIRMED');
   return verifyFacebookEvidence(i,id,await call(id,'id,from{id},message,is_published,is_hidden,created_time,permalink_url,attachments{unshimmed_url}'),now);
  }
 };
}