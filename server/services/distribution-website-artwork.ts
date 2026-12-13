import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import {DATA_DIR} from '@/lib/server-data-dir';
import {coverPath,parseCoverPath} from '@/lib/distribution-website-proof';
import {assertPlainDirectory} from './distribution-storage-inventory';
const maxBytes=10*1024*1024;
const sha=(b:Buffer)=>crypto.createHash('sha256').update(b).digest('hex');
const root=()=>path.resolve(DATA_DIR,'release-artwork');
function readExact(file:string){
 assertPlainDirectory(path.dirname(file));
 const s=fs.lstatSync(file);
 if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size<=0||s.size>maxBytes||fs.realpathSync(file)!==path.resolve(file))throw Error('UNSAFE_ARTWORK_FILE');
 const b=fs.readFileSync(file),a=fs.lstatSync(file);
 if(a.size!==s.size||a.mtimeMs!==s.mtimeMs||a.ino!==s.ino||b.length!==s.size)throw Error('ARTWORK_CHANGED');
 return b;
}
export async function prepareApprovedArtwork(file:string,slug:string,expectedSha:string,draftRoot:string){
 assertPlainDirectory(draftRoot);
 const rel=path.relative(path.resolve(draftRoot),path.resolve(file));
 if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('ARTWORK_OUTSIDE_DRAFT');
 const bytes=readExact(file);
 if(sha(bytes)!==expectedSha)throw Error('APPROVED_ARTWORK_MISMATCH');
 const img=sharp(bytes,{limitInputPixels:24000000,failOn:'error'}),m=await img.metadata();
 if(!m.width||!m.height||m.width<200||m.height<100||!['jpeg','png','webp'].includes(m.format||'')||(m.pages||1)!==1)throw Error('INVALID_APPROVED_ARTWORK');
 await img.stats(); // decode, not just file suffix or magic
 const ext=m.format==='jpeg'?'jpg':m.format!;
 return {url:coverPath(slug,expectedSha,ext),sha256:expectedSha,ext,bytes};
}
export function storeApprovedArtwork(asset:Awaited<ReturnType<typeof prepareApprovedArtwork>>,base=root()){
 assertPlainDirectory(path.dirname(base));
 if(!fs.existsSync(base))fs.mkdirSync(base);
 assertPlainDirectory(base);
 const name=asset.sha256+'.'+asset.ext,file=path.join(base,name);
 if(!/^[a-f0-9]{64}\.(jpg|png|webp)$/.test(name)||sha(asset.bytes)!==asset.sha256)throw Error('ARTWORK_BINDING_INVALID');
 if(fs.existsSync(file)){if(sha(readExact(file))!==asset.sha256)throw Error('ARTWORK_STORAGE_CONFLICT');return;}
 const tmp=path.join(base,crypto.randomUUID()+'.tmp');
 try{const fd=fs.openSync(tmp,'wx',0o600);try{fs.writeFileSync(fd,asset.bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}try{fs.linkSync(tmp,file);}catch(e:any){if(e?.code==='EPERM'&&!fs.existsSync(file))fs.renameSync(tmp,file);else throw e;}}finally{fs.rmSync(tmp,{force:true});}
 if(sha(readExact(file))!==asset.sha256)throw Error('ARTWORK_STORAGE_CONFLICT');
}
export function readPublishedArtwork(release:any,slug:string,filename:string,base=root()){
 if(!release||release.slug!==slug||release.status!=='published'||release.visibility!=='public')return null;
 const v=parseCoverPath(release.thumbnailUrl,slug);
 if(!v||release.canonicalThumbnail!==release.thumbnailUrl||filename!==v.sha+'.'+v.ext)return null;
 try{const bytes=readExact(path.join(base,filename));if(sha(bytes)!==v.sha)return null;return {bytes,sha256:v.sha,contentType:v.ext==='jpg'?'image/jpeg':'image/'+v.ext};}catch{return null;}
}