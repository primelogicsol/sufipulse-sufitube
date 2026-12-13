import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {workspaceKind,workspaceDisposition} from '../lib/distribution-workspace-policy';
import {inspectWorkspace,collectReferences} from '../server/services/distribution-workspace-lifecycle';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'sufi-workspace-')),master='video/video_lyric_master_landscape_rev2.mp4',audio='audio/master_rev2.wav',masters=new Set([master]),h='a'.repeat(64);
let n=0;function test(name:string,f:()=>void){f();n++;console.log('PASS '+name)}
try{
 const kind=(p:string)=>workspaceKind(p,masters,audio);
 test('current canonical master protected',()=>assert.equal(kind(master),'master'));
 test('legacy fallback duplicate recognized',()=>assert.equal(kind('video/lyric_master.mp4'),'master_alias'));
 test('older revision distinguished',()=>assert.equal(kind('video/video_lyric_master_landscape_rev1.mp4'),'prior_master'));
 test('current audio protected',()=>assert.equal(kind(audio),'current_audio'));
 test('older audio distinguished',()=>assert.equal(kind('audio/master_rev1.wav'),'prior_audio'));
 test('original variant protected',()=>assert.equal(kind('audio/var_123_ab_suno.wav'),'source_audio'));
 test('authorized variant protected',()=>assert.equal(kind('audio/var_123_ab_authorized.wav'),'source_audio'));
 test('source visual protected',()=>assert.equal(kind('video/canva_part_c_123.mp4'),'source_visual'));
 test('thumbnail protected',()=>assert.equal(kind('video/thumbnail.jpg'),'source_visual'));
 test('exact segment name recognized',()=>assert.equal(kind('video/part_b_'+h+'.mp4'),'part_b_segment'));
 test('isolated vocals recognized',()=>assert.equal(kind('alignment/vocals/master_rev1_(Vocals)_UVR-MDX-NET-Voc_FT.wav'),'isolated_vocals'));
 test('evidence and subtitles protected',()=>assert.equal(kind('subtitles/en.vtt'),'metadata_or_evidence'));
 test('unknown media remains protected',()=>assert.equal(workspaceDisposition(kind('video/unknown.mp4'),false,false),'protected'));
 test('current referenced preview protected',()=>assert.equal(workspaceDisposition('part_b_preview',true,false),'protected_dependency'));
 test('current hash segment protected implicitly',()=>assert.equal(workspaceDisposition('part_b_segment',false,true),'protected_dependency'));
 test('unreferenced intermediate not deletion authorization',()=>assert.equal(workspaceDisposition('prior_audio',false,false),'review_after_campaign_closure'));
 for(const rel of [master,'video/lyric_master.mp4','video/part_b_preview_landscape.mp4',audio,'audio/master_rev1.wav','draft.json','alignment/extra.json']){
  const p=path.join(root,rel);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,rel.endsWith('.json')?'{}':rel===master||rel==='video/lyric_master.mp4'?'same master':'fixture');
 }
 const sha=crypto.createHash('sha256').update('same master').digest('hex'),d={video:{formats:{lyric_master_landscape:{outputPath:path.join(root,master),sha256:sha}}},masterAudio:{filePath:path.join(root,audio)}};
 fs.writeFileSync(path.join(root,'alignment/extra.json'),JSON.stringify({previous:path.join(root,'audio/master_rev1.wav')}));
 test('nested references identified',()=>assert.ok(collectReferences(d,root).has(master)));
 test('other JSON protects historical dependency',()=>{const r=inspectWorkspace(root,d);assert.equal(r.review.files,2);assert.equal(r.eligibleBytes,0)});
 test('exact alias checksum verified',()=>assert.equal(inspectWorkspace(root,d,true).aliases.verifiedFiles,1));
 fs.writeFileSync(path.join(root,'video/lyric_master.mp4'),'corruption!');
 test('same-size alias mismatch not verified',()=>assert.equal(inspectWorkspace(root,d,true).aliases.verifiedFiles,0));
 fs.writeFileSync(path.join(root,'alignment/extra.json'),'bad json');
 test('incomplete metadata scan warns and still zero eligibility',()=>{const r=inspectWorkspace(root,d);assert.ok(r.warnings.includes('METADATA_SCAN_INCOMPLETE'));assert.equal(r.eligibleBytes,0)});
 console.log('PASSED '+n+' workspace checks');
}finally{fs.rmSync(root,{recursive:true,force:true});}