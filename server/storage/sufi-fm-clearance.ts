import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import {DATA_DIR} from '@/lib/server-data-dir';
import {clearanceInput,type ClearanceInput,type ClearanceRecord} from '@/lib/sufi-fm-clearance';
const file=path.join(DATA_DIR,'sufi-fm-clearance.json');
type Registry={version:1;records:ClearanceRecord[];history:ClearanceRecord[]};
function read():Registry{
 if(!fs.existsSync(file))return {version:1,records:[],history:[]};
 const data=JSON.parse(fs.readFileSync(file,'utf8'));
 if(data.version!==1||!Array.isArray(data.records)||!Array.isArray(data.history))throw Error('Invalid clearance registry');
 for(const r of [...data.records,...data.history]){
 const {revision,reviewer,reviewedAt,...rest}=r;clearanceInput.parse({...rest,expectedRevision:revision-1,confirmReview:true});
 if(!Number.isInteger(revision)||revision<1||typeof reviewer!=='string'||!reviewer||!Number.isFinite(Date.parse(reviewedAt)))throw Error('Invalid clearance evidence');
 }
 const keys=data.records.map((r:ClearanceRecord)=>r.territory+':'+r.requirement);
 if(new Set(keys).size!==keys.length)throw Error('Duplicate clearance evidence');
 return data;
}
export const clearanceRegistry={
 read,
 save(value:ClearanceInput,reviewer:string){
 const input=clearanceInput.parse(value);
 if(input.status==='documented'&&input.reviewBy<new Date().toISOString().slice(0,10))throw Error('Review date must not be in the past');
 fs.mkdirSync(DATA_DIR,{recursive:true});const lock=file+'.lock',tmp=file+'.tmp',fd=fs.openSync(lock,'wx');
 try{const data=read(),index=data.records.findIndex(r=>r.territory===input.territory&&r.requirement===input.requirement),old=data.records[index];
 if((old?.revision||0)!==input.expectedRevision)throw Error('Revision changed; reload');
 const {expectedRevision,confirmReview,...fields}=input;
 const r:ClearanceRecord={...fields,revision:expectedRevision+1,reviewer,reviewedAt:new Date().toISOString()};
 if(old){data.history.push(old);data.records[index]=r;}else data.records.push(r);
 fs.writeFileSync(tmp,JSON.stringify(data,null,2),{mode:0o600});fs.renameSync(tmp,file);return r;
 }finally{fs.closeSync(fd);if(fs.existsSync(tmp))fs.unlinkSync(tmp);fs.unlinkSync(lock);}
 }
};
