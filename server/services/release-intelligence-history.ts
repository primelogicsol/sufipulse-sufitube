import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {HistorySnapshot} from '@/lib/release-intelligence-trends';
export function validateYouTubeSnapshot(s:any):HistorySnapshot{
 if(s?.version!==1||typeof s.observedAt!=='string'||!Number.isFinite(Date.parse(s.observedAt))||new Date(s.observedAt).toISOString()!==s.observedAt||!Array.isArray(s.observations)||s.observations.length>1000||s.observations.some((o:any)=>o?.source!=='youtube_data_api_v3_videos_statistics'||o.platform!=='youtube'||o.kind!=='registered_video'||o.metric!=='video_views'||o.verified!==true||o.observedAt!==s.observedAt||!Number.isSafeInteger(o.value)||o.value<0||!o.releaseId||!/^[A-Za-z0-9_-]{11}$/.test(o.remoteId)))throw Error('ANALYTICS_SNAPSHOT_INVALID');
 return s;
}
const historyDir=(file:string)=>path.join(path.dirname(file),'history');
/** Preserve the first genuine sample of each UTC day; no manufactured baselines. */
export function archiveDailySnapshot(file:string,s:HistorySnapshot){
 validateYouTubeSnapshot(s);
 const root=historyDir(file),p=path.join(root,s.observedAt.slice(0,10)+'.json');
 fs.mkdirSync(root,{recursive:true});
 if(fs.existsSync(p)){const old=validateYouTubeSnapshot(JSON.parse(fs.readFileSync(p,'utf8')));if(old.observedAt.slice(0,10)!==s.observedAt.slice(0,10))throw Error('HISTORY_DATE_MISMATCH');return false;}
 const tmp=p+'.'+crypto.randomUUID()+'.tmp';
 try{
  fs.writeFileSync(tmp,JSON.stringify(s),{flag:'wx',mode:0o600});
  // Caller holds the same exclusive refresh lock for archive and latest write.
  fs.renameSync(tmp,p);return true;
 }finally{fs.rmSync(tmp,{force:true});}
}
export function readHistory(file:string,now:number){
 const root=historyDir(file);if(!fs.existsSync(root))return [];
 const names=fs.readdirSync(root).filter(n=>/^\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().slice(-40);
 return names.map(n=>{const s=validateYouTubeSnapshot(JSON.parse(fs.readFileSync(path.join(root,n),'utf8')));if(n!==s.observedAt.slice(0,10)+'.json'||Date.parse(s.observedAt)>now)throw Error('HISTORY_DATE_MISMATCH');return s;});
}