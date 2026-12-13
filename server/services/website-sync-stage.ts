import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import {verifyReleasePackage,planReleaseImport,type ReleasePackage} from './website-release-package';
import {assertPlainDirectory} from './distribution-storage-inventory';
import {CAPTION_TRACKS,chooseCaption,captionMatches} from './youtube-delivery-recovery';
import {LANGUAGES} from '@/lib/distribution-website-proof';
export function expectedWebsiteSrt(r:any,lang:string){
 if(!LANGUAGES.includes(lang as any))throw Error('CAPTION_LANGUAGE_INVALID');
 return r.subtitleCues.filter((c:any)=>c.active!==false).map((c:any,i:number)=>[String(i+1),c.startTime.replace('.',',')+' --> '+c.endTime.replace('.',','),r.subtitleTranslations[lang][c.id]].join('\n')).join('\n\n')+'\n';
}
const langMap={ur:'ur',en:'en','en-rom':'en-rom','ur-deva':'hi'} as const;
export async function verifyWebsiteSyncRemote(r:any,get:(resource:string)=>Promise<Response>,channel:string){
 const video=await get('videos?part=id,snippet,status&id='+encodeURIComponent(r.youtubeId));
 if(!video.ok)throw Error('YOUTUBE_PROOF_UNAVAILABLE');
 const v=(await video.json()).items?.find((i:any)=>i.id===r.youtubeId);
 if(!v||v.snippet?.channelId!==channel||v.snippet?.liveBroadcastContent!=='none'||v.status?.privacyStatus!=='public'||v.status?.uploadStatus!=='processed'||v.status?.embeddable!==true)throw Error('YOUTUBE_PUBLIC_PROOF_REQUIRED');
 const inventory=await get('captions?part=id,snippet&videoId='+encodeURIComponent(r.youtubeId));
 if(!inventory.ok)throw Error('CAPTION_INVENTORY_UNAVAILABLE');
 const items=(await inventory.json()).items;
 const proofs=[];
 for(const [code,t] of Object.entries(CAPTION_TRACKS)){
  const track=chooseCaption(items,r.youtubeId,t);
  if(!track||track.snippet.status!=='serving')throw Error('CAPTION_READBACK_REQUIRED');
  const remote=await get('captions/'+encodeURIComponent(track.id)+'?tfmt=srt');
  if(!remote.ok||!captionMatches(expectedWebsiteSrt(r,langMap[code as keyof typeof langMap]),await remote.text()))throw Error('CAPTION_CONTENT_REVIEW_REQUIRED');
  proofs.push({code,remoteId:track.id});
 }
 return {videoId:r.youtubeId,captionCount:proofs.length,verifiedAt:new Date().toISOString()};
}
export async function validateSyncImage(p:ReleasePackage){
 const {bytes}=verifyReleasePackage(p);
 const image=sharp(bytes,{limitInputPixels:24000000,failOn:'error'});
 const m=await image.metadata();
 if(!m.width||!m.height||m.width<200||m.height<100||(m.pages||1)!==1||m.format!==(p.artwork.ext==='jpg'?'jpeg':p.artwork.ext))throw Error('ARTWORK_DECODE_INVALID');
 await image.stats();
}
export async function stageWebsitePackage(root:string,p:ReleasePackage,catalog:any[],verify:(r:any)=>Promise<{videoId:string;captionCount:number;verifiedAt:string}>){
 const {release}=verifyReleasePackage(p);
 const plan=planReleaseImport(catalog,p);
 if(plan.state==='conflict_review_required')throw Error('CATALOG_CONFLICT_REVIEW_REQUIRED');
 await validateSyncImage(p);
 const proof=await verify(release);
 if(proof.videoId!==release.youtubeId||proof.captionCount!==4||!Number.isFinite(Date.parse(proof.verifiedAt))||Math.abs(Date.now()-Date.parse(proof.verifiedAt))>300000)throw Error('REMOTE_PROOF_REQUIRED');
 assertPlainDirectory(root);
 const dir=path.join(root,'website-sync-inbox');try{fs.mkdirSync(dir,{mode:0o700});}catch(e:any){if(e?.code!=='EEXIST')throw e;}
 assertPlainDirectory(dir);
 const file=path.join(dir,p.digest+'.json');
 const receipt={state:'staged_not_published' as const,releaseId:release.id,videoId:release.youtubeId,digest:p.digest,captionCount:4,verifiedAt:proof.verifiedAt};
 const data=JSON.stringify({package:p,receipt});
 const tmp=path.join(dir,crypto.randomUUID()+'.tmp');
 try{
  const fd=fs.openSync(tmp,'wx',0o600);try{fs.writeFileSync(fd,data);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  try{fs.linkSync(tmp,file);}catch(e:any){if(e?.code!=='EEXIST')throw e;
   const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>16*1024*1024)throw Error('INBOX_CONFLICT');
   const existing=JSON.parse(fs.readFileSync(file,'utf8'));const prior=verifyReleasePackage(existing.package);
   if(existing.package.digest!==p.digest||prior.release.id!==release.id||existing.receipt?.digest!==p.digest||existing.receipt?.state!=='staged_not_published')throw Error('INBOX_CONFLICT');
   return {...receipt,state:'already_staged' as const};
  }
 }finally{fs.rmSync(tmp,{force:true});}
 return receipt;
}
