import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {observeWorkerLock} from './studio-worker-observation';
const shared=globalThis as typeof globalThis & {__studioWorkerTokens?:Map<string,string>};
const tokens=shared.__studioWorkerTokens??=new Map<string,string>();
/** Serialize acquisition/reclamation on a single filesystem. A crashed claim
 * guard is intentionally fail-closed; no automatic unsafe guard removal. */
export function acquireStudioWorkerLock(file:string){
 const guard=file+'.claim.lock';
 fs.mkdirSync(path.dirname(file),{recursive:true});
 let fd:number;
 try{fd=fs.openSync(guard,'wx');}catch{return false;}
 try{
  fs.writeFileSync(fd,JSON.stringify({pid:process.pid}));
  const state=observeWorkerLock(file);
  if(state==='live'||state==='unknown')return false;
  if(state==='dead')fs.unlinkSync(file);
  const token=crypto.randomUUID();
  const owner=fs.openSync(file,'wx');
  try{fs.writeFileSync(owner,JSON.stringify({pid:process.pid,token,startedAt:new Date().toISOString()}));}finally{fs.closeSync(owner);}
  tokens.set(file,token);
  return true;
 }catch{return false;}
 finally{fs.closeSync(fd);try{fs.unlinkSync(guard);}catch{}}
}
export function releaseStudioWorkerLock(file:string){
 const token=tokens.get(file);
 if(!token)return;
 try{const owner=JSON.parse(fs.readFileSync(file,'utf8'));if(owner.pid===process.pid&&owner.token===token)fs.unlinkSync(file);}catch{}
 finally{tokens.delete(file);}
}
export function studioWorkerBusy(file:string){
 const guard=observeWorkerLock(file+'.claim.lock');
 const state=observeWorkerLock(file);
 return guard!=='absent'||state==='live'||state==='unknown';
}
