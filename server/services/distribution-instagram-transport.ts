import 'server-only';
import {instagramId,verifyReelEvidence,type ReelIntent} from '@/lib/distribution-instagram-execution';
export type InstagramConfig={accountId:string;token:string;version:string};
export function instagramConfig():InstagramConfig|null{
 const accountId=process.env.INSTAGRAM_ACCOUNT_ID||'',token=process.env.INSTAGRAM_ACCESS_TOKEN||'',version=process.env.META_GRAPH_API_VERSION||'';
 return instagramId(accountId)&&!!token&&/^v\d{1,2}\.\d$/.test(version)?{accountId,token,version}:null;
}
export function createInstagramTransport(c:InstagramConfig,request:typeof fetch=fetch){
 if(!instagramId(c.accountId)||!c.token||!/^v\d{1,2}\.\d$/.test(c.version))throw Error('INSTAGRAM_CONFIGURATION_INVALID');
 const call=async(endpoint:string,fields?:string,body?:URLSearchParams)=>{
  if(body&&process.env.SUFIPULSE_INSTAGRAM_DISPATCH_ENABLED!=='true')throw Error('INSTAGRAM_DISPATCH_DISABLED');
  const u=new URL('https://graph.facebook.com/'+c.version+'/'+endpoint);if(fields)u.searchParams.set('fields',fields);
  const r=await request(u,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+c.token,...(body?{'Content-Type':'application/x-www-form-urlencoded'}:{})},body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('INSTAGRAM_PROVIDER_UNAVAILABLE');
  const reader=r.body?.getReader();if(!reader)throw Error('INSTAGRAM_RESPONSE_EMPTY');
  const chunks:Uint8Array[]=[];let size=0;
  try{while(true){const v=await reader.read();if(v.done)break;size+=v.value.length;if(size>262144)throw Error('INSTAGRAM_RESPONSE_TOO_LARGE');chunks.push(v.value);}}finally{await reader.cancel().catch(()=>{});}
  const x=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(x?.error)throw Error('INSTAGRAM_PROVIDER_UNAVAILABLE');return x;
 };
 const status=async(id:string)=>{if(!instagramId(id))throw Error('INSTAGRAM_CONTAINER_INVALID');const x=await call(id,'id,status_code');if(x.id!==id)throw Error('INSTAGRAM_CONTAINER_MISMATCH');return x;};
 return {
  async verifyIdentity(i:ReelIntent){if(i.accountId!==c.accountId)return false;const x=await call(c.accountId,'id,username');return x.id===c.accountId&&x.username===i.username;},
  async create(i:ReelIntent){if(i.accountId!==c.accountId)throw Error('INSTAGRAM_ACCOUNT_MISMATCH');const x=await call(c.accountId+'/media',undefined,new URLSearchParams({media_type:'REELS',video_url:i.videoUrl,cover_url:i.coverUrl,caption:i.caption,share_to_feed:'true'}));if(!instagramId(x.id))throw Error('INSTAGRAM_CONTAINER_UNCONFIRMED');return x.id;},
  async status(id:string){return String((await status(id)).status_code||'UNKNOWN');},
  async publish(id:string){if(!instagramId(id))throw Error('INSTAGRAM_CONTAINER_INVALID');const x=await call(c.accountId+'/media_publish',undefined,new URLSearchParams({creation_id:id}));if(!instagramId(x.id))throw Error('INSTAGRAM_MEDIA_UNCONFIRMED');return x.id;},
  async verify(i:ReelIntent,containerId:string,id:string,now:number){if(i.accountId!==c.accountId||!instagramId(id))throw Error('INSTAGRAM_MEDIA_INVALID');return verifyReelEvidence(i,containerId,id,await status(containerId),await call(id,'id,owner{id},username,media_type,media_product_type,caption,permalink,timestamp'),now);}
 };
}