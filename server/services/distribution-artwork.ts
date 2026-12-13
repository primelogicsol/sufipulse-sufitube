import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import {ARTWORK_FORMATS,artworkFit,type ArtworkFormat} from '@/lib/distribution-artwork-formats';
const PROFILE='SUAAE-cover-safe-fit-v1';
const hash=(b:Buffer)=>crypto.createHash('sha256').update(b).digest('hex');
export async function createArtworkSet(input:{sourcePath:string;expectedSha256:string;outputRoot:string;binding:string;recheck:()=>Promise<void>}){
 await input.recheck();
 const src=fs.readFileSync(input.sourcePath);
 if(hash(src)!==input.expectedSha256)throw new Error('ARTWORK_SOURCE_CHANGED');
 const meta=await sharp(src,{limitInputPixels:40000000}).metadata();
 if(!['jpeg','png','webp'].includes(meta.format||'')||!meta.width||!meta.height||(meta.pages||1)!==1||(meta.orientation||1)!==1)throw new Error('ARTWORK_FORMAT_UNSUPPORTED');
 const id=hash(Buffer.from(JSON.stringify([PROFILE,input.binding,input.expectedSha256])));
 fs.mkdirSync(input.outputRoot,{recursive:true});
 const dest=path.join(input.outputRoot,id),lock=dest+'.lock',stage=dest+'.'+crypto.randomUUID()+'.partial';
 let fd:number;
 try{fd=fs.openSync(lock,'wx');}catch{throw new Error('ARTWORK_BUSY_OR_RECOVERY_REQUIRED');}
 try{
  if(fs.existsSync(dest)){
   const receipt=JSON.parse(fs.readFileSync(path.join(dest,'receipt.json'),'utf8'));
   if(receipt.id!==id||receipt.profile!==PROFILE||receipt.sourceSha256!==input.expectedSha256||!Array.isArray(receipt.items)||receipt.items.length!==4)throw new Error('ARTWORK_CACHE_INVALID');
   for(const format of Object.keys(ARTWORK_FORMATS) as ArtworkFormat[]){
    const item=receipt.items.find((x:any)=>x.format===format);
    const expected=ARTWORK_FORMATS[format];
    if(!item||item.filename!==format+'.png'||item.width!==expected.width||item.height!==expected.height||hash(fs.readFileSync(path.join(dest,item.filename)))!==item.sha256)throw new Error('ARTWORK_CACHE_INVALID');
   }
   await input.recheck();return {receipt,dir:dest,cached:true};
  }
  fs.mkdirSync(stage);
  const items=[];
  for(const format of Object.keys(ARTWORK_FORMATS) as ArtworkFormat[]){
   const fit=artworkFit(meta.width,meta.height,format);
   const foreground=await sharp(src).flatten({background:'#101010'}).resize(fit.w,fit.h,{fit:'fill',kernel:'lanczos3'}).png().toBuffer();
   // Only extension of canvas, not crop, stretch or re-typeset. Exact resized
   // foreground pixels are composited unchanged on a neutral dark matte.
   const output=await sharp({create:{width:fit.width,height:fit.height,channels:3,background:'#101010'}}).composite([{input:foreground,left:fit.left,top:fit.top}]).png().toBuffer();
   const check=await sharp(output).metadata();
   if(check.width!==fit.width||check.height!==fit.height)throw new Error('ARTWORK_OUTPUT_INVALID');
   const inner=await sharp(output).extract({left:fit.left,top:fit.top,width:fit.w,height:fit.h}).removeAlpha().raw().toBuffer();
   const expected=await sharp(foreground).removeAlpha().raw().toBuffer();
   if(!inner.equals(expected))throw new Error('ARTWORK_FOREGROUND_CHANGED');
   const filename=format+'.png';fs.writeFileSync(path.join(stage,filename),output,{flag:'wx'});
   items.push({format,filename,width:fit.width,height:fit.height,contentWidth:fit.w,contentHeight:fit.h,left:fit.left,top:fit.top,sha256:hash(output),size:output.length});
  }
  if(hash(fs.readFileSync(input.sourcePath))!==input.expectedSha256)throw new Error('ARTWORK_SOURCE_CHANGED');
  await input.recheck();
  const receipt={id,profile:PROFILE,sourceSha256:input.expectedSha256,items};
  fs.writeFileSync(path.join(stage,'receipt.json'),JSON.stringify(receipt,null,2),{flag:'wx'});
  fs.renameSync(stage,dest);
  return {receipt,dir:dest,cached:false};
 }finally{try{fs.rmSync(stage,{recursive:true,force:true});}finally{fs.closeSync(fd);fs.rmSync(lock,{force:true});}}
}