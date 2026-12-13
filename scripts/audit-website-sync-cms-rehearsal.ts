import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {createReleasePackage,planReleaseImport} from '../server/services/website-release-package';
import {parseCoverPath} from '../lib/distribution-website-proof';
const canonical=(v:any):string=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
async function main(){
 const repo=process.cwd(),id=process.argv[3];if(!id)throw Error('RELEASE_ID_REQUIRED');
 const r=JSON.parse(fs.readFileSync(path.join(repo,'.data/cms-releases.json'),'utf8')).find((x:any)=>x.id===id);
 const cover=parseCoverPath(r.thumbnailUrl,r.slug);if(!cover)throw Error('COVER_REQUIRED');
 const p=createReleasePackage(r,fs.readFileSync(path.join(repo,'.data/release-artwork',cover.sha+'.'+cover.ext)));
 const read=(name:string)=>{
  const a=spawnSync('ssh',['-i','deploy_key','-o','IdentitiesOnly=yes','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=8','root@66.179.81.46','docker exec sufipulse-new-app cat /app/.data/'+name],{cwd:repo,maxBuffer:32*1024*1024,timeout:30000,windowsHide:true});
  if(a.status!==0)throw Error('TARGET_SNAPSHOT_UNAVAILABLE');
  return a.stdout;
 };
 const files=['cms-releases.json','joins.json','registries.json'];
 const snapshots=Object.fromEntries(files.map(f=>[f,read(f)]));
 const catalog=JSON.parse(snapshots['cms-releases.json'].toString('utf8')),joins=JSON.parse(snapshots['joins.json'].toString('utf8'));
 if(planReleaseImport(catalog,p).state!=='insert_ready')throw Error('INSERT_NOT_ELIGIBLE');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'website-cms-rehearsal-'));
 const data=path.join(root,'.data');fs.mkdirSync(data);
 try{
  for(const f of files)fs.writeFileSync(path.join(data,f),snapshots[f]);
  process.chdir(root);process.env.DATA_DIR=data;
  const {cmsServerStorage}=await import('../lib/cms-storage-server');
  const {graphResolver}=await import('../lib/graph-resolver');
  const before=cmsServerStorage.getAllReleases();
  const beforeById=new Map(before.map(x=>[x.id,x]));
  const changedOnHydration=catalog.filter((x:any)=>canonical(x)!==canonical(beforeById.get(x.id))).length;
  cmsServerStorage.bulkSaveReleasesTransactional([p.release as any]);
  const saved=JSON.parse(fs.readFileSync(path.join(data,'cms-releases.json'),'utf8'));
  const savedJoins=JSON.parse(fs.readFileSync(path.join(data,'joins.json'),'utf8'));
  const savedById=new Map(saved.map((x:any)=>[x.id,x])),joinMap=new Map(savedJoins.map((x:any)=>[x.id,x]));
  const oldRowsChanged=catalog.filter((x:any)=>canonical(x)!==canonical(savedById.get(x.id))).length;
  const oldJoinsChanged=joins.filter((x:any)=>canonical(x)!==canonical(joinMap.get(x.id))).length;
  const again=planReleaseImport(saved,p).state;
  const expectedGraphFields=['sufiConcepts','themes','moods','targetRegions','targetLanguages','targetDiaspora'];
  console.log(JSON.stringify({mode:'isolated_cms_rehearsal',beforeCount:catalog.length,afterCount:saved.length,oldRowsChanged,changedOnHydration,oldJoinsChanged,newJoins:savedJoins.filter((j:any)=>j.releaseId===id).length,requestedGraphEntries:expectedGraphFields.reduce((n,k)=>n+(Array.isArray(p.release[k])?p.release[k].length:0),0),existingJoinCount:joins.length,repeatPlan:again,liveWrites:0},null,2));
  if(oldRowsChanged||oldJoinsChanged||saved.length!==catalog.length+1||again!=='already_present')process.exitCode=2;
 }finally{process.chdir(repo);fs.rmSync(root,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e instanceof Error&&/^[A-Z_]+$/.test(e.message)?e.message:'ISOLATED_CMS_REHEARSAL_FAILED');process.exitCode=1;});
