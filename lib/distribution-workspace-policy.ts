export type WorkspaceKind='master'|'master_alias'|'prior_master'|'part_b_segment'|'part_b_preview'|'prior_audio'|'current_audio'|'isolated_vocals'|'source_audio'|'source_visual'|'distribution_derivative'|'metadata_or_evidence'|'unknown';
export function workspaceKind(rel:string,currentMasters:Set<string>,currentAudio:string):WorkspaceKind{
 const p=rel.replace(/\\/g,'/');
 if(currentMasters.has(p))return 'master';
 if(p===currentAudio)return 'current_audio';
 if(/^video\/(lyric_master|clean_cinematic)(_portrait)?\.mp4$/.test(p))return 'master_alias';
 if(/^video\/video_(lyric_master|clean_cinematic)_(landscape|portrait)_rev\d+\.mp4$/.test(p))return 'prior_master';
 if(/^video\/part_b_[a-f0-9]{64}\.mp4$/.test(p))return 'part_b_segment';
 if(/^video\/part_b_preview_(landscape|portrait)\.mp4$/.test(p))return 'part_b_preview';
 if(/^audio\/master_rev\d+\.wav$/.test(p))return 'prior_audio';
 if(/^alignment\/vocals\/master_rev\d+_\(Vocals\)_UVR-MDX-NET-Voc_FT\.wav$/.test(p))return 'isolated_vocals';
 if(/^audio\/var_[A-Za-z0-9_]+\.(wav|mp3)$/.test(p))return 'source_audio';
 if(/^video\/(thumbnail[^/]*\.(jpg|jpeg|png|webp)|(canva_part_[abc]|part_a_video)[^/]*\.mp4)$/.test(p))return 'source_visual';
 if(/^distribution-assets\/(clips|artwork)\/[a-f0-9]{64}\/(clip\.mp4|landscape\.png|portrait\.png|square\.png|feed\.png)$/.test(p))return 'distribution_derivative';
 if(/\.(json|txt|ass|srt|vtt|log|csv)$/i.test(p))return 'metadata_or_evidence';
 return 'unknown';
}
export function workspaceDisposition(kind:WorkspaceKind,referenced:boolean,currentSegment:boolean){
 if(referenced||currentSegment)return 'protected_dependency';
 if(['master','current_audio','source_audio','source_visual','metadata_or_evidence','unknown'].includes(kind))return 'protected';
 return 'review_after_campaign_closure';
}