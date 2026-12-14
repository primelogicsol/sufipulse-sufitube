import 'server-only';
import { after } from 'next/server';
import type { CMSRelease } from '@/lib/cms-storage';
import { getReleaseReadStore } from '@/server/storage/release-read-backend';
import { toCanonicalCMSRelease } from '@/server/storage/release-dto';
import { publishPremiereNotice, premiereEmailReady, sendPremiereBatch } from './premiere-alerts';

function videoStage(r:CMSRelease|null|undefined):'announced'|'live'|'released'|null{
 if(!r||r.status!=='published'||r.visibility!=='public'||r.premiereVisibility!=='public'||r.premiereEnabled===false)return null;
 const when=r.premiereDateTba?NaN:Date.parse(r.officialReleaseAt||r.premiereDate||'');
 if(r.releaseLifecycle==='released'||r.premiereStatus==='completed'||(Number.isFinite(when)&&when<=Date.now())){
  return (r.youtubeId||r.youtubeUrl)&&Number.isFinite(when)&&Date.now()-when>=0&&Date.now()-when<=48*3600000?'released':null;
 }
 if(r.premiereStatus==='live')return 'live';
 return ['upcoming','teaser_live','premiere_scheduled'].includes(r.releaseLifecycle||'')?'announced':null;
}
function scheduleEmail(result:{id:string;duplicate:boolean}){
 if(!result.duplicate&&premiereEmailReady())after(async()=>{try{await sendPremiereBatch(result.id);}catch{console.error('[premiere-alerts] queued email batch unavailable');}});
}
// Publication side effects never block or roll back an already approved public release.
export function onVideoPremierePublication(current:CMSRelease,previous:CMSRelease|null|undefined,actor:string){
 try{
  const stage=videoStage(current);
  if(!stage||stage===videoStage(previous))return;
  const title=String(current.title||'').trim().replace(/[\r\n]+/g,' ').slice(0,160);
  if(!title)return;
  const message=stage==='released'?'This SufiTube premiere is now available. Open the Premiere Room to watch the official release.':stage==='live'?'The SufiTube premiere is now live. Open the Premiere Room to watch.':'A new SufiTube premiere has been announced. Open the Premiere Room for the latest screening details.';
  scheduleEmail(publishPremiereNotice({platform:'sufitube',title,message,actor,eventKey:'video:'+current.id+':'+stage}));
 }catch{console.error('[premiere-alerts] video publication notification unavailable');}
}
export async function onAudioPremierePublication(releaseId:string,actor:string){
 try{
  const raw=await getReleaseReadStore().getById(releaseId);
  if(!raw)return;
  const r=toCanonicalCMSRelease(raw),stage=videoStage(r);
  // The audio source must already have passed its independent SufiWave publication gate.
  // The homepage first-listen catalogue only includes active public premieres.
  if(stage!=='announced'&&stage!=='live')return;
  const title=String(r.title||'').trim().replace(/[\r\n]+/g,' ').slice(0,160);if(!title)return;
  scheduleEmail(publishPremiereNotice({platform:'sufiwave',title,message:'An authorized SufiWave first listen is now available. Open the Premiere Room for the latest audio preview.',actor,eventKey:'audio:'+r.id+':first-listen'}));
 }catch{console.error('[premiere-alerts] audio publication notification unavailable');}
}
