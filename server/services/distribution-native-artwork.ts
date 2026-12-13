import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import sharp from 'sharp';
import {chromium} from 'playwright';
import {getFfmpegPath} from './video-renderer';
import {ARTWORK_FORMATS,artworkFit,type ArtworkFormat} from '@/lib/distribution-artwork-formats';
import {validateCoverCopy,type CoverCopy} from '@/lib/distribution-cover-copy';
const PROFILE='SUAAE-native-cinematic-cover-v3';
const TEMPLATE_SHA='b4738c4d021b61746e38dff8813c8dfa2da88649d18705f86a081236953eac39';
const hash=(b:Buffer|string)=>crypto.createHash('sha256').update(b).digest('hex');
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const uri=(b:Buffer)=>'data:image/png;base64,'+b.toString('base64');
const ff=promisify(execFile);
type Input={sourcePath:string;backgroundPath:string;expectedSha256:string;backgroundSha256:string;copy:CoverCopy;outputRoot:string;binding:string;recheck:()=>Promise<void>};
export async function createNativeArtworkSet(input:Input){
 await input.recheck();
 const src=fs.readFileSync(input.sourcePath),bg=fs.readFileSync(input.backgroundPath);
 if(hash(src)!==input.expectedSha256||hash(bg)!==input.backgroundSha256)throw new Error('ARTWORK_SOURCE_CHANGED');
 if(input.backgroundSha256!==TEMPLATE_SHA)throw new Error('CINEMATIC_TEMPLATE_NOT_REGISTERED');
 const copy=validateCoverCopy(input.copy,input.copy.title,input.expectedSha256);
 const original=await sharp(src,{limitInputPixels:40000000}).metadata();
 if(!original.width||!original.height||(original.pages||1)!==1||(original.orientation||1)!==1||!['jpeg','png','webp'].includes(original.format||''))throw new Error('ARTWORK_FORMAT_UNSUPPORTED');
 const id=hash(JSON.stringify([PROFILE,input.binding,input.expectedSha256,input.backgroundSha256,copy]));
 fs.mkdirSync(input.outputRoot,{recursive:true});
 const dest=path.join(input.outputRoot,id),lock=dest+'.lock',stage=dest+'.'+crypto.randomUUID()+'.partial';
 let fd:number;try{fd=fs.openSync(lock,'wx');}catch{throw new Error('ARTWORK_BUSY_OR_RECOVERY_REQUIRED');}
 try{
  if(fs.existsSync(dest)){
   const receipt=JSON.parse(fs.readFileSync(path.join(dest,'receipt.json'),'utf8'));
   if(receipt.id!==id||receipt.profile!==PROFILE||receipt.sourceSha256!==input.expectedSha256||receipt.backgroundSha256!==input.backgroundSha256||!Array.isArray(receipt.items)||receipt.items.length!==4)throw new Error('ARTWORK_CACHE_INVALID');
   for(const format of Object.keys(ARTWORK_FORMATS) as ArtworkFormat[]){
    const item=receipt.items.find((x:any)=>x.format===format),expected=ARTWORK_FORMATS[format];
    if(!item||item.filename!==format+'.png'||item.width!==expected.width||item.height!==expected.height||hash(fs.readFileSync(path.join(dest,item.filename)))!==item.sha256)throw new Error('ARTWORK_CACHE_INVALID');
   }
   await input.recheck();return {receipt,dir:dest,cached:true};
  }
  fs.mkdirSync(stage);
  const frame=path.join(stage,'background.png');
  await ff(getFfmpegPath(),['-nostdin','-v','error','-ss','1','-i',input.backgroundPath,'-frames:v','1','-n',frame],{timeout:30000,windowsHide:true});
  const m=await sharp(frame).metadata();
  if(!m.width||!m.height||Math.abs(m.width/m.height-16/9)>.02)throw new Error('CINEMATIC_TEMPLATE_DIMENSION_MISMATCH');
  const crop=(x:number,y:number,w:number,h:number)=>({left:Math.round(x*m.width!),top:Math.round(y*m.height!),width:Math.round(w*m.width!),height:Math.round(h*m.height!)});
  // Coordinates are registered against the exact source checksum, never guessed for an unknown background.
  const logos=await Promise.all([[.112,.050,.177,.115],[.415,.045,.174,.125],[.767,.055,.124,.115]].map(async r=>uri(await sharp(frame).extract(crop(r[0],r[1],r[2],r[3])).png().toBuffer())));
  const scenic=await sharp(frame).extract(crop(.153,.308,.694,.630)).png().toBuffer();
  const chrome=process.env.SUFIPULSE_ARTWORK_CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser=await chromium.launch({headless:true,...(fs.existsSync(chrome)?{executablePath:chrome}:{})});
  const items=[];
  try{
   for(const format of Object.keys(ARTWORK_FORMATS) as ArtworkFormat[]){
    const {width,height}=ARTWORK_FORMATS[format],filename=format+'.png',file=path.join(stage,filename);
    if(format==='landscape'){
     const fit=artworkFit(original.width,original.height,format);
     const fg=await sharp(src).flatten({background:'#101010'}).resize(fit.w,fit.h,{fit:'fill',kernel:'lanczos3'}).png().toBuffer();
     await sharp({create:{width,height,channels:3,background:'#101010'}}).composite([{input:fg,left:fit.left,top:fit.top}]).png().toFile(file);
    }else{
     const tall=height>1500,background=uri(await sharp(scenic).resize(width,height,{fit:'cover',position:'east'}).png().toBuffer());
     const html='<!doctype html><html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;width:'+width+'px;height:'+height+'px;background:#15100c url('+background+') center/cover;color:#fff;font-family:Georgia,serif;overflow:hidden}main{height:100%;position:relative;background:linear-gradient(180deg,#070605 0%,rgba(7,6,5,.96) 15%,rgba(0,0,0,.23) 34%,rgba(0,0,0,.25) 68%,rgba(0,0,0,.82) 100%)}header{position:absolute;top:4%;left:6%;right:6%;height:10%;display:flex;align-items:center;justify-content:space-between;gap:24px}header img{width:30%;max-height:100%;object-fit:contain;mix-blend-mode:screen}section{position:absolute;top:20%;bottom:15%;left:6%;right:6%;border:3px solid #bc913c;border-radius:32px;display:grid;grid-template-rows:1fr 2fr 1.2fr 1fr;align-items:stretch;text-align:center;padding:28px 30px;gap:12px;text-shadow:0 3px 10px #000}.slot{min-height:0;min-width:0;display:flex;align-items:center;justify-content:center}.copy{max-width:100%;overflow-wrap:anywhere;text-wrap:balance;font-weight:bold}.urdu{font-family:Arial,sans-serif;font-size:'+(tall?55:45)+'px;line-height:1.55;direction:rtl}h1{color:#ffda15;font-size:'+(tall?148:112)+'px;line-height:1.02;margin:0;letter-spacing:-2px}.hook{font-size:'+(tall?54:44)+'px;line-height:1.15}.sub{font-size:'+(tall?40:35)+'px;line-height:1.28}footer{position:absolute;bottom:7%;left:10%;right:10%;text-align:center;font:700 '+(tall?39:31)+'px Arial,sans-serif;color:#ffda15;letter-spacing:1px;text-shadow:0 2px 8px black}</style><main><header>'+logos.map(x=>'<img src="'+x+'">').join('')+'</header><section><div class="slot"><div class="copy urdu" lang="ur">'+esc(copy.urduHeadline)+'</div></div><div class="slot"><h1 class="copy">'+esc(copy.title)+'</h1></div><div class="slot"><div class="copy hook">'+esc(copy.englishHook)+'</div></div><div class="slot"><div class="copy sub">'+esc(copy.englishSubheading).replace(/\s*\|\s*/g,'<br>')+'</div></div></section><footer>WATCH FULL SONG ON YOUTUBE</footer></main></html>';
     const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
     try{
      await page.route('**/*',r=>r.abort());
      await page.setContent(html);await page.evaluate(()=>document.fonts.ready);
      const ok=await page.evaluate(()=>{
       const section=document.querySelector('section')!,s=section.getBoundingClientRect();
       for(const el of Array.from(document.querySelectorAll<HTMLElement>('.copy'))){
        const slot=el.parentElement!,b=slot.getBoundingClientRect(),initial=parseFloat(getComputedStyle(el).fontSize),min=el.tagName==='H1'?56:28;
        let size=initial;
        while((el.getBoundingClientRect().height>b.height+0.5||el.scrollWidth>slot.clientWidth+1)&&size>min){size-=2;el.style.fontSize=size+'px';}
        const x=el.getBoundingClientRect();if(x.top<b.top-1||x.bottom>b.bottom+1||x.left<s.left+10||x.right>s.right-10||el.scrollWidth>slot.clientWidth+1)return false;
       }
       return Array.from(document.images).every(i=>i.complete&&i.naturalWidth>0);
      });
      if(!ok)throw new Error('ARTWORK_TEXT_OVERFLOW');
      await page.screenshot({path:file});
     }finally{await page.close();}
    }
    const bytes=fs.readFileSync(file),check=await sharp(bytes).metadata();
    if(check.width!==width||check.height!==height)throw new Error('ARTWORK_OUTPUT_INVALID');
    items.push({format,filename,width,height,sha256:hash(bytes),size:bytes.length,layout:format==='landscape'?'original-cover':'native-full-canvas'});
   }
  }finally{await browser.close();}
  fs.rmSync(frame,{force:true});
  if(hash(fs.readFileSync(input.sourcePath))!==input.expectedSha256||hash(fs.readFileSync(input.backgroundPath))!==input.backgroundSha256)throw new Error('ARTWORK_SOURCE_CHANGED');
  await input.recheck();
  const receipt={id,profile:PROFILE,sourceSha256:input.expectedSha256,backgroundSha256:input.backgroundSha256,copySha256:hash(JSON.stringify(copy)),items};
  fs.writeFileSync(path.join(stage,'receipt.json'),JSON.stringify(receipt,null,2),{flag:'wx'});
  fs.renameSync(stage,dest);return {receipt,dir:dest,cached:false};
 }finally{try{fs.rmSync(stage,{recursive:true,force:true});}finally{fs.closeSync(fd);fs.rmSync(lock,{force:true});}}
}