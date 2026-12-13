import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {getDraftDir,isValidDraftId,pipelineDraftStorage} from '@/server/storage/pipeline-draft-storage';
import {validateCoverCopy} from '@/lib/distribution-cover-copy';
const hash=(b:Buffer)=>crypto.createHash('sha256').update(b).digest('hex');
function getSource(id:string){
 if(!isValidDraftId(id))throw new Error('INVALID_DRAFT_ID');
 const draft=pipelineDraftStorage.getDraft(id),root=getDraftDir(id);
 const source=draft?.video?.partA?.thumbnailPath;
 if(!draft||!source)throw new Error('ARTWORK_SOURCE_REQUIRED');
 const rel=path.relative(fs.realpathSync(root),fs.realpathSync(source));
 if(!rel||rel.startsWith('..')||path.isAbsolute(rel)||!/\.(png|jpe?g|webp)$/i.test(source))throw new Error('ARTWORK_SOURCE_REQUIRED');
 return {title:draft.title,artworkSha256:hash(fs.readFileSync(source)),file:path.join(root,'distribution-cover-copy.json')};
}
export function getCoverMetadata(id:string){
 const s=getSource(id);
 let copy=null,version='',stale=false;
 if(fs.existsSync(s.file)){
  const b=fs.readFileSync(s.file);version=hash(b);
  try{copy=validateCoverCopy(JSON.parse(b.toString('utf8')),s.title,s.artworkSha256);}catch{stale=true;}
 }
 return {title:s.title,artworkSha256:s.artworkSha256,copy,version,stale};
}
export function saveCoverMetadata(id:string,raw:unknown,expectedVersion:string){
 const s=getSource(id),copy=validateCoverCopy(raw,s.title,s.artworkSha256),lock=s.file+'.lock';
 let fd:number;try{fd=fs.openSync(lock,'wx');}catch{throw new Error('COVER_METADATA_BUSY');}
 const temp=s.file+'.'+crypto.randomUUID()+'.tmp';
 try{
  const prior=getCoverMetadata(id);
  if(prior.version!==expectedVersion||prior.artworkSha256!==s.artworkSha256||prior.title!==s.title)throw new Error('COVER_METADATA_CHANGED_RETRY');
  const b=Buffer.from(JSON.stringify(copy,null,2));
  fs.writeFileSync(temp,b,{flag:'wx',mode:0o600});fs.renameSync(temp,s.file);
  return {title:s.title,artworkSha256:s.artworkSha256,copy,version:hash(b),stale:false};
 }finally{try{fs.rmSync(temp,{force:true});}finally{fs.closeSync(fd);fs.rmSync(lock,{force:true});}}
}