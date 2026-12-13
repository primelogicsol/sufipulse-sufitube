import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {MASTER_FORMAT_KEYS} from '../lib/hybrid-studio-integrity';
import {createArchiveState,inspectArchiveState,restoreArchiveState} from '../server/services/distribution-archive-state';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'urie-archive-state-')),drafts=path.join(root,'drafts'),archive=path.join(root,'archive'),draftId='draft_123_abcd',draft=path.join(drafts,draftId),video=path.join(draft,'video');
const prev=process.env.SUFIPULSE_ARCHIVE_MAINTENANCE_ENABLED;
let count=0;function test(name:string,f:()=>void){f();count++;console.log('PASS '+name);}
try{
 fs.mkdirSync(video,{recursive:true});fs.mkdirSync(archive);
 const metadata=path.join(draft,'draft.json');fs.writeFileSync(metadata,'unchanged metadata');
 const masters=MASTER_FORMAT_KEYS.map(key=>{const name='video_'+key+'_rev1.mp4',data=Buffer.from('fixture:'+key);fs.writeFileSync(path.join(video,name),data);return {key,name,size:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex')};});
 const binding={draftId,releaseId:'r1',videoId:'AbCdEf12345',masters};
 delete process.env.SUFIPULSE_ARCHIVE_MAINTENANCE_ENABLED;
 test('maintenance disabled by default',()=>assert.throws(()=>createArchiveState(drafts,archive,binding),/DISABLED/));
 process.env.SUFIPULSE_ARCHIVE_MAINTENANCE_ENABLED='true';
 test('missing sidecar not archived',()=>assert.equal(inspectArchiveState(drafts,archive,binding).state,'not_archived'));
 test('incomplete master set blocked',()=>assert.throws(()=>createArchiveState(drafts,archive,{...binding,masters:masters.slice(0,3)})));
 test('archive nested in workspace rejected',()=>assert.throws(()=>createArchiveState(drafts,video,binding),/ROOT_NOT_SEPARATE/));
 const manifest=createArchiveState(drafts,archive,binding),archiveDir=path.join(archive,draftId,manifest.archiveId);
 test('four exact masters copied and local files retained',()=>{assert.equal(inspectArchiveState(drafts,archive,binding).state,'local_and_archived');assert.equal(inspectArchiveState(drafts,archive,binding).independentVolume,false);});
 test('repeated archive is idempotent',()=>assert.deepEqual(createArchiveState(drafts,archive,binding),manifest));
 test('different release binding rejected',()=>assert.throws(()=>inspectArchiveState(drafts,archive,{...binding,releaseId:'r2'}),/BINDING_MISMATCH/));
 test('maintenance lock refuses concurrent copy',()=>{const lock=path.join(draft,'.distribution-archive.lock');fs.writeFileSync(lock,'active');try{assert.throws(()=>createArchiveState(drafts,archive,binding),/LOCKED/);}finally{fs.unlinkSync(lock);}});
 fs.unlinkSync(path.join(video,masters[0].name)); // fixture only
 test('partial eviction recognized from actual bytes',()=>assert.equal(inspectArchiveState(drafts,archive,binding).state,'partial_eviction_recovery_required'));
 test('partial recovery restores missing master',()=>assert.deepEqual(restoreArchiveState(drafts,archive,binding),{restored:1,state:'local_and_archived'}));
 for(const m of masters)fs.unlinkSync(path.join(video,m.name)); // fixture only
 test('fully archived state recognized',()=>assert.equal(inspectArchiveState(drafts,archive,binding).state,'archived'));
 test('all four restore exactly',()=>assert.deepEqual(restoreArchiveState(drafts,archive,binding),{restored:4,state:'local_and_archived'}));
 test('second restore is no-op',()=>assert.equal(restoreArchiveState(drafts,archive,binding).restored,0));
 const p=path.join(video,masters[0].name),good=fs.readFileSync(p);fs.writeFileSync(p,Buffer.alloc(good.length,0));
 test('conflicting local bytes never overwritten',()=>{assert.equal(inspectArchiveState(drafts,archive,binding).state,'recovery_required');assert.throws(()=>restoreArchiveState(drafts,archive,binding),/BLOCKED/);assert.deepEqual(fs.readFileSync(p),Buffer.alloc(good.length,0));});
 fs.writeFileSync(p,good);
 const q=path.join(archiveDir,masters[0].name);fs.writeFileSync(q,Buffer.alloc(good.length,0));
 test('same-size corrupted archive blocks recovery',()=>{assert.equal(inspectArchiveState(drafts,archive,binding).state,'recovery_required');assert.throws(()=>restoreArchiveState(drafts,archive,binding),/BLOCKED/);});
 test('draft metadata untouched',()=>assert.equal(fs.readFileSync(metadata,'utf8'),'unchanged metadata'));
 console.log('PASSED '+count+' archive state checks');
}finally{if(prev===undefined)delete process.env.SUFIPULSE_ARCHIVE_MAINTENANCE_ENABLED;else process.env.SUFIPULSE_ARCHIVE_MAINTENANCE_ENABLED=prev;fs.rmSync(root,{recursive:true,force:true});}