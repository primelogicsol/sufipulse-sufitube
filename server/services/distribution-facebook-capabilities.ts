import 'server-only';
/** Non-mutating account identity/permission probe. No token or remote response is returned. */
export async function inspectFacebookCapabilities(){
 const token=process.env.META_ACCESS_TOKEN||'',pageId=process.env.META_PAGE_ID||'',version=process.env.META_GRAPH_API_VERSION||'';
 const base={verified:false,pageId:'',linkPosts:false,videoPosts:false,organicVideoCard:'not_certified' as const,paidAdvertising:false};
 if(!token||!/^\d+$/.test(pageId))return {...base,code:'FACEBOOK_PAGE_CONFIGURATION_REQUIRED'};
 if(!/^v\d{1,2}\.\d$/.test(version))return {...base,code:'FACEBOOK_API_VERSION_REQUIRED'};
 const get=async(path:string,fields:string)=>{
  const url=new URL('https://graph.facebook.com/'+version+'/'+path);url.searchParams.set('fields',fields);
  const r=await fetch(url,{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('FACEBOOK_API_UNAVAILABLE');return r.json();
 };
 try{
  const identity=await get('me','id');
  if(identity.id!==pageId)return {...base,code:'FACEBOOK_PAGE_IDENTITY_MISMATCH'};
  const page=await get(pageId,'id,name');
  if(page.id!==pageId)return {...base,code:'FACEBOOK_PAGE_IDENTITY_MISMATCH'};
  // Page identity alone does not establish CREATE_CONTENT or write permissions.
  // No speculative POST is issued. These capabilities require controlled
  // publication certification and a durable dispatch ledger.
  return {...base,pageId,verified:true,code:'FACEBOOK_PAGE_IDENTITY_VERIFIED_WRITE_CAPABILITIES_PENDING'};
 }catch{return {...base,code:'FACEBOOK_API_UNAVAILABLE'};}
}