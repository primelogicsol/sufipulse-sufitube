import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '@/lib/server-data-dir';
import { programmesOverlap,type SavedProgramme } from '@/lib/sufi-fm-scheduling';
const file=path.join(DATA_DIR,'sufi-fm-programmes.json');
function read():SavedProgramme[]{
 if(!fs.existsSync(file))return [];
 const data=JSON.parse(fs.readFileSync(file,'utf8'));
 if(data.version!==1||!Array.isArray(data.programmes))throw Error('Invalid programme registry');
 return data.programmes;
}
function mutate<T>(fn:(rows:SavedProgramme[])=>T):T{
 fs.mkdirSync(DATA_DIR,{recursive:true});
 const lock=file+'.lock',fd=fs.openSync(lock,'wx');
 const tmp=file+'.tmp';
 try{const rows=read(),result=fn(rows);fs.writeFileSync(tmp,JSON.stringify({version:1,programmes:rows},null,2),{mode:0o600});fs.renameSync(tmp,file);return result;}
 finally{fs.closeSync(fd);if(fs.existsSync(tmp))fs.unlinkSync(tmp);fs.unlinkSync(lock);}
}
export const sufiFMProgrammes={
 list:read,
 save(plan:SavedProgramme){return mutate(rows=>{
  if(!plan.slots.length)throw Error('Cannot save a programme with no eligible audio');
  if(rows.some(r=>r.status==='draft'&&programmesOverlap(r.request,plan.request)))throw Error('Programme overlaps an existing draft');
  rows.push(plan);return plan;
 });},
 cancel(id:string,actor:string){return mutate(rows=>{const p=rows.find(r=>r.id===id&&r.status==='draft');if(!p)throw Error('Draft not found');p.status='cancelled';p.cancelledAt=new Date().toISOString();p.cancelledBy=actor;return p;});}
};
