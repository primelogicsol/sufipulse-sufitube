import assert from 'node:assert/strict';
import {checkNativeSource,nativeVideoRange} from '../lib/distribution-media-source';
const sha='a'.repeat(64),fp='b'.repeat(32),fact={sha256:sha,size:1000000};
const info={sha256:sha,dependencyFingerprint:fp,verified:true,width:1080,height:1920,hasBurnedSubtitles:true,partASeconds:5,partBSeconds:324,partCSeconds:608,durationSeconds:937};
const check=(i:any=info,f:any=fact,ready=true,caption=true,policy='suno_starts_at_part_b')=>checkNativeSource('lyric_master_portrait',i,f,fp,324,policy,ready,caption);
let n=0;
function test(name:string,fn:()=>void){fn();n++;console.log('PASS '+name);}
function deny(r:ReturnType<typeof check>,code:string){assert.deepEqual(r,{ready:false,code})}
test('native portrait with exact proof',()=>{const r=check();assert.equal(r.ready,true);if(r.ready){assert.deepEqual(nativeVideoRange(r.source,{start:91.28,end:105.82}),{start:96.28,end:110.82,duration:14.54});assert.throws(()=>nativeVideoRange(r.source,{start:320,end:330}),/OUTSIDE_SONG/);}});
test('missing fingerprint',()=>deny(check({...info,dependencyFingerprint:undefined}),'MASTER_DEPENDENCY_PROOF_MISSING'));
test('changed dependency',()=>deny(check({...info,dependencyFingerprint:'other'}),'NATIVE_MASTER_STALE'));
test('stale captions',()=>deny(check({...info,subtitlesStale:true}),'NATIVE_MASTER_STALE'));
test('no landscape substitution',()=>deny(check({...info,width:1920,height:1080}),'NATIVE_DIMENSION_MISMATCH'));
test('missing file',()=>deny(check(info,null),'NATIVE_MASTER_MISSING'));
test('checksum mismatch',()=>deny(check(info,{...fact,sha256:'wrong'}),'MASTER_CHECKSUM_MISMATCH'));
test('failed Studio gate',()=>deny(check(info,fact,false),'STUDIO_MASTER_NOT_READY'));
test('missing captions',()=>deny(check({...info,hasBurnedSubtitles:false}),'CAPTION_PROOF_MISSING'));
test('invalid caption report',()=>deny(check(info,fact,true,false),'CAPTION_PROOF_MISSING'));
test('unsupported opening audio',()=>deny(check(info,fact,true,true,'suno_starts_at_part_a'),'UNSUPPORTED_AUDIO_OFFSET'));
test('incorrect Part B duration',()=>deny(check({...info,partBSeconds:323}),'MASTER_BOUNDARY_MISMATCH'));
test('native clean master remains caption-free',()=>assert.equal(checkNativeSource('clean_cinematic_portrait',{...info,hasBurnedSubtitles:false},fact,fp,324,'suno_starts_at_part_b',true,false).ready,true));
console.log('PASSED '+n+' tests');