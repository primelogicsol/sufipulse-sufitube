import 'server-only';
import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {db} from '@/server/db/pool';
type Claims={id:string;releaseId:string;revision:number;exp:number};
const signature=(p:string)=>{const k=process.env.PRIVATE_PRODUCTION_ENCRYPTION_KEY||process.env.JWT_SECRET;if(!k)throw Error('SESSION_SIGNING_UNAVAILABLE');return createHmac('sha256',k).update('swlie-v1:'+p).digest('base64url');};
export function signWaveSession(c:Claims){const p=Buffer.from(JSON.stringify(c)).toString('base64url');return p+'.'+signature(p);}
export function verifyWaveSession(token:unknown,now=Date.now()):Claims|null{
 if(typeof token!=='string'||token.length>1024)return null;
 try{const [p,s,...extra]=token.split('.');if(!p||!s||extra.length)return null;const a=Buffer.from(s),b=Buffer.from(signature(p));if(a.length!==b.length||!timingSafeEqual(a,b))return null;
 const c=JSON.parse(Buffer.from(p,'base64url').toString('utf8'));if(typeof c.id!=='string'||!/^[0-9a-f-]{36}$/.test(c.id)||typeof c.releaseId!=='string'||!Number.isSafeInteger(c.revision)||!Number.isSafeInteger(c.exp)||c.exp<=now)return null;return c;
 }catch{return null;}
}
export async function startWaveSession(releaseId:string,revision:number,duration:number){
 const id=randomUUID(),seconds=Math.ceil(duration);if(!Number.isSafeInteger(seconds)||seconds<=0||seconds>7200)throw Error('INVALID_DURATION');
 const token=signWaveSession({id,releaseId,revision,exp:Date.now()+7200000});
 await db.query('INSERT INTO sufiwave_listening_sessions(id,release_id,duration_seconds) VALUES($1,$2,$3)',[id,releaseId,seconds]);return {token};
}
export async function updateWaveSession(c:Claims,listened:number,ended:boolean){
 if(!Number.isFinite(listened)||listened<0||listened>7200||typeof ended!=='boolean')throw Error('INVALID_LISTENING_UPDATE');
 const r=await db.query("UPDATE sufiwave_listening_sessions SET listened_seconds=GREATEST(listened_seconds,LEAST($3::double precision,duration_seconds,GREATEST(0,EXTRACT(EPOCH FROM (now()-started_at)))::double precision)), updated_at=now(), completed=completed OR ($4::boolean AND LEAST($3::double precision,GREATEST(0,EXTRACT(EPOCH FROM (now()-started_at)))::double precision)>=GREATEST(0.95*duration_seconds,duration_seconds-2)), ended_at=CASE WHEN $4::boolean THEN now() ELSE ended_at END WHERE id=$1 AND release_id=$2 AND ended_at IS NULL RETURNING id",[c.id,c.releaseId,listened,ended]);return r.rowCount===1;
}
export async function recordWaveDownload(releaseId:string){await db.query("INSERT INTO sufiwave_distribution_events(id,release_id,event_type) VALUES($1,$2,'download_delivered')",[randomUUID(),releaseId]);}
