import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const RESOURCE='https://api.suno.com/mcp';
const ISSUER='https://studio-api-prod.suno.com/api/v2/external/oauth';
const SCOPE='api:v0 download library:read profile:read offline_access';
const callbackPath='/api/admin/studio-settings/private-production/suno/callback';
const root=path.join(process.cwd(),'.data');
const pendingFile=path.join(root,'private-production-suno-pending.enc');
const grantFile=path.join(root,'private-production-suno-oauth.enc');
const lock=path.join(root,'private-production-suno.lock');
type Pending={state:string;verifier:string;clientId:string;redirectUri:string;adminId:string;expiresAt:number};
type Grant={clientId:string;redirectUri:string;accessToken:string;refreshToken:string;expiresAt:number;scope:string};
type Source={url:string;expiresAt:number};
const cache=new Map<string,Source & {clientId:string}>();
const key=()=>{const secret=process.env.PRIVATE_PRODUCTION_ENCRYPTION_KEY;if(!secret)throw Error('ENCRYPTION_REQUIRED');return crypto.createHash('sha256').update(secret).digest();};
function read<T>(file:string):T|null{
 if(!fs.existsSync(file))return null;
 const b=fs.readFileSync(file),dec=crypto.createDecipheriv('aes-256-gcm',key(),b.subarray(0,16));dec.setAuthTag(b.subarray(16,32));
 return JSON.parse(Buffer.concat([dec.update(b.subarray(32)),dec.final()]).toString('utf8')) as T;
}
function save(file:string,data:unknown){
 fs.mkdirSync(root,{recursive:true});const iv=crypto.randomBytes(16),enc=crypto.createCipheriv('aes-256-gcm',key(),iv);
 const bytes=Buffer.concat([enc.update(JSON.stringify(data),'utf8'),enc.final()]);
 const tmp=file+'.'+crypto.randomUUID()+'.tmp';try{fs.writeFileSync(tmp,Buffer.concat([iv,enc.getAuthTag(),bytes]),{flag:'wx',mode:0o600});fs.renameSync(tmp,file);}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}
async function exclusive<T>(fn:()=>Promise<T>){
 fs.mkdirSync(root,{recursive:true});let fd:number;
 try{fd=fs.openSync(lock,'wx',0o600);}catch{throw Error('CONNECTION_BUSY');}
 try{return await fn();}finally{fs.closeSync(fd);fs.unlinkSync(lock);}
}
function redirectUri(){
 const value=process.env.SUFIPULSE_SUNO_OAUTH_REDIRECT_URI||(process.env.NODE_ENV==='development'?'http://localhost:3006'+callbackPath:'');
 const u=new URL(value);if(u.pathname!==callbackPath||u.username||u.password||u.search||u.hash||!(u.protocol==='https:'&&['sufipulse.com','www.sufipulse.com'].includes(u.hostname)||u.origin==='http://localhost:3006'))throw Error('CALLBACK_CONFIGURATION_REQUIRED');return u.toString();
}
async function postJson(endpoint:string,body:unknown){
 const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify(body),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('SUNO_REGISTRATION_FAILED');return r.json();
}
async function token(form:Record<string,string>){
 const r=await fetch(ISSUER+'/token/',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'},body:new URLSearchParams(form),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('SUNO_AUTHORIZATION_FAILED');return r.json();
}
function makeGrant(raw:any,clientId:string,uri:string,previous?:Grant):Grant{
 const expires=Number(raw.expires_in);const refresh=raw.refresh_token||previous?.refreshToken;
 if(typeof raw.access_token!=='string'||!raw.access_token||typeof refresh!=='string'||!refresh||!Number.isFinite(expires)||expires<=0||String(raw.token_type).toLowerCase()!=='bearer')throw Error('RENEWABLE_AUTHORIZATION_REQUIRED');
 const scope=typeof raw.scope==='string'?raw.scope:previous?.scope||SCOPE;
 if(!scope.split(/\s+/).includes('download'))throw Error('DOWNLOAD_SCOPE_REQUIRED');
 return {clientId,redirectUri:uri,accessToken:raw.access_token,refreshToken:refresh,expiresAt:Date.now()+expires*1000,scope};
}
export function renewableSourceStatus(){
 try{const g=read<Grant>(grantFile);const missingScope=!!g&&!['download','profile:read'].every(x=>g.scope.split(/\s+/).includes(x));return {connected:!!g?.accessToken&&!!g?.refreshToken&&!missingScope,reconnectRequired:missingScope,refreshSupported:!!g?.refreshToken,authorizationExpired:!!g&&g.expiresAt<=Date.now(),secureStorageReady:!!process.env.PRIVATE_PRODUCTION_ENCRYPTION_KEY};}
 catch{return {connected:false,refreshSupported:false,authorizationExpired:false,secureStorageReady:!!process.env.PRIVATE_PRODUCTION_ENCRYPTION_KEY};}
}
export async function beginSunoAuthorization(adminId:string){
 return exclusive(async()=>{
  key();const uri=redirectUri();
  const client=await postJson(ISSUER+'/register/',{client_name:'SufiPulse Studio',redirect_uris:[uri],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none',scope:SCOPE});
  if(typeof client.client_id!=='string'||!client.client_id||client.token_endpoint_auth_method&&client.token_endpoint_auth_method!=='none')throw Error('SUNO_CLIENT_REGISTRATION_UNSUPPORTED');
  const state=crypto.randomBytes(32).toString('base64url'),verifier=crypto.randomBytes(48).toString('base64url');
  save(pendingFile,{state,verifier,clientId:client.client_id,redirectUri:uri,adminId,expiresAt:Date.now()+10*60000} satisfies Pending);
  const url=new URL(ISSUER+'/authorize/');url.search=new URLSearchParams({response_type:'code',client_id:client.client_id,redirect_uri:uri,scope:SCOPE,state,code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',resource:RESOURCE}).toString();return url.toString();
 });
}
export async function completeSunoAuthorization(adminId:string,state:string,code:string){
 return exclusive(async()=>{
  const p=read<Pending>(pendingFile);
  if(!p||p.adminId!==adminId||p.state!==state||p.expiresAt<Date.now()||p.redirectUri!==redirectUri()||!code)throw Error('INVALID_AUTHORIZATION_STATE');
  fs.unlinkSync(pendingFile);
  const raw=await token({grant_type:'authorization_code',client_id:p.clientId,redirect_uri:p.redirectUri,code,code_verifier:p.verifier,resource:RESOURCE});
  save(grantFile,makeGrant(raw,p.clientId,p.redirectUri));cache.clear();
 });
}
export async function disconnectSunoSource(){return exclusive(async()=>{for(const f of [grantFile,pendingFile])if(fs.existsSync(f))fs.unlinkSync(f);cache.clear();});}
async function access(force=false){
 return exclusive(async()=>{
  const grant=read<Grant>(grantFile);if(!grant)throw Error('SUNO_CONNECTION_REQUIRED');
  if(!force&&grant.expiresAt>Date.now()+60000)return grant.accessToken;
  const raw=await token({grant_type:'refresh_token',client_id:grant.clientId,refresh_token:grant.refreshToken,resource:RESOURCE});
  const refreshed=makeGrant(raw,grant.clientId,grant.redirectUri,grant);save(grantFile,refreshed);return refreshed.accessToken;
 });
}
export function parseAuthorizedAudioResult(raw:unknown,now=Date.now()):Source{
 let obj:any=raw;if(typeof obj==='string')obj=JSON.parse(obj);
 if(obj?.status==='requires_credit')throw Error('DOWNLOAD_CREDIT_APPROVAL_REQUIRED');
 if(obj?.status==='processing')throw Error('AUDIO_DOWNLOAD_PROCESSING');
 if(obj?.status!=='ok'||obj.format!=='mp3'||typeof obj.url!=='string'||typeof obj.expires_at!=='string')throw Error('AUDIO_SOURCE_UNAVAILABLE');
 const u=new URL(obj.url),expiry=Date.parse(obj.expires_at);
 if(u.protocol!=='https:'||u.username||u.password||u.port||!/(^|\.)(suno\.com|suno\.ai|amazonaws\.com)$/i.test(u.hostname)||!Number.isFinite(expiry)||expiry<=now+15000)throw Error('INVALID_SIGNED_AUDIO_SOURCE');
 return {url:u.toString(),expiresAt:expiry};
}
async function requestAudio(id:string,accessToken:string,confirmDownload=false):Promise<Source>{
 const transport=new StreamableHTTPClientTransport(new URL(RESOURCE),{requestInit:{headers:{Authorization:'Bearer '+accessToken},redirect:'error',cache:'no-store'}});
 const client=new Client({name:'sufipulse-studio',version:'1.0.0'});
 try{
  await client.connect(transport,{timeout:20000});
  const tools=await client.listTools(undefined,{timeout:15000});
  const tool=tools.tools.find(t=>t.name==='audio-download'||t.name==='audio_download');
  if(!tool)throw Error('OFFICIAL_AUDIO_TOOL_UNAVAILABLE');
  for(let attempt=0;attempt<2;attempt++){
   const result=await client.callTool({name:tool.name,arguments:{id,format:'mp3',confirm:confirmDownload&&attempt===0}},undefined,{timeout:60000});
   const r=result as {isError?:boolean;structuredContent?:unknown;content?:{type:string;text?:string}[]};
   const payload=r.structuredContent??r.content?.find(c=>c.type==='text')?.text;
   let value:any=payload;try{if(typeof value==='string')value=JSON.parse(value);}catch{}
   if(value?.status==='requires_credit')throw Error('DOWNLOAD_CREDIT_APPROVAL_REQUIRED');
   if(value?.status==='processing'&&attempt===0){await new Promise(resolve=>setTimeout(resolve,1200));continue;}
   if(r.isError)throw Error('AUDIO_SOURCE_UNAVAILABLE');
   return parseAuthorizedAudioResult(value);
  }
  throw Error('AUDIO_DOWNLOAD_PROCESSING');
 }finally{await client.close().catch(()=>{});}
}
export async function resolveRenewableAudio(id:string,force=false,confirmDownload=false):Promise<Source>{
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))throw Error('INVALID_SOURCE_ID');
 const grant=read<Grant>(grantFile);if(!grant)throw Error('SUNO_CONNECTION_REQUIRED');
 const cached=cache.get(id);if(!force&&cached&&cached.clientId===grant.clientId&&cached.expiresAt>Date.now()+60000)return cached;
 let source:Source;
 try{source=await requestAudio(id,await access(),confirmDownload);}
 catch(e){if((e as {code?:number;status?:number})?.code!==401&&(e as {status?:number})?.status!==401)throw e;source=await requestAudio(id,await access(true),confirmDownload);}
 if(read<Grant>(grantFile)?.clientId!==grant.clientId)throw Error("CONNECTION_CHANGED");
 if(cache.size>=100)cache.delete(cache.keys().next().value!);cache.set(id,{...source,clientId:grant.clientId});return source;
}
export async function fetchRenewableAudio(id:string,range:string,signal:AbortSignal){
 if(!/^bytes=\d+-\d*$/.test(range))throw Error('INVALID_PROBE_RANGE');
 for(let i=0;i<2;i++){
  const source=await resolveRenewableAudio(id,i===1);
  const response=await fetch(source.url,{headers:{Range:range},redirect:'error',cache:'no-store',signal});
  if([401,403,410].includes(response.status)&&i===0){await response.body?.cancel();cache.delete(id);continue;}
  if(response.status!==206||!/^audio\//i.test(response.headers.get('content-type')||'')||!response.headers.get('content-range')){await response.body?.cancel();throw Error('UPSTREAM_RANGE_UNAVAILABLE');}return response;
 }throw Error('SOURCE_UNAVAILABLE');
}
export async function probeRenewableAudio(id:string){
 const signal=AbortSignal.timeout(90000),checks=[];
 for(const range of ['bytes=0-4095','bytes=4096-8191']){
  const r=await fetchRenewableAudio(id,range,signal);const reader=r.body?.getReader();let bytes=0,head=Buffer.alloc(0);
  try{if(reader)while(bytes<4096){const q=await reader.read();if(q.done)break;bytes+=q.value.length;if(head.length<16)head=Buffer.concat([head,Buffer.from(q.value.subarray(0,16-head.length))]);}}finally{await reader?.cancel();}
  if(bytes!==4096||r.headers.get('content-range')?.startsWith(range.replace('bytes=','bytes ')+'/')!==true||range.startsWith('bytes=0-')&&!(head.toString('ascii',0,3)==='ID3'||head[0]===255&&(head[1]&224)===224))throw Error('AUDIO_PROBE_INVALID');
  checks.push({status:r.status,bytes,range});
 }return {passed:true,checks,permanentMediaBytes:0};
}
