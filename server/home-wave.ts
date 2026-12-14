import 'server-only';
import {getReleaseReadStore} from '@/server/storage/release-read-backend';
import {toCanonicalCMSRelease} from '@/server/storage/release-dto';
import {privateProductionSourceStorage} from '@/server/storage/private-production-source-storage';
import {distributionIsPublic} from '@/lib/sufiwave-distribution';
import {loadVerifiedStudioSource} from '@/server/services/sufiwave-studio-pilot';
import type {WaveTrack} from '@/app/(public)/sufiwave/SufiWaveCatalogue';
export async function getPublishedWaveSource(slug:string){
 if(!slug||slug.length>200)return null;
 const raw=await getReleaseReadStore().getBySlug(slug);if(!raw)return null;
 const r=toCanonicalCMSRelease(raw);
 if(r.slug!==slug||r.status!=='published'||r.visibility!=='public'||!r.studioProduction?.draftId)return null;
 const record=privateProductionSourceStorage.getSufiWaveDraft(r.id);if(!distributionIsPublic(record))return null;
 try{const verified=await loadVerifiedStudioSource(r.studioProduction.draftId);if(verified.record.revision!==record.revision||!distributionIsPublic(verified.record))return null;return {release:r,record:verified.record,proof:verified.proof,preview:verified.preview};}catch{return null;}
}
export async function loadCatalogue():Promise<(WaveTrack&{releaseId:string})[]>{
 const grants=privateProductionSourceStorage.listSufiWaveDrafts().filter(r=>distributionIsPublic(r));
 const tracks=await Promise.all(grants.map(async g=>{
 const raw=await getReleaseReadStore().getById(g.releaseId);if(!raw?.slug)return null;
 const source=await getPublishedWaveSource(raw.slug);if(!source)return null;
 const {release:r,record,preview:p}=source;
 const lyrics={urdu:p.cues.map(c=>c.text.ur),roman_urdu:p.cues.map(c=>c.text['en-rom']),hindi:p.cues.map(c=>c.text.hi),english:p.cues.map(c=>c.text.en)};
 const vocalist=typeof r.vocalist==='string'?r.vocalist:r.vocalist?.public_name||r.vocalist?.name;
 return {releaseId:r.id,slug:p.slug,title:p.title,artist:r.publicCredits?.artistic?.leadVocalist||vocalist||'SufiPulse Studio USA',artwork:p.artwork,youtubeUrl:p.youtubeUrl,published:record.publishedAt!,duration:p.duration,lyrics,cues:p.cues,shareEnabled:record.sharingRequested===true,audioUrl:'/api/public/sufiwave/play?track='+encodeURIComponent(p.slug),downloadUrl:record.downloadRequested?'/api/public/sufiwave/download?track='+encodeURIComponent(p.slug):undefined};
 }));
 return tracks.filter((x):x is NonNullable<typeof x>=>x!==null);
}
