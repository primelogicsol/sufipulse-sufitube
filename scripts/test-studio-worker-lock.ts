import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {acquireStudioWorkerLock,releaseStudioWorkerLock,studioWorkerBusy} from '../server/services/studio-worker-lock';
import {observeWorkerLock} from '../server/services/studio-worker-observation';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-worker-'));
try{
 const p=path.join(root,'worker.lock');
 assert.equal(acquireStudioWorkerLock(p),true);
 assert.equal(acquireStudioWorkerLock(p),false);
 const old=new Date(Date.now()-86400000);fs.utimesSync(p,old,old);
 assert.equal(studioWorkerBusy(p),true);
 assert.equal(observeWorkerLock(p),'live');
 const child=spawnSync(process.execPath,['-e',''],{windowsHide:true});
 assert.ok(child.pid&&child.status===0);
 releaseStudioWorkerLock(p);assert.equal(fs.existsSync(p),false);
 fs.writeFileSync(p,JSON.stringify({pid:child.pid}));
 assert.equal(observeWorkerLock(p),'dead');
 assert.equal(studioWorkerBusy(p),false);
 assert.equal(acquireStudioWorkerLock(p),true);
 assert.equal(observeWorkerLock(p),'live');
 // A stale owner cannot release a replaced token.
 fs.writeFileSync(p,JSON.stringify({pid:process.pid,token:'different'}));
 releaseStudioWorkerLock(p);assert.equal(fs.existsSync(p),true);
 fs.unlinkSync(p);
 fs.writeFileSync(p,'invalid');
 assert.equal(acquireStudioWorkerLock(p),false);assert.equal(fs.readFileSync(p,'utf8'),'invalid');fs.unlinkSync(p);
 fs.writeFileSync(p+'.claim.lock',JSON.stringify({pid:child.pid}));
 assert.equal(studioWorkerBusy(p),true);assert.equal(acquireStudioWorkerLock(p),false);
 assert.equal(fs.existsSync(p+'.claim.lock'),true);
 console.log('PASSED 15 worker lock ownership checks (live age, dead PID reclaim, token ownership, corrupt lock, abandoned claim guard)');
}finally{fs.rmSync(root,{recursive:true,force:true});}
