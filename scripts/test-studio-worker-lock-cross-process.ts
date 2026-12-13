import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {acquireStudioWorkerLock,releaseStudioWorkerLock} from '../server/services/studio-worker-lock';
import {observeWorkerLock} from '../server/services/studio-worker-observation';
if(process.argv[3]==='--child'||process.env.SUFI_WORKER_TEST_CHILD==='1'){
 const file=process.env.SUFI_WORKER_TEST_FILE!;
 process.exitCode=acquireStudioWorkerLock(file)?0:17;
}else{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-lock-cross-'));
 try{
  const file=path.join(root,'worker.lock');
  const child=()=>spawnSync(process.execPath,['--conditions','react-server','scripts/run-server-ts.cjs','scripts/test-studio-worker-lock-cross-process.ts'],{env:{...process.env,SUFI_WORKER_TEST_CHILD:'1',SUFI_WORKER_TEST_FILE:file},timeout:15000,windowsHide:true});
  assert.equal(acquireStudioWorkerLock(file),true);
  assert.equal(child().status,17);
  releaseStudioWorkerLock(file);
  assert.equal(child().status,0);
  assert.equal(observeWorkerLock(file),'dead');
  assert.equal(acquireStudioWorkerLock(file),true);
  releaseStudioWorkerLock(file);
  assert.equal(observeWorkerLock(file),'absent');
  console.log('PASS competing process exclusion and dead-child lock recovery (6 assertions)');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
}
