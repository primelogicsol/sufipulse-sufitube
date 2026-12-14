import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import {DATA_DIR} from '@/lib/server-data-dir';
import {stoppedControl,type BroadcastControl} from '@/lib/sufi-fm-playout';
const file=path.join(DATA_DIR,'sufi-fm-broadcast-control.json');
function read():BroadcastControl{
 if(!fs.existsSync(file))return stoppedControl();
 const v=JSON.parse(fs.readFileSync(file,'utf8'));
 if(!v||!Number.isSafeInteger(v.revision)||v.revision<0||!['stopped','private_armed'].includes(v.mode)||(v.mode==='private_armed'&&(typeof v.programmeId!=='string'||!v.programmeId)))throw Error('Invalid broadcast control registry');
 return v;
}
export const broadcastControl={
 read,
 change(expected:number,mode:BroadcastControl['mode'],programmeId:string|null,actor:string){
 fs.mkdirSync(DATA_DIR,{recursive:true});const lock=file+'.lock',tmp=file+'.tmp',fd=fs.openSync(lock,'wx');
 try{const current=read();if(current.revision!==expected)throw Error('Control revision changed; reload');
 const next:BroadcastControl={revision:current.revision+1,mode,programmeId:mode==='private_armed'?programmeId:null,updatedAt:new Date().toISOString(),updatedBy:actor};
 if(mode==='private_armed'&&!programmeId)throw Error('Programme required');
 fs.writeFileSync(tmp,JSON.stringify(next,null,2),{mode:0o600});fs.renameSync(tmp,file);return next;
 }finally{fs.closeSync(fd);if(fs.existsSync(tmp))fs.unlinkSync(tmp);fs.unlinkSync(lock);}
 }
};
