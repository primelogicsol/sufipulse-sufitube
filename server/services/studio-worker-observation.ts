import 'server-only';
import fs from 'node:fs';
import type {WorkerState} from '@/lib/studio-recovery';
/** Read-only. A live or unverifiable PID is never treated as expired by age. */
export function observeWorkerLock(file:string):WorkerState{
 try{
  const st=fs.lstatSync(file);
  if(!st.isFile()||st.isSymbolicLink()||st.size>4096)return 'unknown';
  const owner=JSON.parse(fs.readFileSync(file,'utf8'));
  if(!Number.isSafeInteger(owner.pid)||owner.pid<=0)return 'unknown';
  try{process.kill(owner.pid,0);return 'live';}catch(e:any){return e?.code==='ESRCH'?'dead':'unknown';}
 }catch(e:any){return e?.code==='ENOENT'?'absent':'unknown';}
}
