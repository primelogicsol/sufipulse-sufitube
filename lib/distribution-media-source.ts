import type { MasterFormatKey } from './hybrid-studio-integrity';
import type { ClipRange } from './distribution-clip-selection';
export type SourceFact={sha256:string;size:number};
export type NativeSource={key:MasterFormatKey;sha256:string;width:number;height:number;offset:number;songDuration:number;dependencyFingerprint:string};
export type SourceCheck={ready:false;code:string}|{ready:true;source:NativeSource};
export function checkNativeSource(key:MasterFormatKey,info:any,fact:SourceFact|null,expectedFingerprint:string,songDuration:number,audioPolicy:string,studioReady:boolean,captionValid:boolean):SourceCheck{
 const block=(code:string):SourceCheck=>({ready:false,code});
 if(!info||!fact)return block('NATIVE_MASTER_MISSING');
 if(!info.dependencyFingerprint)return block('MASTER_DEPENDENCY_PROOF_MISSING');
 if(info.dependencyFingerprint!==expectedFingerprint||info.dependencyStale||info.subtitlesStale)return block('NATIVE_MASTER_STALE');
 if(!studioReady||!info.verified)return block('STUDIO_MASTER_NOT_READY');
 if(!/^[a-f0-9]{64}$/i.test(info.sha256||'')||fact.sha256!==info.sha256||fact.size<100000)return block('MASTER_CHECKSUM_MISMATCH');
 const portrait=key.endsWith('_portrait'),lyric=key.startsWith('lyric_master');
 if(info.width!==(portrait?1080:1920)||info.height!==(portrait?1920:1080))return block('NATIVE_DIMENSION_MISMATCH');
 if(info.hasBurnedSubtitles!==lyric||(lyric&&!captionValid))return block('CAPTION_PROOF_MISSING');
 if(!['suno_starts_at_part_b','preserve_part_a_audio','silence','ambient'].includes(audioPolicy))return block('UNSUPPORTED_AUDIO_OFFSET');
 const a=info.partASeconds,b=info.partBSeconds,c=info.partCSeconds,total=info.durationSeconds;
 if(![a,b,c,total,songDuration].every(Number.isFinite)||a<0||b<=0||c<0||songDuration<=0||Math.abs(b-songDuration)>.15||Math.abs(a+b+c-total)>.15)return block('MASTER_BOUNDARY_MISMATCH');
 return {ready:true,source:{key,sha256:fact.sha256,width:info.width,height:info.height,offset:a,songDuration,dependencyFingerprint:expectedFingerprint}};
}
export function nativeVideoRange(source:NativeSource,range:ClipRange){
 if(!Number.isFinite(range.start)||!Number.isFinite(range.end)||range.start<0||range.end<=range.start||range.end>source.songDuration||range.end-range.start>90.001)throw new Error('CLIP_OUTSIDE_SONG');
 return {start:Math.round((source.offset+range.start)*1000)/1000,end:Math.round((source.offset+range.end)*1000)/1000,duration:Math.round((range.end-range.start)*1000)/1000};
}