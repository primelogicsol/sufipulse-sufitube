import 'server-only';
import {getReleaseReadStore} from '@/server/storage/release-read-backend';
import {toCanonicalCMSRelease} from '@/server/storage/release-dto';
import {pipelineDraftStorage} from '@/server/storage/pipeline-draft-storage';
import {privateProductionSourceStorage} from '@/server/storage/private-production-source-storage';
import {renewableSourceStatus} from '@/server/services/sufi-suno-renewable-source';
import {parseSufiWaveAsset,distributionIsPublic} from '@/lib/sufiwave-distribution';
import {studioGrant} from '@/server/studio-streams';
import {createHash} from 'node:crypto';
export async function getSufiWaveDistributionContext(id:string){
 if(!id||id.length>160||!/^[-a-zA-Z0-9_:.]+$/.test(id))return null;
 const raw=await getReleaseReadStore().getById(id);if(!raw)return null;
 const release=toCanonicalCMSRelease(raw),source=privateProductionSourceStorage.get(id),record=privateProductionSourceStorage.getSufiWaveDraft(id);
 const draftId=release.studioProduction?.draftId;
 const draft=draftId&&/^draft_\d+_[a-f0-9]+$/.test(draftId)?pipelineDraftStorage.getDraft(draftId):null;
 const studioBound=!!draft&&draft.downstreamStatus?.approvalStatus==='approved_for_publishing'&&(draft.downstreamStatus as {cmsReleaseId?:string}).cmsReleaseId===id;
 const candidates=new Set<string>();
 const add=(v:unknown)=>{try{const a=parseSufiWaveAsset(v);if(a)candidates.add(a);}catch{}};
 if(source)add(source.sourceAssetId);
 if(draft)for(const variant of Object.values(draft.variants||{}))if(variant.sourceAssetId)add(variant.sourceAssetId);
 const master=draft?.masterAudio,timeline=draft?.masterTimeline;
 const masterTimingBound=studioBound&&!!master?.sha256&&!!timeline&&(timeline as typeof timeline&{alignedToMasterSha256?:string}).alignedToMasterSha256===master.sha256&&Number.isFinite(master.durationSeconds)&&master.durationSeconds>0&&Math.abs(timeline.durationSeconds-master.durationSeconds)<.05;
 const lines=timeline?.lines?.filter(l=>!l.isProductionDirection&&l.text?.trim())||[];
 const fourLanguages=lines.length>0&&lines.every(l=>[l.urduNastaliq,l.romanUrdu,l.devanagariUrdu,l.englishTranslation].every(v=>typeof v==='string'&&!!v.trim()));
 const candidate=record?.sourceAssetId||(candidates.size===1?[...candidates][0]:'');
 return {record,candidate,candidateCount:candidates.size,sourceAlreadyLinked:!!source?.sourceAssetId,connection:renewableSourceStatus().connected,
  canonicalPublic:release.status==='published'&&release.visibility==='public',studioBound,masterTimingBound,fourLanguages,lineCount:lines.length,
  duration:master?.durationSeconds||source?.alignment?.durationSeconds||null,
  currentLegacyPublication:!!studioGrant(id)||source?.sufiwavePublication?.enabled===true,
  sourceMasterEquivalenceVerified:!!record?.sourceEquivalence&&record.sourceEquivalence.assetId===candidate&&record.sourceEquivalence.masterHash===master?.sha256&&!!timeline&&record.sourceEquivalence.timelineHash===createHash("sha256").update(JSON.stringify(timeline)).digest("hex"),publicationEnabled:distributionIsPublic(record)&&masterTimingBound&&fourLanguages&&!!record?.sourceEquivalence&&record.sourceEquivalence.masterHash===master?.sha256&&!!timeline&&record.sourceEquivalence.timelineHash===createHash("sha256").update(JSON.stringify(timeline)).digest("hex"),policy:'zero-persistent-song-media-v1'};
}
